// O que os syncs do Open Finance por conta têm em comum (#634): o do PIX e o de Despesas leem as respostas guardadas em open_finance_contas,
// conta a conta, pela URL própria do grupo. Só banco e a liberação: a leitura do extrato e a gravação de cada sync ficam com ele.
import { db } from '@/lib/db'
import { grupos, openFinanceContas } from '@/lib/db/schema'
import { and, eq, inArray, isNotNull, lte } from 'drizzle-orm'
import type { GrupoComConta } from '@/lib/acesso-grupo'
import { soDigitosDoc } from '@/lib/documento'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import type { ContaDaUrl, TelaPorConta } from '@/lib/mcpai'
import { ChaveDoGrupoNaoAbreError, credencialMcpDoGrupoPorId } from '@/lib/mcpai-credencial'
import { guardarLeitura, listarContasDoGrupo } from '@/lib/open-finance-contas'
import { linhasDaLeitura, titularesPorConexao } from '@/lib/open-finance-leitura'
import { avisosDaLoja, podeAvisar, type SituacaoDaConta, type TelaDaLoja } from '@/lib/open-finance-por-conta'
import { grupoConvertido, titularDeOutraRede, travasEmBoolean } from '@/lib/open-finance-respostas'

/**
 * O grupo lê pelo fluxo por conta: chave ligada para ele, conversão feita e URL própria gravada (a global é de outra empresa e não vale). Falta um deles e o grupo segue pelo jeito
 * de hoje, sem mudar nada (L5). Não decifra a URL, de propósito: a página da loja decide o aviso por aqui e não pode cair porque a chave mestra não abre a URL gravada. Quem decifra
 * é o sync (`urlDoSyncPorConta`), onde essa falha já aparece. As duas decisões saem desta regra só.
 */
export async function grupoNoFluxoPorConta(grupoId: string): Promise<boolean> {
  if (!await liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, grupoId) || !await grupoConvertido(db, grupoId)) return false
  const [grupo] = await db.select({ url: grupos.mcpaiEndpointUrl }).from(grupos).where(eq(grupos.id, grupoId)).limit(1)
  return !!grupo?.url
}

/**
 * A URL PRÓPRIA do mcp.ai se o sync deste grupo lê as respostas por conta (`grupoNoFluxoPorConta`), senão null. A URL é lida aqui, uma vez, e vai até a leitura do extrato: relê-la
 * pelo grupo cairia na global se a do grupo fosse removida no meio. URL gravada que não abre lança, sem expor a chave (`credencialMcpDoGrupoPorId`).
 */
export async function urlDoSyncPorConta(grupoId: string): Promise<string | null> {
  if (!await grupoNoFluxoPorConta(grupoId)) return null
  return (await credencialMcpDoGrupoPorId(grupoId))?.url ?? null
}

/** De onde veio a lista ao vivo: a URL própria que o sync leu e o começo do sync. */
type OrigemDaLista = { url: string; leituraEm: Date }

/** A lista que o sync lê é a BANK (corrente e poupança): o cartão guardado não veio nela por não ser dela, e não pode ser riscado por isso. */
const TIPOS_DA_LISTA_BANK = ['corrente', 'poupanca'] as const

/**
 * T6 (#634, PR6b): o sync grava a lista BANK que acabou de ler, pela mesma gravação da página (`guardarLeitura`): a conta nova entra sem resposta (fora do PIX e de
 * Despesas), para a loja ser avisada; a que voltou é reaberta, com as respostas de antes; a corrente ou poupança guardada que a lista não trouxe é marcada como sumida.
 * `leituraEm` é o começo do sync, que antecede o pedido da lista: com a hora de depois dela, uma leitura da página que começou no meio seria descartada (N2). Lista que
 * falhou ou veio sem conta bancária não chega aqui (E21: sem a lista não dá para saber o que sumiu), e `guardarLeitura` confere que a URL ainda é a do sync. Id inválido no
 * mcp.ai não grava nada e não derruba o sync.
 */
async function guardarListaDoSync(grupo: GrupoComConta, vivas: readonly ContaDaUrl[], { url, leituraEm }: OrigemDaLista) {
  const lida = linhasDaLeitura([...vivas])
  if (lida.situacao !== 'lida') return
  await guardarLeitura({ grupoId: grupo.id, url, linhas: lida.linhas, leituraEm, tiposLidos: TIPOS_DA_LISTA_BANK })
}

/** As linhas guardadas das contas da lista ao vivo, só deste grupo E desta Conta (a mesma conta do mcp.ai pode ter linha em outro grupo). Só lê. */
const linhasGuardadasDasVivas = (grupo: GrupoComConta, vivas: readonly ContaDaUrl[]) => db.select().from(openFinanceContas).where(and(
  eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId), inArray(openFinanceContas.contaMcpai, vivas.map(v => v.id)),
))

/** A linha guardada de uma conta da lista ao vivo, com o que o sync decide a partir do titular. */
type ContaGuardadaDoSync = typeof openFinanceContas.$inferSelect & SituacaoDaConta

/**
 * As linhas guardadas das contas da lista ao vivo, para o sync de uma pergunta (`pix` ou `despesa`) decidir quais lê. Só leem-se linhas deste grupo E desta Conta
 * (a mesma conta do mcp.ai pode ter linha em outro grupo). Titular de loja de outra Rede fica fora: o guardado e o que a leitura ao vivo traz agora; só é
 * conferido nas contas com "Sim" naquela pergunta (uma consulta por titular). Antes de ler, grava a lista ao vivo (`guardarListaDoSync`): a conta nova entra na lista guardada
 * sem resposta (fora do PIX e de Despesas), a que voltou é reaberta e a que sumiu é marcada, e só depois as linhas são lidas.
 */
export async function contasGuardadasDoSync(grupo: GrupoComConta, vivas: readonly ContaDaUrl[], pergunta: 'pix' | 'despesa', origem: OrigemDaLista): Promise<ContaGuardadaDoSync[]> {
  if (vivas.length === 0) return []
  await guardarListaDoSync(grupo, vivas, origem)
  const guardadas = await linhasGuardadasDasVivas(grupo, vivas)

  const aoVivo = new Map(vivas.map(v => [v.id, soDigitosDoc(v.taxNumber) || null]))
  const contas: ContaGuardadaDoSync[] = []
  for (const g of guardadas) {
    // Só a conta com "Sim" precisa da conferência; as outras já ficam fora.
    const deOutraRede = g[pergunta] && (await titularDeOutraRede(db, grupo.contaId, g.titularDocumento) || await titularDeOutraRede(db, grupo.contaId, aoVivo.get(g.contaMcpai) ?? null))
    // A trava de outro grupo não tira o "Sim" do grupo (`contaEntraNoPix` e `contaEntraEmDespesas` não a olham): fica falsa.
    contas.push({ ...g, titularDeOutraRede: deOutraRede, travadaPix: false, travadaDespesa: false })
  }
  return contas
}

/** O titular guardado das contas bancárias (corrente e poupança) de cada conexão dos cartões da lista, só deste grupo E desta Conta, também das que a lista ao vivo não traz mais. Só lê. */
async function titularesGuardadosPorConexao(grupo: GrupoComConta, vivas: readonly ContaDaUrl[]): Promise<Map<string, string[]>> {
  const conexoes = [...new Set(vivas.flatMap(c => c.tipo === 'CREDIT' && c.item_id ? [c.item_id] : []))]
  const porConexao = new Map<string, string[]>()
  if (conexoes.length === 0) return porConexao
  const linhas = await db.select({ conexao: openFinanceContas.itemMcpai, titular: openFinanceContas.titularDocumento }).from(openFinanceContas).where(and(
    eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId),
    inArray(openFinanceContas.itemMcpai, conexoes), inArray(openFinanceContas.tipo, TIPOS_DA_LISTA_BANK), isNotNull(openFinanceContas.titularDocumento),
  ))
  for (const { conexao, titular } of linhas) if (conexao && titular) porConexao.set(conexao, [...porConexao.get(conexao) ?? [], titular])
  return porConexao
}

/**
 * O que Bancos e Cartões escondem da lista ao vivo no fluxo por conta (#634, PR7): a conta ou o cartão cujo titular é loja de OUTRA Rede, o que o banco manda agora ou o que ficou
 * guardado (o banco nem sempre o manda). Do cartão vale o titular de toda conta bancária da mesma conexão, ao vivo e guardado: com dois titulares e um de outra Rede, some (falha
 * fechada, onde `linhasDaLeitura` deixa o titular vazio). As respostas de PIX e Despesas não entram: conta com "Não" aparece. Só lê: a conta nova é anotada pelo sync de PIX e Despesas, não por Bancos nem Cartões.
 */
export async function ocultarDaLoja(grupo: GrupoComConta, vivas: readonly ContaDaUrl[]): Promise<ReadonlySet<string>> {
  const ocultas = new Set<string>()
  if (vivas.length === 0) return ocultas
  const guardado = new Map((await linhasGuardadasDasVivas(grupo, vivas)).map(l => [l.contaMcpai, l.titularDocumento]))
  const daConexao = titularesPorConexao(vivas)
  const guardadoDaConexao = await titularesGuardadosPorConexao(grupo, vivas)
  // Uma consulta por documento: as 6 a 10 contas de um grupo repetem poucos titulares.
  const deOutraRede = new Map<string, boolean>()
  const outraRede = async (documento: string) => {
    if (!deOutraRede.has(documento)) deOutraRede.set(documento, await titularDeOutraRede(db, grupo.contaId, documento))
    return deOutraRede.get(documento)
  }
  for (const c of vivas) {
    const conexao = c.item_id ?? ''
    const titulares = [guardado.get(c.id), ...(c.tipo === 'CREDIT' ? [...daConexao.get(conexao) ?? [], ...guardadoDaConexao.get(conexao) ?? []] : [soDigitosDoc(c.taxNumber)])]
    for (const t of titulares) {
      if (t && await outraRede(t)) {
        ocultas.add(c.id)
        break
      }
    }
  }
  return ocultas
}

/**
 * Bancos e Cartões no fluxo por conta: a URL própria, pela mesma decisão do PIX, de Despesas e dos avisos (`urlDoSyncPorConta`), e quem esconder; null se o grupo está fora
 * do fluxo e a tela fica como era. A decisão e o `ocultar` leem o banco dentro do `try` da busca, que devolve a mensagem do erro à tela: o erro do banco sai só como a frase
 * genérica (o do Drizzle traz o SQL e o titular), e o log leva o nome do erro sob a `etiqueta` da tela. A chave que não abre segue com a mensagem dela (`semDetalheDoBanco`).
 */
export async function telaPorConta(grupo: GrupoComConta, etiqueta: string): Promise<TelaPorConta | null> {
  const frase = 'Erro ao ler as contas do grupo'
  const url = await semDetalheDoBanco(etiqueta, frase, () => urlDoSyncPorConta(grupo.id))
  return url ? { url, ocultar: vivas => semDetalheDoBanco(etiqueta, frase, () => ocultarDaLoja(grupo, vivas)) } : null
}

/**
 * Erro de banco dentro da leitura do mcp.ai: `listarTransacoesBrutas` devolve a mensagem do erro como `erro`, que a rota manda à tela, e a do Drizzle traz o SQL
 * e os parâmetros (conta, titular, pagador). Daqui sai só a frase; o log leva o nome do erro, sob a etiqueta do sync que chamou. Só passa como está o erro feito para a tela
 * (`ChaveDoGrupoNaoAbreError`: a mensagem dele manda cadastrar a chave de novo e não traz a chave).
 */
export async function semDetalheDoBanco<T>(etiqueta: string, frase: string, fazer: () => Promise<T>): Promise<T> {
  try {
    return await fazer()
  } catch (e) {
    if (e instanceof ChaveDoGrupoNaoAbreError) throw e
    console.error(etiqueta, frase, e instanceof Error ? e.name : 'desconhecido')
    throw new Error(frase)
  }
}

/**
 * Marca a conta como lida pelo sync de uma pergunta (`pix_lido_em` ou `despesa_lida_em`), com `inicio` = começo da leitura. O `where` é a trava contra o Salvar concorrente
 * e vale para as duas perguntas: grupo E Conta (a mesma conta do mcp.ai pode ter linha em outro grupo) e `respondido_em <= inicio`, para que um Salvar durante a leitura
 * (que pode ter zerado a marca de uma conta que voltou a "Sim") não seja desfeito por esta gravação.
 */
export async function marcarContaLida(grupo: GrupoComConta, contaMcpai: string, pergunta: 'pix' | 'despesa', inicio: Date) {
  const marca = pergunta === 'pix' ? { pixLidoEm: inicio } : { despesaLidaEm: inicio }
  await db.update(openFinanceContas).set(marca).where(and(
    eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId),
    eq(openFinanceContas.contaMcpai, contaMcpai), lte(openFinanceContas.respondidoEm, inicio),
  ))
}

/**
 * Os avisos do topo da tela da loja (PIX ou Importar do Banco), a partir da lista guardada do grupo (#634, PR6b). Só valem no fluxo novo, pela MESMA decisão do sync
 * (`grupoNoFluxoPorConta`: chave, conversão e URL própria, sem decifrar): fora dele a conta que "não veio" ou "é nova" não muda nada na tela, e o aviso seria falso. Só leem-se linhas deste
 * grupo E desta Conta, e só as candidatas pedem as perguntas ao banco (corrente nova, ou sumida com "Sim" nesta tela: quase sempre nenhuma). A trava de outro grupo e o titular
 * de outra Rede entram como sim ou não: nada do outro grupo, da Rede ou da conta sai daqui (D1), só banco e final da conta do grupo.
 */
export async function avisosDaLojaDoGrupo(grupo: GrupoComConta, tela: TelaDaLoja): Promise<string[]> {
  if (!await grupoNoFluxoPorConta(grupo.id)) return []
  const candidatas = (await listarContasDoGrupo(grupo.contaId, grupo.id)).filter(c => podeAvisar(tela, c))
  if (candidatas.length === 0) return []
  const travas = await travasEmBoolean(grupo.contaId, grupo.id, candidatas.map(c => c.id))
  const contas = await Promise.all(candidatas.map(async c => ({
    ...c,
    titularDeOutraRede: await titularDeOutraRede(db, grupo.contaId, c.titularDocumento),
    travadaPix: travas.get(c.id)?.pix ?? false,
    travadaDespesa: travas.get(c.id)?.despesa ?? false,
  })))
  return avisosDaLoja(tela, contas)
}

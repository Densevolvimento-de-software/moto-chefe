// Open Finance por conta (#634, ADR-0028): lê as contas que a URL do mcp.ai do grupo traz e guarda a lista em
// open_finance_contas. Casca fina: a regra (tipo, final, titular, quem sumiu) está em open-finance-leitura.ts.
// Só a lista é gravada (e, na troca da URL do grupo, a coluna da URL, na mesma transação). Nunca se toca em pix, despesa, despesa_desde,
// custo, legado_* e respondido_*: são as respostas.
import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cnpjsGrupo, contas, grupos, openFinanceContas } from '@/lib/db/schema'
import { decifrar } from '@/lib/cripto'
import { cifrarUrlMcp } from '@/lib/chave-mcp'
import { travarGrupo } from '@/lib/cnpj-da-loja-cadastro'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { credencialMcpDoGrupoPorId } from '@/lib/mcpai-credencial'
import { listarContasDaUrl, type ContaDaUrl } from '@/lib/mcpai'
import { ehUuid } from '@/lib/uuid'
import { contasSumidas, linhasDaLeitura, type LeituraDasContas, type LinhaLida, type TipoDaConta } from './open-finance-leitura'

export const FRASE_SEM_CONTAS = 'A URL respondeu, mas não trouxe nenhuma conta. Confira a conexão no mcp.ai.'
export const FRASE_FALHOU = 'Não deu para ler agora. A lista de antes continua.'
const FRASE_URL_NAO_RESPONDEU = 'A URL não respondeu. Confira o endereço no mcp.ai.'
const FRASE_URL_ANTERIOR_VALE = ' A URL anterior segue valendo.'

/** O que a rota devolve. Sem id do mcp.ai, sem id da conexão e sem número inteiro: a resposta nunca os carrega. */
export type ResultadoLeituraOpenFinance =
  | { ok: true; situacao: 'lida' | 'sem_url' | 'descartada' }
  | { ok: true; situacao: 'sem_contas'; aviso: string }
  | { ok: false; situacao: 'falhou'; erro: string }

// 30 s por chamada (sessão, contas, cartões): pior caso de 90 s, dentro dos 300 s da rota.
const TEMPO_LEITURA = { initialize: 30_000, lista: 30_000 } as const

export async function grupoExiste(grupoId: string): Promise<boolean> {
  if (!ehUuid(grupoId)) return false
  const [grupo] = await db.select({ id: grupos.id }).from(grupos).where(eq(grupos.id, grupoId)).limit(1)
  return !!grupo
}

// O motivo é uma palavra fixa ou o nome do tipo do erro. A mensagem e a causa do erro do mcp.ai (e as de rede) podem trazer a
// URL, que é senha: nunca vão para o log nem para a resposta.
function falhou(motivo: string, frase = FRASE_FALHOU): ResultadoLeituraOpenFinance {
  console.error('[open-finance] leitura falhou', motivo)
  return { ok: false, situacao: 'falhou', erro: frase }
}

// Rede, tempo limite e resposta fora do formato sobem como exceção de listarContasDaUrl: aqui viram motivo. `contas` são as
// contas cruas, com a conexão e o titular inteiros: só a conversão do grupo as usa, no servidor, e nada disso sai na resposta.
export async function lerDaUrl(url: string): Promise<{ leitura: LeituraDasContas; leituraEm: Date; contas: ContaDaUrl[] } | { motivo: string }> {
  try {
    // A hora é a do começo, antes de chamar o mcp.ai. Com a da resposta, a leitura lenta que começou antes terminaria "mais
    // nova" e riscaria a conta que uma leitura mais nova acabou de trazer. Assim a lista guardada nunca é anterior ao início da
    // última leitura gravada; o preço é descartar, às vezes, uma leitura igualmente boa.
    const leituraEm = new Date()
    const lista = await listarContasDaUrl(url, ['BANK', 'CREDIT'], { tempo: TEMPO_LEITURA })
    if (!lista.ok) return { motivo: lista.motivo }
    return { leitura: linhasDaLeitura(lista.contas), leituraEm, contas: lista.contas }
  } catch (e) {
    return { motivo: e instanceof Error ? e.name : 'desconhecido' }
  }
}

/** Lê a URL e devolve as linhas a guardar; a falha e a resposta sem conta bancária já saem como o resultado da rota, com a frase de quem chamou. */
async function lerParaGuardar(url: string, frases: { falhou: string; semContas: string }): Promise<{ linhas: LinhaLida[]; leituraEm: Date } | ResultadoLeituraOpenFinance> {
  const lido = await lerDaUrl(url)
  if ('motivo' in lido) return falhou(lido.motivo, frases.falhou)
  const { leitura, leituraEm } = lido
  if (leitura.situacao === 'invalida') return falhou('conta_sem_id_valido', frases.falhou)
  if (leitura.situacao === 'sem_contas') return { ok: true, situacao: 'sem_contas', aviso: frases.semContas }
  return { linhas: leitura.linhas, leituraEm }
}

/**
 * Lê as contas da URL PRÓPRIA do grupo (a global é de outra empresa e nunca vale aqui) e guarda a lista. A leitura chama o mcp.ai
 * fora da transação, que é demorada; só a gravação tranca o grupo. Quem chama já conferiu o papel e a Liberação.
 */
export async function lerContasDoGrupo(grupoId: string): Promise<ResultadoLeituraOpenFinance> {
  const credencial = await credencialMcpDoGrupoPorId(grupoId)
  if (!credencial?.url) return { ok: true, situacao: 'sem_url' }

  const lida = await lerParaGuardar(credencial.url, { falhou: FRASE_FALHOU, semContas: FRASE_SEM_CONTAS })
  if ('ok' in lida) return lida
  const guardada = await guardarLeitura({ grupoId, url: credencial.url, ...lida })
  return { ok: true, situacao: guardada ? 'lida' : 'descartada' }
}

/**
 * Cadastra ou troca a URL do grupo. A leitura roda com a URL NOVA antes de gravar: só se ela trouxe conta bancária a URL e a lista
 * entram, na mesma transação, e as contas que só a antiga trazia ficam riscadas. Falhou ou veio sem conta: nada muda e a anterior
 * segue valendo. Quem chama já conferiu papel, origem, grupo, Liberação e o formato da URL.
 */
export async function trocarUrlDoGrupo({ grupoId, url, usuarioId }: { grupoId: string; url: string; usuarioId: string }): Promise<ResultadoLeituraOpenFinance> {
  // Ainda sem saber se havia URL antes: um erro ao ler isso não tem como dizer que a anterior segue valendo.
  let nota = ''
  try {
    // O valor de antes, ainda cifrado: a transação só confere que ele não mudou durante o teste.
    const [antes] = await db.select({ url: grupos.mcpaiEndpointUrl }).from(grupos).where(eq(grupos.id, grupoId)).limit(1)
    const urlAntes = antes?.url ?? null
    const urlNovaCifrada = cifrarUrlMcp(url)
    nota = urlAntes?.trim() ? FRASE_URL_ANTERIOR_VALE : ''

    const lida = await lerParaGuardar(url, { falhou: FRASE_URL_NAO_RESPONDEU + nota, semContas: FRASE_SEM_CONTAS + nota })
    if ('ok' in lida) return lida
    const guardada = await guardarLeitura({ grupoId, troca: { urlAntes, urlNovaCifrada, usuarioId }, ...lida })
    return { ok: true, situacao: guardada ? 'lida' : 'descartada' }
  } catch (e) {
    // Erro do banco ou da cifra: a transação, se chegou a abrir, desfez tudo, então a URL anterior (se havia) segue valendo. Só o nome do erro vai ao log.
    return falhou(e instanceof Error ? e.name : 'desconhecido', FRASE_FALHOU + nota)
  }
}

/** A linha lida como entra em open_finance_contas: a Conta e o grupo vêm do servidor, nunca da leitura. Sem respostas: a conta nasce fora do PIX e de Despesas. */
export const linhaParaGuardar = (grupo: { id: string; contaId: string }, l: LinhaLida, vistaEm: Date) => ({
  contaId: grupo.contaId,
  grupoId: grupo.id,
  contaMcpai: l.contaMcpai,
  banco: l.banco,
  tipo: l.tipo,
  final: l.final,
  titularDocumento: l.titularDocumento,
  itemMcpai: l.itemMcpai,
  vistaEm,
})

type Gravacao = {
  grupoId: string; linhas: LinhaLida[]; leituraEm: Date
  /** Os tipos que a leitura trouxe: só as contas guardadas deles podem ser riscadas por não terem vindo (o sync lê só a lista BANK: o cartão guardado não sumiu por isso). Sem ele, todos. */
  tiposLidos?: readonly TipoDaConta[]
} & (
  // Leitura da URL gravada: ela tem de seguir sendo esta.
  | { url: string; troca?: undefined }
  // Troca: a URL gravada tem de ser a do começo do pedido, e a nova entra junto com a lista.
  | { troca: { urlAntes: string | null; urlNovaCifrada: string; usuarioId: string }; url?: undefined })

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * false = a leitura ficou velha (URL trocada ou outra leitura mais nova já gravou) e foi descartada. Com `daConversao`, roda na
 * transação de quem chama (a conversão do grupo, que já trancou o grupo); sem ele, abre a própria.
 */
export async function guardarLeitura({ grupoId, url, troca, linhas, leituraEm, tiposLidos }: Gravacao, daConversao?: Tx): Promise<boolean> {
  const emTransacao = <T>(f: (tx: Tx) => Promise<T>) => (daConversao ? f(daConversao) : db.transaction(f))
  return emTransacao(async tx => {
    // A Conta da linha sai do grupo trancado, nunca do pedido.
    const grupo = await travarGrupo(tx, grupoId)

    const [atual] = await tx.select({ url: grupos.mcpaiEndpointUrl }).from(grupos).where(eq(grupos.id, grupo.id))
    const aindaEsta = troca ? (atual?.url ?? null) === troca.urlAntes : !!atual?.url && decifrar(atual.url).toString('utf8').trim() === url
    if (!aindaEsta) return false

    // A data de ausência também conta: uma leitura mais nova pode só ter riscado contas, sem tocar em nenhuma vista_em.
    const [maisNova] = await tx.select({ id: openFinanceContas.id }).from(openFinanceContas)
      .where(and(eq(openFinanceContas.grupoId, grupo.id), sql`greatest(${openFinanceContas.vistaEm}, ${openFinanceContas.ausenteDesde}) > ${leituraEm.toISOString()}::timestamptz`))
      .limit(1)
    if (maisNova) return false

    const guardadas = await tx.select({ contaMcpai: openFinanceContas.contaMcpai, ausenteDesde: openFinanceContas.ausenteDesde, tipo: openFinanceContas.tipo })
      .from(openFinanceContas).where(eq(openFinanceContas.grupoId, grupo.id))
    const sumidas = contasSumidas(guardadas.filter(g => !tiposLidos || tiposLidos.includes(g.tipo as TipoDaConta)), linhas)

    await tx.insert(openFinanceContas)
      .values(linhas.map(l => linhaParaGuardar(grupo, l, leituraEm)))
      .onConflictDoUpdate({
        target: [openFinanceContas.grupoId, openFinanceContas.contaMcpai],
        set: {
          banco: sql`excluded.banco`,
          tipo: sql`excluded.tipo`,
          final: sql`excluded.final`,
          // O banco que deixou de informar o titular não apaga o guardado: apagar derrubaria, em silêncio, a trava da outra Rede.
          titularDocumento: sql`coalesce(excluded.titular_documento, ${openFinanceContas.titularDocumento})`,
          // Idem a conexão: o guardado só some se a conta trouxer outra. Apagar soltaria, em silêncio, a trava de quem liberou a conexão inteira.
          itemMcpai: sql`coalesce(excluded.item_mcpai, ${openFinanceContas.itemMcpai})`,
          vistaEm: sql`excluded.vista_em`,
          // A conta voltou: as respostas dela seguem como estavam.
          ausenteDesde: null,
        },
        setWhere: eq(openFinanceContas.contaId, grupo.contaId),
      })

    // O cartão cuja conexão passou a ter dois titulares perde o guardado: o coalesce acima só cobre o "não informado".
    const emConflito = linhas.filter(l => l.titularEmConflito).map(l => l.contaMcpai)
    if (emConflito.length > 0) {
      await tx.update(openFinanceContas).set({ titularDocumento: null })
        .where(and(eq(openFinanceContas.grupoId, grupo.id), inArray(openFinanceContas.contaMcpai, emConflito)))
    }

    if (sumidas.length > 0) {
      await tx.update(openFinanceContas).set({ ausenteDesde: leituraEm })
        .where(and(eq(openFinanceContas.grupoId, grupo.id), inArray(openFinanceContas.contaMcpai, sumidas)))
    }

    if (troca) {
      await tx.update(grupos).set({ mcpaiEndpointUrl: troca.urlNovaCifrada }).where(eq(grupos.id, grupo.id))
      // O log diz só que houve troca e se foi a primeira URL: nunca o valor nem o final, porque a URL é senha.
      await registrarAcaoSensivel({
        tipo: 'opcao_grupo_alterada', usuarioId: troca.usuarioId, grupoId: grupo.id,
        detalhe: { opcao: 'url_open_finance', grupoId: grupo.id, primeira: !troca.urlAntes?.trim() },
      }, tx)
    }
    return true
  })
}

/** A conta guardada como a página a lê: com as respostas do grupo (pix, despesa, custo) e sem o id dela no mcp.ai. */
export type ContaGuardada = Pick<typeof openFinanceContas.$inferSelect,
  'id' | 'banco' | 'final' | 'titularDocumento' | 'vistaEm' | 'ausenteDesde' | 'pix' | 'despesa' | 'despesaDesde' | 'pixCustoTaxa' | 'respondidoEm'> & { tipo: TipoDaConta }

/** O que o MOVA sabe de um CNPJ titular. CNPJ que nenhum grupo cadastrou (ou CPF) fica fora do mapa: é "fora do MOVA". */
export type TitularConhecido = { tipo: 'rede'; razaoSocial: string | null } | { tipo: 'outra_rede'; rede: string }

/** A lista guardada do grupo. Grupo e Conta no where: o grupo vem de um registro lido no servidor, e a linha só serve se for dessa Conta. */
export async function listarContasDoGrupo(contaId: string, grupoId: string): Promise<ContaGuardada[]> {
  const linhas = await db.select({
    id: openFinanceContas.id, banco: openFinanceContas.banco, tipo: openFinanceContas.tipo, final: openFinanceContas.final,
    titularDocumento: openFinanceContas.titularDocumento, vistaEm: openFinanceContas.vistaEm, ausenteDesde: openFinanceContas.ausenteDesde,
    pix: openFinanceContas.pix, despesa: openFinanceContas.despesa, despesaDesde: openFinanceContas.despesaDesde,
    pixCustoTaxa: openFinanceContas.pixCustoTaxa, respondidoEm: openFinanceContas.respondidoEm,
  }).from(openFinanceContas)
    .where(and(eq(openFinanceContas.contaId, contaId), eq(openFinanceContas.grupoId, grupoId)))
    .orderBy(openFinanceContas.banco, openFinanceContas.final, openFinanceContas.contaMcpai)
  // A 0249 só aceita os três tipos de TipoDaConta.
  return linhas.map(l => ({ ...l, tipo: l.tipo as TipoDaConta }))
}

/**
 * De quem são os CNPJs titulares da lista. O CNPJ existe em um grupo só, de qualquer Rede, ativo ou não (0232): uma consulta
 * basta. De outra Rede sai só o nome da Rede, nunca o grupo, a loja nem a razão social. Só a página do Admin Geral a chama.
 */
export async function titularesDaLista(contaId: string, documentos: readonly (string | null)[]): Promise<Map<string, TitularConhecido>> {
  const cnpjs = [...new Set(documentos.filter((d): d is string => d?.length === 14))]
  if (cnpjs.length === 0) return new Map()
  const linhas = await db.select({ cnpj: cnpjsGrupo.cnpj, razaoSocial: cnpjsGrupo.razaoSocial, contaId: grupos.contaId, rede: contas.nome })
    .from(cnpjsGrupo)
    .innerJoin(grupos, eq(grupos.id, cnpjsGrupo.grupoId))
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .where(inArray(cnpjsGrupo.cnpj, cnpjs))
  return new Map(linhas.map((l): [string, TitularConhecido] =>
    [l.cnpj, l.contaId === contaId ? { tipo: 'rede', razaoSocial: l.razaoSocial } : { tipo: 'outra_rede', rede: l.rede }]))
}

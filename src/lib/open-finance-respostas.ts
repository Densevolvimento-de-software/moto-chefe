// Open Finance por conta (#634, ADR-0028): o "Salvar" de uma conta do grupo. Casca fina: o que o pedido pode gravar é decidido por
// respostaDoPedido (open-finance-por-conta.ts). Aqui entram a ordem das conferências, o banco e o log. Só as 4 respostas e quem/quando
// respondeu são gravados: nunca as colunas da leitura (vista_em, ausente_desde, titular, banco, tipo, final), senão a regra da leitura
// que descarta a mais velha passaria a ver o Salvar como uma leitura (open-finance-contas.ts).
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cnpjsGrupo, contas, grupos, openFinanceContas, openFinanceConversoes } from '@/lib/db/schema'
import { travarGrupo } from '@/lib/cnpj-da-loja-cadastro'
import { indiceDeUnicidade } from '@/lib/erro-pg'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { jeitoDeHojeDoGrupo } from '@/lib/open-finance-config-de-hoje'
import { contaGuardadaNoJeitoDeHoje, type ContaGuardadaParaTrava } from '@/lib/open-finance-conversao'
import { despesaPedeLerDeNovo, FRASE_NAO_CONVERTIDO, respostaDoPedido, type GrupoComSim, type OutroGrupoComSim, type TravasDaConta } from '@/lib/open-finance-por-conta'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ehUuid } from '@/lib/uuid'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const FRASE_CONTA_NAO_ENCONTRADA = 'Conta não encontrada.'
// Chave da tranca comum do Editar grupo (ID novo no PIX), do Salvar "Sim" no PIX e da conversão que grava "Sim" no PIX; ver `travarSimDoPix`. Exportada para o teste de corrida segurar a mesma.
export const CHAVE_DA_TRAVA_SIM_X_IDS = 'open_finance_pix_sim_x_ids'
// Os dois índices parciais da 0249: a mesma conta com "Sim" em dois grupos, no PIX e em Despesas.
const INDICES_DA_TRAVA = ['open_finance_contas_conta_mcpai_pix_key', 'open_finance_contas_conta_mcpai_despesa_key']

type PedidoDoSalvar = { grupoId: string; linhaId: string; pedido: unknown; usuarioId: string }

/**
 * Grava a resposta de uma linha do grupo. Quem chama já conferiu login e papel (Admin Geral). Recusa vira RecusaUsuario.
 * Dois grupos que dão "Sim" em Despesas (sem PIX no pedido, que não toma a tranca) na mesma conta ao mesmo tempo passam juntos pela conferência: o índice parcial barra o segundo
 * (23505) e a 2ª tentativa roda a conferência de novo, já vendo o "Sim" gravado, e devolve a frase da trava com o nome do outro. No PIX
 * o segundo já espera o primeiro pela tranca de `travarSimDoPix` e vê o "Sim" na 1ª conferência; a tentativa a mais fica como rede.
 */
export async function salvarResposta(p: PedidoDoSalvar): Promise<void> {
  try {
    await db.transaction(tx => gravar(tx, p))
  } catch (e) {
    if (!INDICES_DA_TRAVA.includes(indiceDeUnicidade(e) ?? '')) throw e
    await db.transaction(tx => gravar(tx, p))
  }
}

async function gravar(tx: Tx, { grupoId, linhaId, pedido, usuarioId }: PedidoDoSalvar) {
  const grupo = await travarGrupo(tx, grupoId)
  // A linha tem de ser do grupo do pedido, e desta Conta: de outro grupo, inexistente e id que nem é UUID recebem a mesma frase.
  const [linha] = typeof linhaId === 'string' && ehUuid(linhaId)
    ? await tx.select().from(openFinanceContas)
      .where(and(eq(openFinanceContas.id, linhaId), eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId)))
    : []
  if (!linha) throw new RecusaUsuario(FRASE_CONTA_NAO_ENCONTRADA)

  // O grupo da linha, não o ativo do menu: ação sobre um registro decide pelo grupo dele (ADR-0022).
  if (!(await liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, grupo.id))) throw new RecusaUsuario(MENSAGEM_LIBERACAO_DESLIGADA)
  if (!(await grupoConvertido(tx, grupo.id))) throw new RecusaUsuario(FRASE_NAO_CONVERTIDO)

  // Quem grava "Sim" no PIX confere os IDs guardados dos outros grupos (T3, `simsDeHoje`) e o Editar grupo confere os "Sim" gravados (`grupoComSimNosIds`):
  // pela mesma tranca, um lê o que o outro confirmou. Antes de `grupoComSim`, que é quem lê.
  if (pedeSimNoPix(pedido)) await travarSimDoPix(tx)
  const decisao = respostaDoPedido(pedido, { ...linha, titularDeOutraRede: await titularDeOutraRede(tx, grupo.contaId, linha.titularDocumento) }, await grupoComSim(tx, grupo, linha))
  if (!decisao.ok) throw new RecusaUsuario(decisao.erro)
  const r = decisao.resposta

  const [nova] = await tx.update(openFinanceContas).set({
    despesa: r.despesa,
    despesaDesde: r.despesaDesde,
    pix: r.pix,
    pixCustoTaxa: r.pixCustoTaxa ?? linha.pixCustoTaxa,
    // A conta que volta a entrar no PIX lê o histórico dela de novo (L4): o "Não" de antes deixou buraco na marca. "Sim" que continua "Sim" (só o custo mudou) mantém a marca.
    ...(r.pix && !linha.pix ? { pixLidoEm: null } : {}),
    // O mesmo em Despesas: "Não" para "Sim", ou "Desde" mais cedo (ou vazio), faz a conta ler de novo desde o "Desde". Só o custo do PIX mudando mantém a marca.
    ...(despesaPedeLerDeNovo(linha, r) ? { despesaLidaEm: null } : {}),
    respondidoEm: sql`now()`,
    respondidoPor: usuarioId,
  }).where(and(eq(openFinanceContas.id, linha.id), eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId)))
    .returning({ pix: openFinanceContas.pix, despesa: openFinanceContas.despesa, despesaDesde: openFinanceContas.despesaDesde, custo: openFinanceContas.pixCustoTaxa })
  // A linha acabou de ser lida com o grupo trancado: sumir antes do update não é recusa de usuário, é defeito.
  if (!nova) throw new Error('open_finance_contas: a linha lida não foi atualizada')

  // Sem a conta do mcp.ai, o titular, o banco e o final: o log não é lugar de dado da conta bancária.
  const de = { pix: linha.pix, despesa: linha.despesa, despesaDesde: linha.despesaDesde, custo: linha.pixCustoTaxa }
  await registrarAcaoSensivel({ tipo: 'opcao_grupo_alterada', usuarioId, grupoId: grupo.id, detalhe: { opcao: 'open_finance_resposta', linhaId: linha.id, de, para: nova } }, tx)
}

const pedeSimNoPix = (pedido: unknown) => typeof pedido === 'object' && pedido !== null && (pedido as { pix?: unknown }).pix === true

/**
 * A tranca comum entre o Editar grupo de H (ID novo no PIX) e quem grava "Sim" no PIX de G, o Salvar e a conversão do grupo (#634 PR5b): sem ela, cada um confere antes de o outro gravar e
 * os dois passam, deixando a conta na lista de H e em "Sim" em G (o PIX dividido que a trava existe para impedir). É uma tranca de transação, solta no
 * commit; quem chega depois espera e, ao seguir, já lê o que o primeiro gravou (as leituras da transação, em READ COMMITTED, veem o que foi confirmado).
 * Sempre DEPOIS de `travarGrupo`, nos dois caminhos: tomada antes, uma gravação que segura a tranca e espera a linha do grupo travaria contra outra que segura
 * a linha e espera a tranca (impasse). Só quem tem o que conferir a pede (ID novo, "Sim" no PIX): o resto não espera ninguém.
 */
export async function travarSimDoPix(tx: Pick<typeof db, 'execute'>): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${CHAVE_DA_TRAVA_SIM_X_IDS}))`)
}

/** O grupo já foi convertido para as respostas por conta (há o marcador da 0250). Só a conversão grava o marcador. */
export async function grupoConvertido(exec: Pick<typeof db, 'select'>, grupoId: string): Promise<boolean> {
  const [marca] = await exec.select({ grupoId: openFinanceConversoes.grupoId }).from(openFinanceConversoes).where(eq(openFinanceConversoes.grupoId, grupoId))
  return !!marca
}

// Titular que é CNPJ de loja de outra Rede (ativo ou não): a conta é de outra empresa e não recebe resposta aqui. CPF e CNPJ fora do
// MOVA não casam com nenhum CNPJ guardado.
export async function titularDeOutraRede(leitor: Leitor, contaId: string, documento: string | null): Promise<boolean> {
  if (!documento) return false
  const [achado] = await leitor.select({ id: cnpjsGrupo.id }).from(cnpjsGrupo)
    .innerJoin(grupos, eq(grupos.id, cnpjsGrupo.grupoId))
    .where(and(eq(cnpjsGrupo.cnpj, documento), ne(grupos.contaId, contaId)))
    .limit(1)
  return !!achado
}

// Quem trava esta conta, por pergunta, para o Salvar recusar o "Sim" dela. Só o nome do grupo vai à frase.
async function grupoComSim(tx: Tx, grupo: GrupoDaBusca, linha: ContaGuardadaParaTrava): Promise<GrupoComSim> {
  const travas = await travasDeOutrosGrupos(tx, grupo, [linha])
  return { pix: travas.pix.get(linha.contaMcpai)?.grupo ?? null, despesa: travas.despesa.get(linha.contaMcpai)?.grupo ?? null }
}

// Os índices da 0249 são parciais: o planner só os usa se o WHERE repetir o predicado deles. O unique (grupo_id, conta_mcpai) não ajuda
// com `grupo_id <>`, e sem o predicado a busca varria o índice inteiro a cada Salvar, com o grupo trancado. Espelha os índices: a linha
// legado (conta que já está em dois grupos) sai só da trava da sua pergunta.
const TEM_SIM = {
  pix: sql`${openFinanceContas.pix} and not ${openFinanceContas.legadoPix}`,
  despesa: sql`${openFinanceContas.despesa} and not ${openFinanceContas.legadoDespesa}`,
}

type Leitor = Pick<typeof db, 'select'>

// A busca única do "Sim" de outro grupo: o Salvar (para recusar) e a página do Admin Geral (para travar a pergunta) leem a mesma. O id do mcp.ai
// é global, então ela atravessa as Contas de propósito, porque a trava vale entre elas (0249). Chega aqui o Admin Geral (Salvar, página, Editar grupo, conversão) e, pelos avisos da
// loja (`avisosDaLojaDoGrupo` -> `travasEmBoolean`), a requisição da própria loja: para ela só saem booleanos, nunca o nome do outro grupo nem o da Rede (D1: o nome é do Admin Geral).
// Sendo únicos os índices, sobra no máximo uma linha por conta e pergunta. Exportada para o teste de plano ler o SQL real, não uma cópia dele, e para a conversão do grupo usar a mesma busca.
export function buscaDoSim(leitor: Leitor, pergunta: keyof typeof TEM_SIM, grupoId: string, contasMcpai: string[]) {
  return leitor.select({ contaMcpai: openFinanceContas.contaMcpai, grupo: grupos.nome, rede: contas.nome }).from(openFinanceContas)
    .innerJoin(grupos, eq(grupos.id, openFinanceContas.grupoId))
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .where(and(inArray(openFinanceContas.contaMcpai, contasMcpai), ne(openFinanceContas.grupoId, grupoId), TEM_SIM[pergunta]))
}

type SimsPorPergunta = Record<keyof typeof TEM_SIM, Map<string, OutroGrupoComSim>>
type GrupoDaBusca = { id: string; contaId: string }
const PERGUNTAS = Object.keys(TEM_SIM) as (keyof typeof TEM_SIM)[]

async function simsDeOutrosGrupos(leitor: Leitor, grupoId: string, contasMcpai: string[]): Promise<SimsPorPergunta> {
  const lidos = (linhas: { contaMcpai: string; grupo: string; rede: string }[]) => new Map(linhas.map((l): [string, OutroGrupoComSim] => [l.contaMcpai, { grupo: l.grupo, rede: l.rede }]))
  if (contasMcpai.length === 0) return { pix: new Map(), despesa: new Map() }
  return {
    pix: lidos(await buscaDoSim(leitor, 'pix', grupoId, contasMcpai)),
    despesa: lidos(await buscaDoSim(leitor, 'despesa', grupoId, contasMcpai)),
  }
}

// T3 (4d): o grupo da MESMA Rede, ativo e ainda não convertido, segue lendo o jeito de hoje (PIX e Despesas ainda não leem as respostas dele) e
// pode já ter a conta, sem nenhum "Sim" gravado que os índices da 0249 enxerguem. Trava pela regra de hoje, avaliada sobre a linha guardada
// (`contaGuardadaNoJeitoDeHoje`). A configuração de cada grupo é lida por `leitor`: dentro do Salvar, pela mesma transação (os outros grupos não
// são trancados; o Editar grupo de H com ID novo e o Salvar "Sim" no PIX passam um depois do outro pela tranca de `travarSimDoPix`, que o Salvar toma antes de ler aqui). Duas consultas por grupo (CNPJs e linhas de Despesas), nunca por linha. Entre Redes não há regra de hoje a avaliar (cada Rede tem os seus ids): vale o índice.
async function simsDeHoje(leitor: Leitor, grupo: GrupoDaBusca, linhas: ContaGuardadaParaTrava[]): Promise<SimsPorPergunta> {
  const achados: SimsPorPergunta = { pix: new Map(), despesa: new Map() }
  if (!linhas.some(l => l.tipo === 'corrente')) return achados
  // Só a PRESENÇA da URL de H (a coluna), nunca o valor: a regra de hoje não precisa dele, e URL que não abre em H não pode derrubar G. A
  // mesma consulta traz o que o jeito de hoje pede do grupo (sem o custo do PIX e sem reler `grupos`: 2 consultas por H em vez de 5).
  const temUrl = sql<boolean>`${grupos.mcpaiEndpointUrl} is not null and ${grupos.mcpaiEndpointUrl} <> ''`
  const naoConvertidos = await leitor.select({ id: grupos.id, nome: grupos.nome, rede: contas.nome, contaId: grupos.contaId, ativo: grupos.ativo, ids: grupos.mcpaiContasPixIds, temUrl }).from(grupos)
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .leftJoin(openFinanceConversoes, eq(openFinanceConversoes.grupoId, grupos.id))
    .where(and(eq(grupos.contaId, grupo.contaId), ne(grupos.id, grupo.id), eq(grupos.ativo, true), isNull(openFinanceConversoes.grupoId)))
    .orderBy(grupos.nome, grupos.id)
  for (const h of naoConvertidos) {
    const hoje = await jeitoDeHojeDoGrupo({ id: h.id, contaId: h.contaId, ativo: h.ativo, chavePropria: h.temUrl, ids: h.ids }, leitor)
    for (const l of linhas) {
      const entra = contaGuardadaNoJeitoDeHoje(l, hoje)
      for (const pergunta of PERGUNTAS) if (entra[pergunta] && !achados[pergunta].has(l.contaMcpai)) achados[pergunta].set(l.contaMcpai, { grupo: h.nome, rede: h.rede })
    }
  }
  return achados
}

// Quem trava cada conta nos outros grupos: o "Sim" de quem já respondeu e, onde ninguém respondeu ainda, o jeito de hoje do grupo não convertido.
// O "Sim" vem primeiro: é uma resposta gravada, e o jeito de hoje só vale enquanto o grupo não responde.
async function travasDeOutrosGrupos(leitor: Leitor, grupo: GrupoDaBusca, linhas: ContaGuardadaParaTrava[]): Promise<SimsPorPergunta> {
  const travas = await simsDeOutrosGrupos(leitor, grupo.id, linhas.map(l => l.contaMcpai))
  const deHoje = await simsDeHoje(leitor, grupo, linhas)
  for (const pergunta of PERGUNTAS) {
    for (const [conta, h] of deHoje[pergunta]) if (!travas[pergunta].has(conta)) travas[pergunta].set(conta, h)
  }
  return travas
}

/**
 * Para as linhas pedidas deste grupo, o outro grupo (e a Rede dele) que já tem "Sim" no PIX e em Despesas, ou que ainda não foi convertido e já tem a
 * conta pelo jeito de hoje (T3), por pergunta; só entram as linhas com alguma trava. É o que a página mostra no lugar do Sim/Não, pela mesma busca do Salvar. Os nomes só chegam à tela pela página do Admin Geral, depois de conferir o papel:
 * a loja chama por `travasEmBoolean`, que os descarta. A linha tem de ser deste grupo e desta Conta.
 */
export async function travasDoGrupo(contaId: string, grupoId: string, linhaIds: readonly string[]): Promise<Map<string, TravasDaConta>> {
  if (linhaIds.length === 0) return new Map()
  const minhas = await db.select({
    id: openFinanceContas.id, contaMcpai: openFinanceContas.contaMcpai, itemMcpai: openFinanceContas.itemMcpai,
    titularDocumento: openFinanceContas.titularDocumento, tipo: openFinanceContas.tipo, banco: openFinanceContas.banco,
  }).from(openFinanceContas)
    .where(and(inArray(openFinanceContas.id, [...linhaIds]), eq(openFinanceContas.grupoId, grupoId), eq(openFinanceContas.contaId, contaId)))
  const sims = await travasDeOutrosGrupos(db, { id: grupoId, contaId }, minhas)
  const travas = minhas.map((l): [string, TravasDaConta] => [l.id, { pix: sims.pix.get(l.contaMcpai) ?? null, despesa: sims.despesa.get(l.contaMcpai) ?? null }])
  return new Map(travas.filter(([, t]) => t.pix !== null || t.despesa !== null))
}

/**
 * O mesmo que `travasDoGrupo`, para a tela da loja: só se alguma pergunta da linha está travada por outro grupo, sem o nome dele nem o da Rede (D1: o nome é do Admin Geral).
 * Linha sem trava não entra no mapa.
 */
export async function travasEmBoolean(contaId: string, grupoId: string, linhaIds: readonly string[]): Promise<Map<string, { pix: boolean; despesa: boolean }>> {
  const travas = await travasDoGrupo(contaId, grupoId, linhaIds)
  return new Map([...travas].map(([id, t]) => [id, { pix: t.pix !== null, despesa: t.despesa !== null }]))
}

/**
 * Editar grupo (#634 PR5b, L3): dos IDs que a pessoa quer liberar no PIX do grupo (conta ou conexão do mcp.ai), o nome do outro grupo que já tem
 * "Sim" numa conta que eles abrem, ou null. Pela mesma busca do Salvar (`buscaDoSim`, que atravessa as Contas de propósito): só o nome do grupo
 * sai, e só para o Admin Geral, que é quem chama. Roda com o grupo trancado (`travarGrupo`), lendo aqui a lista que ele guarda, não a do começo do
 * pedido. Só os IDs NOVOS contam: a tela manda a lista inteira a cada Salvar, e um ID que o grupo já tinha (guardado antes de o outro grupo
 * responder "Sim") não pode impedir de mudar o nome. A conexão abre as contas correntes dela, as que a lista guardada conhece (`item_mcpai`).
 * Com ID novo, toma a tranca de `travarSimDoPix` antes de ler os "Sim": um Salvar "Sim" de G que chegou antes é esperado e visto; um que chega depois
 * espera este Editar e lê o ID já gravado (a trava de hoje, T3). A lista do próprio grupo é lida com ele trancado (`travarGrupo`), antes da tranca.
 */
export async function grupoComSimNosIds(leitor: Leitor & Pick<typeof db, 'execute'>, grupoId: string, ids: readonly string[]): Promise<string | null> {
  const [atual] = await leitor.select({ ids: grupos.mcpaiContasPixIds }).from(grupos).where(eq(grupos.id, grupoId))
  const novos = ids.filter(id => !atual.ids.includes(id))
  if (novos.length === 0) return null
  await travarSimDoPix(leitor)
  const dasConexoes = await leitor.select({ contaMcpai: openFinanceContas.contaMcpai }).from(openFinanceContas)
    .where(and(inArray(openFinanceContas.itemMcpai, novos), eq(openFinanceContas.tipo, 'corrente')))
  const achados = await buscaDoSim(leitor, 'pix', grupoId, [...new Set([...novos, ...dasConexoes.map(l => l.contaMcpai)])])
  // Mais de uma conta travada: o 1º nome em ordem alfabética, para a frase não variar de um Salvar para o outro.
  return achados.map(a => a.grupo).sort()[0] ?? null
}

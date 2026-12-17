// Open Finance por conta (#634, ADR-0028): o "Salvar" de uma conta do grupo. Casca fina: o que o pedido pode gravar é decidido por
// respostaDoPedido (open-finance-por-conta.ts). Aqui entram a ordem das conferências, o banco e o log. Só as 4 respostas e quem/quando
// respondeu são gravados: nunca as colunas da leitura (vista_em, ausente_desde, titular, banco, tipo, final), senão a regra da leitura
// que descarta a mais velha passaria a ver o Salvar como uma leitura (open-finance-contas.ts).
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cnpjsGrupo, contas, grupos, openFinanceContas, openFinanceConversoes } from '@/lib/db/schema'
import { travarGrupo } from '@/lib/cnpj-da-loja-cadastro'
import { indiceDeUnicidade } from '@/lib/erro-pg'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { FRASE_NAO_CONVERTIDO, respostaDoPedido, type GrupoComSim, type OutroGrupoComSim, type TravasDaConta } from '@/lib/open-finance-por-conta'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ehUuid } from '@/lib/uuid'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const FRASE_CONTA_NAO_ENCONTRADA = 'Conta não encontrada.'
// Os dois índices parciais da 0249: a mesma conta com "Sim" em dois grupos, no PIX e em Despesas.
const INDICES_DA_TRAVA = ['open_finance_contas_conta_mcpai_pix_key', 'open_finance_contas_conta_mcpai_despesa_key']

type PedidoDoSalvar = { grupoId: string; linhaId: string; pedido: unknown; usuarioId: string }

/**
 * Grava a resposta de uma linha do grupo. Quem chama já conferiu login e papel (Admin Geral). Recusa vira RecusaUsuario.
 * Dois grupos que dão "Sim" na mesma conta ao mesmo tempo passam juntos pela conferência: o índice parcial barra o segundo
 * (23505) e a 2ª tentativa roda a conferência de novo, já vendo o "Sim" gravado, e devolve a frase da trava com o nome do outro.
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

  const decisao = respostaDoPedido(pedido, { ...linha, titularDeOutraRede: await titularDeOutraRede(tx, grupo.contaId, linha.titularDocumento) }, await grupoComSim(tx, grupo.id, linha.contaMcpai))
  if (!decisao.ok) throw new RecusaUsuario(decisao.erro)
  const r = decisao.resposta

  const [nova] = await tx.update(openFinanceContas).set({
    despesa: r.despesa,
    despesaDesde: r.despesaDesde,
    pix: r.pix,
    pixCustoTaxa: r.pixCustoTaxa ?? linha.pixCustoTaxa,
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

/** O grupo já foi convertido para as respostas por conta (há o marcador da 0250). Só a conversão grava o marcador. */
export async function grupoConvertido(exec: Pick<typeof db, 'select'>, grupoId: string): Promise<boolean> {
  const [marca] = await exec.select({ grupoId: openFinanceConversoes.grupoId }).from(openFinanceConversoes).where(eq(openFinanceConversoes.grupoId, grupoId))
  return !!marca
}

// Titular que é CNPJ de loja de outra Rede (ativo ou não): a conta é de outra empresa e não recebe resposta aqui. CPF e CNPJ fora do
// MOVA não casam com nenhum CNPJ guardado.
export async function titularDeOutraRede(tx: Tx, contaId: string, documento: string | null): Promise<boolean> {
  if (!documento) return false
  const [achado] = await tx.select({ id: cnpjsGrupo.id }).from(cnpjsGrupo)
    .innerJoin(grupos, eq(grupos.id, cnpjsGrupo.grupoId))
    .where(and(eq(cnpjsGrupo.cnpj, documento), ne(grupos.contaId, contaId)))
    .limit(1)
  return !!achado
}

// Quem já tem "Sim" nesta conta do mcp.ai, por pergunta, para o Salvar recusar o "Sim" dela. Só o nome do grupo vai à frase.
async function grupoComSim(tx: Tx, grupoId: string, contaMcpai: string): Promise<GrupoComSim> {
  const sims = await simsDeOutrosGrupos(tx, grupoId, [contaMcpai])
  return { pix: sims.pix.get(contaMcpai)?.grupo ?? null, despesa: sims.despesa.get(contaMcpai)?.grupo ?? null }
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
// é global, então ela atravessa as Contas de propósito, porque a trava vale entre elas (0249); só o Admin Geral chega aqui (o nome do outro
// grupo e da Rede é dele, D1) e só os dois nomes saem. Sendo únicos os índices, sobra no máximo uma linha por conta e pergunta. Exportada
// para o teste de plano ler o SQL real, não uma cópia dele, e para a conversão do grupo usar a mesma busca.
export function buscaDoSim(leitor: Leitor, pergunta: keyof typeof TEM_SIM, grupoId: string, contasMcpai: string[]) {
  return leitor.select({ contaMcpai: openFinanceContas.contaMcpai, grupo: grupos.nome, rede: contas.nome }).from(openFinanceContas)
    .innerJoin(grupos, eq(grupos.id, openFinanceContas.grupoId))
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .where(and(inArray(openFinanceContas.contaMcpai, contasMcpai), ne(openFinanceContas.grupoId, grupoId), TEM_SIM[pergunta]))
}

type SimsPorPergunta = Record<keyof typeof TEM_SIM, Map<string, OutroGrupoComSim>>

async function simsDeOutrosGrupos(leitor: Leitor, grupoId: string, contasMcpai: string[]): Promise<SimsPorPergunta> {
  const lidos = (linhas: { contaMcpai: string; grupo: string; rede: string }[]) => new Map(linhas.map((l): [string, OutroGrupoComSim] => [l.contaMcpai, { grupo: l.grupo, rede: l.rede }]))
  if (contasMcpai.length === 0) return { pix: new Map(), despesa: new Map() }
  return {
    pix: lidos(await buscaDoSim(leitor, 'pix', grupoId, contasMcpai)),
    despesa: lidos(await buscaDoSim(leitor, 'despesa', grupoId, contasMcpai)),
  }
}

/**
 * Para as linhas pedidas deste grupo, o outro grupo (e a Rede dele) que já tem "Sim" no PIX e em Despesas, por pergunta; só entram as linhas com
 * alguma trava. É o que a página mostra no lugar do Sim/Não, pela mesma busca do Salvar. Só a página do Admin Geral chama, depois de conferir o papel:
 * o nome de outro grupo e de outra Rede não sai para mais ninguém. A linha tem de ser deste grupo e desta Conta.
 */
export async function travasDoGrupo(contaId: string, grupoId: string, linhaIds: readonly string[]): Promise<Map<string, TravasDaConta>> {
  if (linhaIds.length === 0) return new Map()
  const minhas = await db.select({ id: openFinanceContas.id, contaMcpai: openFinanceContas.contaMcpai }).from(openFinanceContas)
    .where(and(inArray(openFinanceContas.id, [...linhaIds]), eq(openFinanceContas.grupoId, grupoId), eq(openFinanceContas.contaId, contaId)))
  const sims = await simsDeOutrosGrupos(db, grupoId, minhas.map(l => l.contaMcpai))
  const travas = minhas.map((l): [string, TravasDaConta] => [l.id, { pix: sims.pix.get(l.contaMcpai) ?? null, despesa: sims.despesa.get(l.contaMcpai) ?? null }])
  return new Map(travas.filter(([, t]) => t.pix !== null || t.despesa !== null))
}

// Open Finance por conta (#634, ADR-0028): o "Salvar" de uma conta do grupo. Casca fina: o que o pedido pode gravar é decidido por
// respostaDoPedido (open-finance-por-conta.ts). Aqui entram a ordem das conferências, o banco e o log. Só as 4 respostas e quem/quando
// respondeu são gravados: nunca as colunas da leitura (vista_em, ausente_desde, titular, banco, tipo, final), senão a regra da leitura
// que descarta a mais velha passaria a ver o Salvar como uma leitura (open-finance-contas.ts).
import { and, eq, ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cnpjsGrupo, grupos, openFinanceContas, openFinanceConversoes } from '@/lib/db/schema'
import { travarGrupo } from '@/lib/cnpj-da-loja-cadastro'
import { indiceDeUnicidade } from '@/lib/erro-pg'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { respostaDoPedido, type GrupoComSim } from '@/lib/open-finance-por-conta'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ehUuid } from '@/lib/uuid'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const FRASE_CONTA_NAO_ENCONTRADA = 'Conta não encontrada.'
const FRASE_NAO_CONVERTIDO = 'Converta este grupo antes de responder.'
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
  const [convertido] = await tx.select({ grupoId: openFinanceConversoes.grupoId }).from(openFinanceConversoes).where(eq(openFinanceConversoes.grupoId, grupo.id))
  if (!convertido) throw new RecusaUsuario(FRASE_NAO_CONVERTIDO)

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

// Titular que é CNPJ de loja de outra Rede (ativo ou não): a conta é de outra empresa e não recebe resposta aqui. CPF e CNPJ fora do
// MOVA não casam com nenhum CNPJ guardado.
async function titularDeOutraRede(tx: Tx, contaId: string, documento: string | null): Promise<boolean> {
  if (!documento) return false
  const [achado] = await tx.select({ id: cnpjsGrupo.id }).from(cnpjsGrupo)
    .innerJoin(grupos, eq(grupos.id, cnpjsGrupo.grupoId))
    .where(and(eq(cnpjsGrupo.cnpj, documento), ne(grupos.contaId, contaId)))
    .limit(1)
  return !!achado
}

// Quem já tem "Sim" nesta conta do mcp.ai, por pergunta. O id do mcp.ai é global: a busca atravessa as Contas de propósito, porque a
// trava vale entre elas (0249) e só o Admin Geral chega aqui (o nome do outro grupo é dele). Espelha os índices: a linha legado sai da sua trava.
async function grupoComSim(tx: Tx, grupoId: string, contaMcpai: string): Promise<GrupoComSim> {
  const outras = await tx.select({
    nome: grupos.nome, pix: openFinanceContas.pix, legadoPix: openFinanceContas.legadoPix, despesa: openFinanceContas.despesa, legadoDespesa: openFinanceContas.legadoDespesa,
  }).from(openFinanceContas)
    .innerJoin(grupos, eq(grupos.id, openFinanceContas.grupoId))
    .where(and(eq(openFinanceContas.contaMcpai, contaMcpai), ne(openFinanceContas.grupoId, grupoId)))
    .orderBy(grupos.nome)
  return {
    pix: outras.find(o => o.pix && !o.legadoPix)?.nome ?? null,
    despesa: outras.find(o => o.despesa && !o.legadoDespesa)?.nome ?? null,
  }
}

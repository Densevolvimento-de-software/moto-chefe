// O que os syncs do Open Finance por conta têm em comum (#634): o do PIX e o de Despesas leem as respostas guardadas em open_finance_contas,
// conta a conta, pela URL própria do grupo. Só banco e a liberação: a leitura do extrato e a gravação de cada sync ficam com ele.
import { db } from '@/lib/db'
import { openFinanceContas } from '@/lib/db/schema'
import { and, eq, inArray, lte } from 'drizzle-orm'
import type { GrupoComConta } from '@/lib/acesso-grupo'
import { soDigitosDoc } from '@/lib/documento'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import type { ContaDaUrl } from '@/lib/mcpai'
import { credencialMcpDoGrupoPorId } from '@/lib/mcpai-credencial'
import { linhaParaGuardar } from '@/lib/open-finance-contas'
import { linhasDaLeitura } from '@/lib/open-finance-leitura'
import type { SituacaoDaConta } from '@/lib/open-finance-por-conta'
import { grupoConvertido, titularDeOutraRede } from '@/lib/open-finance-respostas'

/**
 * A URL PRÓPRIA do mcp.ai se o sync deste grupo lê as respostas por conta, senão null. Só com a chave ligada para o grupo, a conversão feita e a URL própria
 * (a global é de outra empresa e não vale). Falta um deles e o grupo segue pelo jeito de hoje, sem mudar nada (L5). A URL é lida aqui, uma vez, e vai até a leitura
 * do extrato: relê-la pelo grupo cairia na global se a do grupo fosse removida no meio.
 */
export async function urlDoSyncPorConta(grupoId: string): Promise<string | null> {
  if (!await liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, grupoId) || !await grupoConvertido(db, grupoId)) return null
  return (await credencialMcpDoGrupoPorId(grupoId))?.url ?? null
}

/**
 * L1: a conta que a página ainda não leu entra na lista do grupo sem resposta (fora do PIX e de Despesas), para a loja poder ser avisada (PR6). Só insere:
 * a linha que já existe não é reaberta nem reescrita, e a Conta e o grupo vêm do servidor. Id inválido no mcp.ai não anota nada, e não derruba o sync.
 */
async function anotarContasNovas(grupo: GrupoComConta, novas: readonly ContaDaUrl[]) {
  const lida = linhasDaLeitura([...novas])
  if (lida.situacao !== 'lida') return
  const vistaEm = new Date()
  await db.insert(openFinanceContas).values(lida.linhas.map(l => linhaParaGuardar(grupo, l, vistaEm)))
    .onConflictDoNothing({ target: [openFinanceContas.grupoId, openFinanceContas.contaMcpai] })
}

/** A linha guardada de uma conta da lista ao vivo, com o que o sync decide a partir do titular. */
type ContaGuardadaDoSync = typeof openFinanceContas.$inferSelect & SituacaoDaConta

/**
 * As linhas guardadas das contas da lista ao vivo, para o sync de uma pergunta (`pix` ou `despesa`) decidir quais lê. Só leem-se linhas deste grupo E desta Conta
 * (a mesma conta do mcp.ai pode ter linha em outro grupo). Titular de loja de outra Rede fica fora: o guardado e o que a leitura ao vivo traz agora; só é
 * conferido nas contas com "Sim" naquela pergunta (uma consulta por titular). A conta ao vivo sem linha é anotada sem resposta e não volta nesta lista.
 */
export async function contasGuardadasDoSync(grupo: GrupoComConta, vivas: readonly ContaDaUrl[], pergunta: 'pix' | 'despesa'): Promise<ContaGuardadaDoSync[]> {
  if (vivas.length === 0) return []
  const guardadas = await db.select().from(openFinanceContas).where(and(
    eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId), inArray(openFinanceContas.contaMcpai, vivas.map(v => v.id)),
  ))
  const conhecidas = new Set(guardadas.map(g => g.contaMcpai))
  await anotarContasNovas(grupo, vivas.filter(v => !conhecidas.has(v.id)))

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

/**
 * Erro de banco dentro da leitura do mcp.ai: `listarTransacoesBrutas` devolve a mensagem do erro como `erro`, que a rota manda à tela, e a do Drizzle traz o SQL
 * e os parâmetros (conta, titular, pagador). Daqui sai só a frase; o log leva o nome do erro, sob a etiqueta do sync que chamou.
 */
export async function semDetalheDoBanco<T>(etiqueta: string, frase: string, fazer: () => Promise<T>): Promise<T> {
  try {
    return await fazer()
  } catch (e) {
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

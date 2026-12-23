// Sementes dos testes de banco dos syncs do Open Finance por conta (#634): o do PIX e o de Despesas partem da mesma Rede (Conta, grupo com URL própria, respostas por conta)
// e do mesmo mcp.ai falso. Não importa `@/lib/db`: o `db` vem do teste, que só o carrega depois de fixar a URL do banco descartável.
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cifrar } from '@/lib/cripto'
import type { db as Db } from '@/lib/db'
import { openFinanceContas, openFinanceConversoes } from '@/lib/db/schema'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { instalarMcpaiFalso } from '@/test/mcpai-falso'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

export const novoId = (rotulo: string) => `${rotulo}-${randomUUID()}`

export type Rede = Base & { cnpj: string; url: string | null }

/** Uma Rede nova (Conta e grupo de uma loja), com a URL própria cifrada no grupo (null = sem chave própria) e os ids do Editar grupo. */
export async function semearRede(db: typeof Db, prefixo: string, rotulo: string, o: { url?: string | null; ids?: string[] } = {}): Promise<Rede> {
  const cnpj = cnpjDeTeste()
  const base = await semearContaBase(db, { prefixo, nome: `${rotulo} ${randomUUID().slice(0, 8)}`, cnpj })
  const url = o.url === undefined ? `https://mcp.invalido.test/mcp/segredo-ficticio-${randomUUID()}` : o.url
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${url ? cifrar(url) : null}, mcpai_contas_pix_ids = ${sql.param(o.ids ?? [])}::text[] where id = ${base.grupoId}`)
  return { ...base, cnpj, url }
}

/** A Rede de `semearRede` com um Admin Geral vinculado à Conta. */
export async function semearRedeComAdmin(db: typeof Db, prefixo: string, rotulo: string, o: { url?: string | null; ids?: string[] } = {}): Promise<Rede & { usuario: string }> {
  const rede = await semearRede(db, prefixo, rotulo, o)
  return { ...rede, usuario: await semearUsuario(db, rede, { papel: 'admin_geral', comConta: true }) }
}

export const converterGrupoNaBase = (db: typeof Db, g: Pick<Rede, 'grupoId'>) => db.insert(openFinanceConversoes).values({ grupoId: g.grupoId, conferencia: {} })

/**
 * Põe o grupo no fluxo por conta (`grupoNoFluxoPorConta`): chave ligada, conversão feita e URL própria gravada. `tira` deixa um dos três de fora, para provar o
 * "como hoje" de cada um. A chave vale para todos os grupos: quem a liga segura `comChaveDoOpenFinance`.
 */
export async function colocarNoFluxo(db: typeof Db, g: Pick<Rede, 'grupoId'>, tira: 'chave' | 'conversao' | 'url' | null = null) {
  if (tira !== 'chave') await ligarLiberacao(db, CHAVE_OPEN_FINANCE_POR_CONTA, 'todos')
  if (tira !== 'conversao') await converterGrupoNaBase(db, g)
  if (tira !== 'url') await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(`https://mcp.invalido.test/mcp/segredo-ficticio-${randomUUID()}`)} where id = ${g.grupoId}`)
}

/** Roda `corpo` com a chave do fluxo por conta desligada e a trava de teste na mão; solta a trava antes de o arquivo fechar o pool. */
export async function comChaveDoOpenFinance(db: typeof Db, corpo: () => Promise<void>) {
  const soltar = await travarChaveDeTeste()
  try {
    await desligarLiberacao(db, CHAVE_OPEN_FINANCE_POR_CONTA)
    await corpo()
  } finally {
    await desligarLiberacao(db, CHAVE_OPEN_FINANCE_POR_CONTA)
    await soltar()
  }
}

export type SementeDaConta = Partial<typeof openFinanceContas.$inferInsert>
const VISTA = new Date('2026-12-01T12:00:00Z')
/** Linha de open_finance_contas; sem `o`, a conta corrente respondida com "Não". */
export async function semearLinha(db: typeof Db, g: Pick<Rede, 'grupoId' | 'contaId'>, contaMcpai: string, o: SementeDaConta = {}) {
  await db.insert(openFinanceContas).values({
    contaId: g.contaId, grupoId: g.grupoId, contaMcpai, banco: 'Banco A', tipo: 'corrente', final: '1234', vistaEm: VISTA,
    respondidoEm: new Date('2026-12-02T12:00:00Z'), ...o,
  })
}

/**
 * Apaga as Redes semeadas: o que os syncs gravam aponta para o grupo sem cascata (`tabelasDoGrupo`, as do teste), e o resto sai com as Contas.
 * Sem Conta semeada não há o que apagar.
 */
export async function apagarRedesDoTeste(db: typeof Db, { contaIds, prefixo, tabelasDoGrupo }: { contaIds: string[]; prefixo: string; tabelasDoGrupo: string[] }) {
  if (contaIds.length === 0) return
  const grupos = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
  for (const tabela of tabelasDoGrupo) await db.execute(sql`delete from ${sql.identifier(tabela)} where grupo_id in ${grupos}`)
  await apagarContasSemeadas(db, { contaIds, prefixo })
}

export const conta = (id: string, o: { titular?: string; bank?: string; subtype?: string } = {}) =>
  ({ id, item_id: `cx-${id}`, subtype: o.subtype ?? 'CHECKING_ACCOUNT', bank: o.bank ?? 'Banco A', number: '987654321-0', taxNumber: o.titular })

/**
 * Instala o mcp.ai falso com as contas e os extratos. `puladas`: contas cujo extrato volta vazio e suspeito na página 1. `falhas`: contas cuja leitura do
 * extrato cai (a rede cai no meio, ou o tempo da função acaba). `aoLerExtrato` roda uma vez, antes do 1º extrato.
 */
export function instalarMcpaiDoSync(contas: ReturnType<typeof conta>[], extratos: Record<string, unknown[]>, o: { puladas?: string[]; falhas?: string[]; aoLerExtrato?: () => Promise<unknown> } = {}) {
  const falso = instalarMcpaiFalso({ contas: { BANK: contas }, extratos, extratoPulado: o.puladas, extratoCai: o.falhas })
  const doFalso = globalThis.fetch
  let gancho = o.aoLerExtrato
  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    const corpo = JSON.parse(String(req?.body ?? '{}')) as { params?: { name?: string } }
    if (corpo.params?.name === 'openfinance_list_transactions' && gancho) {
      const g = gancho
      gancho = undefined
      await g()
    }
    return doFalso(alvo, req)
  }) as typeof fetch
  return falso
}

type Falso = ReturnType<typeof instalarMcpaiFalso> | undefined
/** Os pedidos de extrato que o sync fez ao mcp.ai (com o `from` de cada um). */
export const pedidosDeExtrato = (falso: Falso) => (falso?.chamadas ?? []).filter(c => c.ferramenta === 'openfinance_list_transactions')
/** Contas cujo extrato o sync pediu, em ordem alfabética. */
export const contasLidas = (falso: Falso) => pedidosDeExtrato(falso).flatMap(c => c.contaIds ?? []).sort()
/** As contas na ordem em que o sync pediu o extrato delas. */
export const ordemDeLeitura = (falso: Falso) => pedidosDeExtrato(falso).flatMap(c => c.contaIds ?? [])
/** As URLs do mcp.ai que o sync abriu. */
export const urlsAbertas = (falso: Falso) => [...new Set((falso?.chamadas ?? []).map(c => c.url))]

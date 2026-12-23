/**
 * Catálogo de peças por Conta (#195): as lojas da Conta compartilham o catálogo, as
 * outras Contas não leem nem alteram. O admin_geral vê e altera todas (decisão do Luis).
 * Venda e OS valem na Conta da LOJA do registro, não na de quem está logado.
 * Catálogo por loja (#641, atrás da liberação): o dono do item é a loja com linha de saldo nele.
 */
import { and, asc, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { contaDaLojaNaColuna } from '@/lib/conta'
import { pecasCatalogo, pecasEstoqueLoja } from '@/lib/db/schema'
import { liberadaParaLoja, lojasOndeChaveVale } from '@/lib/liberacao-gradual'
import { CHAVE_CATALOGO_PECAS_POR_LOJA } from '@/lib/liberacao-gradual-lista'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>

// Peça com o saldo de UMA loja no lugar do número único antigo (#195). Linha de saldo só
// existe com peça e loja da mesma Conta (estoque-pecas-loja.ts); a loja vem conferida
// por quem chama.
function comSaldoDaLoja(exec: Executor, lojaId: string | null) {
  return exec.select({
    id: pecasCatalogo.id,
    nome: pecasCatalogo.nome,
    valor: pecasCatalogo.valor,
    ativo: pecasCatalogo.ativo,
    ncm: pecasCatalogo.ncm,
    cest: pecasCatalogo.cest,
    quantidadeEstoque: sql<number>`coalesce(${pecasEstoqueLoja.quantidade}, 0)`,
  }).from(pecasCatalogo)
    .leftJoin(pecasEstoqueLoja, and(
      eq(pecasEstoqueLoja.pecaId, pecasCatalogo.id),
      lojaId ? eq(pecasEstoqueLoja.lojaId, lojaId) : sql`false`,
    ))
}

// Peça com linha de saldo em alguma destas lojas (#641). A subconsulta correlaciona com a peça de fora pelo nome
// qualificado, porque a query de fora não tem join que o Drizzle qualifique sozinho.
function comSaldoEm(lojaIds: readonly string[]): SQL {
  return sql`exists (select 1 from ${pecasEstoqueLoja} where ${pecasEstoqueLoja.pecaId} = ${sql.raw('"pecas_catalogo"."id"')} and ${inArray(pecasEstoqueLoja.lojaId, [...lojaIds])})`
}

/** `contaId` é a Conta do grupo ativo da sessão. */
export type QuemVePecas = { papel: string; contaId: string }

function daConta(quem: QuemVePecas): SQL | undefined {
  return quem.papel === 'admin_geral' ? undefined : eq(pecasCatalogo.contaId, quem.contaId)
}

export function daContaDaLoja(lojaId: string): SQL {
  return contaDaLojaNaColuna(pecasCatalogo.contaId, lojaId)
}

/** Peças que a loja usa (venda, orçamento, OS, entrada): as da Conta da loja e, com o catálogo por loja ligado, só as com saldo nela. */
export async function daLoja(lojaId: string): Promise<SQL> {
  if (!(await liberadaParaLoja(CHAVE_CATALOGO_PECAS_POR_LOJA, lojaId))) return daContaDaLoja(lojaId)
  return sql`(${daContaDaLoja(lojaId)}) and (${comSaldoEm([lojaId])})`
}

/**
 * `lojaId` é a loja cujo saldo aparece; sem loja, o saldo sai zero. Sem loja, `escopo` (as lojas do grupo ativo) limita a
 * lista às peças com saldo nelas, quando o catálogo por loja vale (#641); senão, a Conta inteira, como antes.
 */
export async function listarPecas(
  exec: Executor,
  quem: QuemVePecas,
  opcoes?: { apenasAtivos?: boolean; lojaId?: string | null; escopo?: readonly string[] },
) {
  const lojaId = opcoes?.lojaId ?? null
  const soDaLoja = lojaId && (await liberadaParaLoja(CHAVE_CATALOGO_PECAS_POR_LOJA, lojaId)) ? comSaldoEm([lojaId]) : undefined
  const escopoDoGrupo = !lojaId && opcoes?.escopo ? await escopoDoCatalogo(opcoes.escopo) : null
  return comSaldoDaLoja(exec, lojaId)
    .where(and(
      daConta(quem),
      soDaLoja,
      escopoDoGrupo ? comSaldoEm(escopoDoGrupo) : undefined,
      opcoes?.apenasAtivos ? eq(pecasCatalogo.ativo, true) : undefined,
    ))
    .orderBy(asc(pecasCatalogo.nome))
}

export async function listarPecasDaLoja(exec: Executor, lojaId: string) {
  return comSaldoDaLoja(exec, lojaId)
    .where(and(await daLoja(lojaId), eq(pecasCatalogo.ativo, true)))
    .orderBy(asc(pecasCatalogo.nome))
}

export async function pecaUsavelNaLoja(exec: Executor, lojaId: string, pecaId: string): Promise<boolean> {
  const [peca] = await exec.select({ id: pecasCatalogo.id }).from(pecasCatalogo)
    .where(and(eq(pecasCatalogo.id, pecaId), await daLoja(lojaId)))
    .limit(1)
  return !!peca
}

/**
 * Escopo de alteração e listagem (#641): com o catálogo por loja ligado em alguma das lojas dadas, vale para TODAS.
 * Se valesse só na ligada, a peça com saldo só na desligada ficaria sem quem a altere. `null` = nenhuma ligada, regra de hoje.
 */
export async function escopoDoCatalogo(lojaIds: readonly string[]): Promise<string[] | null> {
  const ligadas = await lojasOndeChaveVale(CHAVE_CATALOGO_PECAS_POR_LOJA, [...lojaIds])
  return ligadas.size > 0 ? [...lojaIds] : null
}

export async function inserirPeca(
  exec: Executor,
  contaId: string,
  input: { nome: string; valor: number },
) {
  const [nova] = await exec.insert(pecasCatalogo).values({
    nome: input.nome,
    valor: String(input.valor),
    contaId,
  }).returning({
    id: pecasCatalogo.id,
    nome: pecasCatalogo.nome,
    valor: pecasCatalogo.valor,
  })
  return nova
}

/**
 * NCM e CEST que a peça tem agora, com o mesmo escopo do `alterarPeca` (#992); `null` para peça de outra Conta, de outra loja
 * ou id inexistente. Trava a linha: o Editar confere o CEST contra o NCM que ela terá e outro Editar não pode mudá-lo no meio.
 */
export async function fiscalDaPeca(
  exec: Executor,
  quem: QuemVePecas,
  id: string,
  donos?: readonly string[] | null,
): Promise<{ ncm: string | null; cest: string | null } | null> {
  const [peca] = await exec.select({ ncm: pecasCatalogo.ncm, cest: pecasCatalogo.cest }).from(pecasCatalogo)
    .where(and(eq(pecasCatalogo.id, id), daConta(quem), donos ? comSaldoEm(donos) : undefined))
    .for('update')
  return peca ?? null
}

/**
 * Altera a peça só se ela é da Conta de quem pede e, com `donos` (catálogo por loja ligado, #641), só se tem saldo
 * em uma dessas lojas. `false` para peça de outra Conta, de outra loja ou id inexistente: quem chama responde a mesma frase.
 */
export async function alterarPeca(
  exec: Executor,
  quem: QuemVePecas,
  id: string,
  campos: { nome?: string; valor?: string; ativo?: boolean; ncm?: string | null; cest?: string | null },
  donos?: readonly string[] | null,
): Promise<boolean> {
  const alteradas = await exec.update(pecasCatalogo)
    .set({ ...campos, atualizadoEm: new Date() })
    .where(and(eq(pecasCatalogo.id, id), daConta(quem), donos ? comSaldoEm(donos) : undefined))
    .returning({ id: pecasCatalogo.id })
  return alteradas.length > 0
}

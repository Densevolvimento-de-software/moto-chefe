/**
 * Catálogo de peças por Conta (#195): as lojas da Conta compartilham o catálogo, as
 * outras Contas não leem nem alteram. O admin_geral vê e altera todas (decisão do Luis).
 * Venda e OS valem na Conta da LOJA do registro, não na de quem está logado.
 */
import { and, asc, eq, type SQL, sql } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { contaDaLojaNaColuna } from '@/lib/conta'
import { pecasCatalogo, pecasEstoqueLoja } from '@/lib/db/schema'
import { nomeComparavel } from '@/lib/pecas-nome'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>

export const MENSAGEM_NOME_REPETIDO = 'Já existe peça com esse nome no catálogo. Escolha a existente, ou reative-a se estiver inativa.'

// Peça com o saldo de UMA loja no lugar do número único antigo (#195). Linha de saldo só
// existe com peça e loja da mesma Conta (estoque-pecas-loja.ts); a loja vem conferida
// por quem chama.
function comSaldoDaLoja(exec: Executor, lojaId: string | null) {
  return exec.select({
    id: pecasCatalogo.id,
    nome: pecasCatalogo.nome,
    valor: pecasCatalogo.valor,
    ativo: pecasCatalogo.ativo,
    quantidadeEstoque: sql<number>`coalesce(${pecasEstoqueLoja.quantidade}, 0)`,
  }).from(pecasCatalogo)
    .leftJoin(pecasEstoqueLoja, and(
      eq(pecasEstoqueLoja.pecaId, pecasCatalogo.id),
      lojaId ? eq(pecasEstoqueLoja.lojaId, lojaId) : sql`false`,
    ))
}

/** `contaId` é a Conta do grupo ativo da sessão. */
export type QuemVePecas = { papel: string; contaId: string }

function daConta(quem: QuemVePecas): SQL | undefined {
  return quem.papel === 'admin_geral' ? undefined : eq(pecasCatalogo.contaId, quem.contaId)
}

export function daContaDaLoja(lojaId: string): SQL {
  return contaDaLojaNaColuna(pecasCatalogo.contaId, lojaId)
}

/** `lojaId` é a loja cujo saldo aparece; sem loja, o saldo sai zero. */
export async function listarPecas(
  exec: Executor,
  quem: QuemVePecas,
  opcoes?: { apenasAtivos?: boolean; lojaId?: string | null },
) {
  return comSaldoDaLoja(exec, opcoes?.lojaId ?? null)
    .where(and(daConta(quem), opcoes?.apenasAtivos ? eq(pecasCatalogo.ativo, true) : undefined))
    .orderBy(asc(pecasCatalogo.nome))
}

/** Peça de `conta` com o mesmo nome, ativa ou não. Quem cria confere antes, para não repetir o nome. */
export async function pecaComNome(exec: Executor, conta: SQL, nome: string) {
  const alvo = nomeComparavel(nome)
  const pecas = await exec.select({ id: pecasCatalogo.id, nome: pecasCatalogo.nome, ativo: pecasCatalogo.ativo })
    .from(pecasCatalogo).where(conta)
  return pecas.find(p => nomeComparavel(p.nome) === alvo)
}

export async function listarPecasDaLoja(exec: Executor, lojaId: string) {
  return comSaldoDaLoja(exec, lojaId)
    .where(and(daContaDaLoja(lojaId), eq(pecasCatalogo.ativo, true)))
    .orderBy(asc(pecasCatalogo.nome))
}

export async function pecaUsavelNaLoja(exec: Executor, lojaId: string, pecaId: string): Promise<boolean> {
  const [peca] = await exec.select({ id: pecasCatalogo.id }).from(pecasCatalogo)
    .where(and(eq(pecasCatalogo.id, pecaId), daContaDaLoja(lojaId)))
    .limit(1)
  return !!peca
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
 * Altera a peça só se ela é da Conta de quem pede. `false` tanto para peça de outra
 * Conta quanto para id inexistente: quem chama responde a mesma frase nos dois casos.
 */
export async function alterarPeca(
  exec: Executor,
  quem: QuemVePecas,
  id: string,
  campos: { nome?: string; valor?: string; ativo?: boolean },
): Promise<boolean> {
  const alteradas = await exec.update(pecasCatalogo)
    .set({ ...campos, atualizadoEm: new Date() })
    .where(and(eq(pecasCatalogo.id, id), daConta(quem)))
    .returning({ id: pecasCatalogo.id })
  return alteradas.length > 0
}

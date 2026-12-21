// Taxas da loja (#882): cartão, débito, link, financiamento, frete, imposto e padrão do Simulador moram em `configuracao_taxas_loja`,
// uma linha por loja. Só o custo do PIX segue no grupo (`configuracao_taxas`, #634). Este arquivo é o ponto único de leitura da linha
// e de escolha da loja das telas; quem grava confere a loja com `exigirLojaEditavel`.
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { configuracaoTaxasLoja, lojas } from '@/lib/db/schema'
import { lojasDaConta } from '@/lib/conta'
import { TIPO_CD } from '@/lib/loja-cd'
import { escopoDeLojas } from '@/lib/lojas-do-escopo'
import type { TaxasVenda } from '@/lib/preco-minimo'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ehUuid } from '@/lib/uuid'

type Leitor = Pick<typeof db, 'select'>

export type TaxasDaLoja = typeof configuracaoTaxasLoja.$inferSelect

/** Taxas de quem ainda não cadastrou nenhuma: toda parcela fica "sem taxa", nunca com a de outra loja. */
export const SEM_TAXAS: TaxasVenda = { taxasCartao: {}, taxasDebito: {}, taxasLink: {}, taxasFinanciamento: {} }

/** Linha de taxas da loja; loja sem linha devolve `undefined`. */
export async function taxasDaLoja(lojaId: string, exec: Leitor = db): Promise<TaxasDaLoja | undefined> {
  const [linha] = await exec.select().from(configuracaoTaxasLoja).where(eq(configuracaoTaxasLoja.lojaId, lojaId)).limit(1)
  return linha
}

/** O que a conta de venda usa da linha. Loja sem linha: `null`, e a venda não confere o mínimo (como antes, com o grupo sem linha). */
export function taxasDeVenda(linha: TaxasVenda | undefined): TaxasVenda | null {
  if (!linha) return null
  return { taxasCartao: linha.taxasCartao, taxasDebito: linha.taxasDebito, taxasLink: linha.taxasLink, taxasFinanciamento: linha.taxasFinanciamento }
}

export type LojaDoSeletor = { id: string; nome: string; temCep: boolean }

/**
 * Loja que a Precificação e o Simulador mostram, e as lojas do seletor (ativas e sem o CD, que não vende). Quem vê o grupo inteiro
 * escolhe pelo `?loja=`; pedido de outra Conta, CD, loja desativada ou lixo cai na primeira por nome. Os demais papéis ficam com
 * a loja do cadastro, seja qual for o pedido (`escopoDeLojas`), se ela estiver no seletor; desativada ou CD, ficam sem loja.
 */
export async function lojaDaTelaDeTaxas(
  usuario: { papel: string; lojaId: string | null },
  grupoId: string,
  pedida?: string,
): Promise<{ lojas: LojaDoSeletor[]; lojaId: string | null }> {
  const doGrupo = await db
    .select({ id: lojas.id, nome: lojas.nome, temCep: sql<boolean>`${lojas.latitude} is not null` })
    .from(lojas)
    .where(and(eq(lojas.grupoId, grupoId), eq(lojas.ativa, true), ne(lojas.tipo, TIPO_CD)))
    .orderBy(asc(lojas.nome))
  const idsDoSeletor = doGrupo.map(l => l.id)
  // A loja do cadastro de quem não é admin pode estar fora do seletor (desativada ou CD): `escopoDeLojas` a devolveria mesmo assim.
  const [lojaId = null] = escopoDeLojas(usuario, idsDoSeletor, pedida).filter(id => idsDoSeletor.includes(id))
  return { lojas: doGrupo, lojaId }
}

export type GrupoDaConta = { id: string; contaId: string }

// A loja onde a Precificação grava: ativa, do grupo ativo, da Conta dele e não CD. Uma condição só para as duas conferências abaixo.
const lojaEditavel = (grupo: GrupoDaConta) =>
  and(eq(lojas.grupoId, grupo.id), eq(lojas.ativa, true), ne(lojas.tipo, TIPO_CD), inArray(lojas.id, lojasDaConta(grupo.contaId)))

/**
 * Loja onde a Precificação grava: ativa, do grupo ativo, da Conta dele e não CD. Qualquer outra (de outra Conta, de outro grupo,
 * CD, desativada, id inexistente ou que nem é UUID) recebe a mesma frase, para o pedido forjado não descobrir o que existe.
 */
export async function exigirLojaEditavel(exec: Leitor, grupo: GrupoDaConta, lojaId: unknown): Promise<string> {
  const [loja] = typeof lojaId === 'string' && ehUuid(lojaId)
    ? await exec.select({ id: lojas.id }).from(lojas).where(and(eq(lojas.id, lojaId), lojaEditavel(grupo))).limit(1)
    : []
  if (!loja) throw new RecusaUsuario('Loja não encontrada')
  return loja.id
}

/** Cota de um pedido de várias lojas: mais que isso só vem de pedido forjado. */
const MAX_LOJAS_DO_PEDIDO = 50

/**
 * As lojas pedidas, todas conferidas como em `exigirLojaEditavel`, por nome. Uma que falhe (outra Conta, outro grupo, CD, desativada,
 * inexistente ou lixo) recusa o pedido inteiro com a mesma frase, e quem chama não grava em nenhuma. Repetida conta uma vez.
 */
export async function exigirLojasEditaveis(exec: Leitor, grupo: GrupoDaConta, ids: unknown): Promise<{ id: string; nome: string }[]> {
  if (!Array.isArray(ids) || ids.length > MAX_LOJAS_DO_PEDIDO || !ids.every(id => typeof id === 'string' && ehUuid(id))) throw new RecusaUsuario('Loja não encontrada')
  const unicas = [...new Set<string>(ids)]
  if (unicas.length === 0) return []
  const achadas = await exec.select({ id: lojas.id, nome: lojas.nome }).from(lojas).where(and(inArray(lojas.id, unicas), lojaEditavel(grupo))).orderBy(asc(lojas.nome))
  if (achadas.length !== unicas.length) throw new RecusaUsuario('Loja não encontrada')
  return achadas
}

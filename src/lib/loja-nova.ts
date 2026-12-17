// Loja que acabou de nascer já vem com as taxas e os preços de uma loja irmã (#882, ADR-0028). Roda na transação que cria a loja:
// se a cópia falhar, a loja não fica criada. As duas tabelas (`configuracao_taxas_loja`, `precificacao_loja`) são por loja, e
// sem a cópia a loja venderia sem preço mínimo até alguém salvar a Precificação dela.
// A 1ª loja do grupo não tem irmã: recebe o preço padrão das marcas da Conta, e as taxas só quando o sócio salvar.
import { and, asc, eq, ne, sql } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { configuracaoTaxasLoja, lojas, precificacaoLoja } from '@/lib/db/schema'
import { ehLojaCd, TIPO_CD } from '@/lib/loja-cd'
import { preencherLojasComPrecoPadrao } from '@/lib/tabela-preco-padrao'

type Escritor = Pick<typeof db, 'select' | 'insert' | 'transaction'>

/**
 * Copia as taxas e todos os preços (ativos e inativos) da loja de origem para `lojaId`. A origem é uma loja ativa do mesmo
 * grupo, nunca a própria, e a do mesmo CNPJ vem primeiro; sem ela, a primeira por nome (e, no empate, a de menor id). O CD não
 * recebe nada (ADR-0030). Grupo sem loja irmã: a loja recebe só o preço padrão (nenhum erro se não houver); a primeira loja de um
 * grupo nasce sem taxas, e o mínimo não é conferido até o sócio salvá-las na Precificação.
 */
export async function prepararLojaNova(tx: Escritor, lojaId: string): Promise<void> {
  const [loja] = await tx.select({ grupoId: lojas.grupoId, cnpjGrupoId: lojas.cnpjGrupoId, tipo: lojas.tipo }).from(lojas).where(eq(lojas.id, lojaId)).limit(1)
  if (!loja || ehLojaCd(loja.tipo)) return

  // `is not distinct from` põe o mesmo CNPJ na frente (true antes de false) sem tratar nulo à parte.
  const [origem] = await tx.select({ id: lojas.id }).from(lojas)
    .where(and(eq(lojas.grupoId, loja.grupoId), ne(lojas.tipo, TIPO_CD), eq(lojas.ativa, true), ne(lojas.id, lojaId)))
    .orderBy(sql`(${lojas.cnpjGrupoId} is not distinct from ${loja.cnpjGrupoId}) desc`, asc(lojas.nome), asc(lojas.id))
    .limit(1)
  if (!origem) {
    await preencherLojasComPrecoPadrao([lojaId], tx)
    return
  }

  // Tudo da linha, menos o que é dela: a chave e as datas ficam as de uma linha nova.
  const [taxas] = await tx.select().from(configuracaoTaxasLoja).where(eq(configuracaoTaxasLoja.lojaId, origem.id))
  if (taxas) {
    const { lojaId: _origem, atualizadoEm: _atualizadoEm, ...valores } = taxas
    await tx.insert(configuracaoTaxasLoja).values({ ...valores, lojaId })
  }
  const precos = await tx.select().from(precificacaoLoja).where(eq(precificacaoLoja.lojaId, origem.id))
  if (precos.length > 0) {
    await tx.insert(precificacaoLoja).values(precos.map(({ id: _id, lojaId: _origem, criadoEm: _criadoEm, ...valores }) => ({ ...valores, lojaId })))
  }
}

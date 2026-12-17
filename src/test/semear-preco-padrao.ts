import { sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { type Executor, idDoInsert } from '@/test/semear-conta'

/**
 * Preço padrão da plataforma que só esta Conta recebe: a marca e o modelo são novos e só a Conta passada tem a marca, então nenhuma
 * outra Conta de teste ganha a linha (a tabela do preço padrão é global). Devolve o nome que a Precificação grava (caixa alta) e a
 * função que apaga o que foi criado (a linha global, a marca da Conta e o modelo); teste que não roda em transação desfeita chama
 * `apagar` no fim.
 */
export async function semearPrecoPadrao(tx: Executor, contaId: string, preco: string) {
  const sufixo = randomUUID()
  const marca = `Padrao882 ${sufixo}`
  const modelo = `P882 ${sufixo}`
  await tx.execute(sql`insert into conta_marcas (conta_id, marca) values (${contaId}, ${marca})`)
  const modeloId = await idDoInsert(tx, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values (${marca}, ${modelo}, 'autopropelido', '1000', '', '') returning id`)
  await tx.execute(sql`insert into tabela_preco_padrao (modelo_id, preco, competencia) values (${modeloId}, ${preco}, '2026-12')`)
  const apagar = async () => {
    await tx.execute(sql`delete from tabela_preco_padrao where modelo_id = ${modeloId}`)
    await tx.execute(sql`delete from conta_marcas where conta_id = ${contaId} and marca = ${marca}`)
    await tx.execute(sql`delete from modelos where id = ${modeloId}`)
  }
  return { nome: modelo.toUpperCase(), apagar }
}

import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Executor } from './semear-conta'

/**
 * NF de saída autorizada com cartas de correção, para os testes de banco do PDF da carta (#396).
 * Todo dado é sintético; o `sufixo` mantém o id externo único entre as Contas semeadas.
 */
export async function semearNotaDeCartas(
  exec: Executor,
  grupoId: string,
  { sufixo, chave, cliente }: { sufixo: string; chave: string; cliente: unknown },
) {
  const linhas = async (q: ReturnType<typeof sql>) => ((await exec.execute(q)) as unknown as { rows: { id: string }[] }).rows
  const [nota] = await linhas(sql`insert into notas_fiscais_saida (venda_numero, grupo_id, id_externo, ambiente, status, numero, serie, chave, payload)
    values (31001, ${grupoId}, ${'nf-' + sufixo}, 'Homologacao', 'Autorizada', '123', '1', ${chave}, ${JSON.stringify({ cliente })}::jsonb)
    returning id`)
  const carta = async (situacao: 'autorizada' | 'pendente' | 'recusada', numero = 1) => (await linhas(sql`insert into notas_fiscais_saida_cartas
    (nota_id, grupo_id, id_externo, ambiente, numero, correcao, situacao, status, protocolo)
    values (${nota.id}, ${grupoId}, ${'cc-' + randomUUID()}, 'Homologacao', ${numero}, 'O modelo correto da moto é XYZ-2000.', ${situacao}, ${situacao === 'autorizada' ? 'Autorizada' : 'Processando'}, '135260000000001')
    returning id`))[0].id
  return { notaId: nota.id, carta }
}

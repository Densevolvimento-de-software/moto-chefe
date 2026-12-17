// Teste de banco (#634, achado U1 do PR 3b-1): a conferência do Salvar ("esta conta já tem Sim em outro grupo") roda com o grupo
// trancado, a cada Salvar, e a página do Admin Geral (3b-3) lê a mesma busca para travar a pergunta. Os índices da 0249 que a servem são parciais (`pix and not legado_pix`, `despesa and not legado_despesa`):
// só entram no plano se a busca repetir o predicado, e o unique (grupo_id, conta_mcpai) não ajuda com `grupo_id <>`. Com a
// varredura sequencial desligada, o plano da consulta REAL que o código monta tem de usar o índice da sua pergunta.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let buscaDoSim: typeof import('@/lib/open-finance-respostas')['buscaDoSim']
before(async () => {
  ({ db } = await import('@/lib/db'));
  ({ buscaDoSim } = await import('@/lib/open-finance-respostas'))
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

const ID = '00000000-0000-0000-0000-000000000000'

/** O plano da busca de cada pergunta, a que o Salvar e a página montam, com a varredura sequencial desligada, numa transação que não deixa nada. */
async function plano(pergunta: 'pix' | 'despesa', contas: string[]) {
  return db.transaction(async tx => {
    await tx.execute(sql`set local enable_seqscan = off`)
    const r = (await tx.execute(sql`explain ${buscaDoSim(tx, pergunta, ID, contas).getSQL()}`)) as unknown as { rows: Record<string, string>[] }
    return r.rows.map(l => Object.values(l)[0]).join('\n')
  })
}

// Uma conta (o Salvar) e várias (a página do grupo): o plano é o mesmo.
for (const contas of [['conta-qualquer'], ['conta-1', 'conta-2', 'conta-3']]) {
  test(`a busca do "Sim" em outro grupo usa o índice parcial do PIX no PIX e o de Despesas em Despesas (${contas.length} conta${contas.length > 1 ? 's' : ''})`, async () => {
    const pix = await plano('pix', contas)
    assert.match(pix, /open_finance_contas_conta_mcpai_pix_key/, pix)
    assert.doesNotMatch(pix, /open_finance_contas_conta_mcpai_despesa_key/, pix)
    const despesa = await plano('despesa', contas)
    assert.match(despesa, /open_finance_contas_conta_mcpai_despesa_key/, despesa)
    assert.doesNotMatch(despesa, /open_finance_contas_conta_mcpai_pix_key/, despesa)
  })
}

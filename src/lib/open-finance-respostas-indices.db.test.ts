// Teste de banco (#634, achado U1 do PR 3b-1): a conferência do Salvar ("esta conta já tem Sim em outro grupo") roda com o grupo
// trancado, a cada Salvar, e a página do Admin Geral (3b-3) lê a mesma busca para travar a pergunta. Os índices da 0249 que a servem são parciais (`pix and not legado_pix`, `despesa and not legado_despesa`):
// só entram no plano se a busca repetir o predicado, e o unique (grupo_id, conta_mcpai) não ajuda com `grupo_id <>`. O plano da consulta
// REAL que o código monta tem de usar o índice da sua pergunta, com e sem a varredura sequencial desligada.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql, TransactionRollbackError } from 'drizzle-orm'
import { cnpjDeTeste, semearContaVazia, semearGrupoSemLoja } from '@/test/semear-conta'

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

/**
 * O plano depende das estatísticas da tabela, e o teste não pode depender de como o banco chegou até aqui (vazio, recém-criado ou já usado
 * por outros testes, com o autovacuum no meio). Tabela vazia e analisada empata o custo, e o Postgres lê o unique (grupo_id, conta_mcpai)
 * por `conta_mcpai = ANY(...)`. Por isso cada plano nasce de um volume conhecido: ~1000 contas sem resposta (`pix` e `despesa` falsos, fora
 * dos dois índices parciais) num grupo próprio, e um `analyze` que lê esse volume. Tudo na transação que `plano()` desfaz de verdade (ver lá).
 */
async function semearVolume(tx: Pick<typeof db, 'execute'>) {
  const contaId = await semearContaVazia(tx, { prefixo: 'OFIDX', nome: 'volume do plano' })
  const grupoId = await semearGrupoSemLoja(tx, contaId, { prefixo: 'OFIDX', nome: 'volume do plano', cnpj: cnpjDeTeste() })
  await tx.execute(sql`insert into open_finance_contas (conta_id, grupo_id, conta_mcpai, banco, tipo, vista_em)
    select ${contaId}, ${grupoId}, 'volume-do-plano-' || n, 'Banco A', 'corrente', now() from generate_series(1, 1000) n`)
  await tx.execute(sql`analyze open_finance_contas`)
}

/**
 * O plano da busca de cada pergunta, a que o Salvar e a página montam. A transação termina em `tx.rollback()`: o Drizzle só desfaz se o callback
 * lançar (se ele devolvesse, a transação confirmaria e o volume semeado ficaria no banco), então o plano é guardado e o erro é capturado aqui fora.
 * `seqscan: false` é o plano com a varredura sequencial desligada.
 */
async function plano(pergunta: 'pix' | 'despesa', contas: string[], { seqscan }: { seqscan: boolean }) {
  let texto = ''
  try {
    await db.transaction(async tx => {
      await semearVolume(tx)
      if (!seqscan) await tx.execute(sql`set local enable_seqscan = off`)
      const r = (await tx.execute(sql`explain ${buscaDoSim(tx, pergunta, ID, contas).getSQL()}`)) as unknown as { rows: Record<string, string>[] }
      texto = r.rows.map(l => Object.values(l)[0]).join('\n')
      tx.rollback()
    })
  } catch (e) {
    if (!(e instanceof TransactionRollbackError)) throw e
  }
  return texto
}

// Uma conta (o Salvar) e várias (a página do grupo): o plano é o mesmo. Com a varredura sequencial ligada (o que roda em produção) e desligada.
for (const seqscan of [true, false]) {
  for (const contas of [['conta-qualquer'], ['conta-1', 'conta-2', 'conta-3']]) {
    test(`a busca do "Sim" em outro grupo usa o índice parcial do PIX no PIX e o de Despesas em Despesas (${contas.length} conta${contas.length > 1 ? 's' : ''}, varredura sequencial ${seqscan ? 'ligada' : 'desligada'})`, async () => {
      const pix = await plano('pix', contas, { seqscan })
      assert.match(pix, /open_finance_contas_conta_mcpai_pix_key/, pix)
      assert.doesNotMatch(pix, /open_finance_contas_conta_mcpai_despesa_key/, pix)
      const despesa = await plano('despesa', contas, { seqscan })
      assert.match(despesa, /open_finance_contas_conta_mcpai_despesa_key/, despesa)
      assert.doesNotMatch(despesa, /open_finance_contas_conta_mcpai_pix_key/, despesa)
    })
  }
}

// O Drizzle só desfaz a transação se o callback lançar: `plano()` lança de propósito (`tx.rollback()`). Roda depois dos planos (os testes do arquivo andam em ordem).
test('o volume semeado para o plano não fica no banco: nenhuma Rede, grupo ou linha com o prefixo dele', async () => {
  const [{ n }] = (await db.execute(sql`select (
    (select count(*) from contas where nome like 'OFIDX %') + (select count(*) from grupos where nome like 'OFIDX %')
    + (select count(*) from open_finance_contas where conta_mcpai like 'volume-do-plano-%')
  )::int as n`)).rows as { n: number }[]
  assert.equal(n, 0)
})

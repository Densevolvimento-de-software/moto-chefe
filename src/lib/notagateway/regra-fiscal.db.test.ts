// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: `npm run test:db:local`. Cada caso grava numa transação desfeita no fim.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearContaBase } from '@/test/semear-conta'
import type { RegraPayload } from '@/lib/notagateway/regra-fiscal'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let salvarRegraFiscal: typeof import('@/lib/notagateway/regra-fiscal')['salvarRegraFiscal']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ salvarRegraFiscal } = await import('@/lib/notagateway/regra-fiscal'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

function regraDe(grupoId: string, extra: Partial<RegraPayload> = {}): RegraPayload {
  return {
    grupoId, naturezaOperacao: 'Venda de mercadoria', cfopInterno: '5102', cstIcmsInterno: '00',
    cfopInterestadual: '6102', cstIcmsInterestadual: '00', aliquotaIcmsInterestadual: '12',
    cstPis: '01', aliquotaPis: '1.65', cstCofins: '01', aliquotaCofins: '7.6',
    cstIpi: '', cstIbsCbs: '', classTribIbsCbs: '', crt: 3, origemFixa: '', ibptFederal: '', ibptEstadual: '',
    ...extra,
  }
}

async function contarRegras(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select count(*)::int as n from regras_fiscais_saida where grupo_id = ${grupoId}`)) as unknown as { rows: { n: number }[] }
  return r.rows[0].n
}

test('aux_adm não grava a regra fiscal: recusa com a mesma frase de hoje e não cria linha', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Papel', cnpj: cnpjDeTeste() })
    await assert.rejects(
      salvarRegraFiscal({ papel: 'aux_adm', lojaId: base.lojaId, contaId: base.contaId }, regraDe(base.grupoId), tx),
      { message: 'Acesso restrito a Admin Geral e Sócio' },
    )
    assert.equal(await contarRegras(tx, base.grupoId), 0)
  })
})

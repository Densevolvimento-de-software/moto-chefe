import { test } from 'node:test'
import assert from 'node:assert/strict'
import { descreverAlvo, HOST_STAGING_POOLER, motivoRecusaForaDoStaging, motivoRecusaProducao, REF_PRODUCAO, REF_STAGING } from './alvo-banco'

// Host de fixture para a produção: não é o pooler do staging, que é o que a trava confere.
const POOLER_PROD = `postgresql://postgres.${REF_PRODUCAO}:s3nh%40x@producao.pooler.exemplo.test:6543/postgres`
const POOLER_STAGING = `postgresql://postgres.${REF_STAGING}:s3nh@${HOST_STAGING_POOLER}:5432/postgres`
const DIRETA_PROD = `postgresql://postgres:s3nh@db.${REF_PRODUCAO}.supabase.co:5432/postgres`

test('pooler da produção é reconhecido como produção', () => {
  assert.equal(descreverAlvo(POOLER_PROD).ehProducao, true)
})

test('conexão direta da produção é reconhecida como produção', () => {
  assert.equal(descreverAlvo(DIRETA_PROD).ehProducao, true)
})

test('staging não é produção', () => {
  const alvo = descreverAlvo(POOLER_STAGING)
  assert.equal(alvo.ehProducao, false)
  assert.equal(alvo.ref, REF_STAGING)
})

test('usuário e host de projetos diferentes: ref desconhecido, tratado como produção', () => {
  const misto = `postgresql://postgres.${REF_STAGING}:x@db.${REF_PRODUCAO}.supabase.co:5432/postgres`
  const alvo = descreverAlvo(misto)
  assert.equal(alvo.ref, null)
  assert.equal(alvo.ehProducao, true)
})

const LOCAL = 'postgresql://postgres:x@localhost:5432/postgres'

test('host desconhecido é tratado como produção', () => {
  assert.equal(descreverAlvo(LOCAL).ehProducao, true)
})

test('localhost no CI é o Postgres descartável, não produção', () => {
  const alvo = descreverAlvo(LOCAL, true)
  assert.equal(alvo.ehProducao, false)
  assert.equal(alvo.ehLocalDoCi, true)
  assert.equal(motivoRecusaProducao(alvo, false), null)
})

test('127.0.0.1 e ::1 no CI também são locais', () => {
  assert.equal(descreverAlvo('postgresql://postgres:x@127.0.0.1:5432/postgres', true).ehProducao, false)
  assert.equal(descreverAlvo('postgresql://postgres:x@[::1]:5432/postgres', true).ehProducao, false)
})

test('fora do CI, localhost continua exigindo --prod (pode ser túnel para a produção)', () => {
  assert.notEqual(motivoRecusaProducao(descreverAlvo(LOCAL, false), false), null)
})

test('sem pedir emCi, localhost exige --prod mesmo com CI=true no ambiente', () => {
  const antes = process.env.CI
  process.env.CI = 'true'
  try {
    assert.equal(descreverAlvo(LOCAL).ehProducao, true)
  } finally {
    if (antes === undefined) delete process.env.CI
    else process.env.CI = antes
  }
})

test('no CI, localhost com usuário da produção continua sendo produção', () => {
  const tunel = `postgresql://postgres.${REF_PRODUCAO}:x@localhost:6543/postgres`
  assert.equal(descreverAlvo(tunel, true).ehProducao, true)
})

test('no CI, host remoto desconhecido continua sendo tratado como produção', () => {
  assert.equal(descreverAlvo('postgresql://postgres:x@db.exemplo.com:5432/postgres', true).ehProducao, true)
})

test('produção no CI continua sendo produção', () => {
  assert.equal(descreverAlvo(POOLER_PROD, true).ehProducao, true)
})

test('a descrição do alvo não carrega a senha', () => {
  assert.doesNotMatch(JSON.stringify(descreverAlvo(POOLER_STAGING)), /s3nh/)
})

test('URL inválida falha sem ecoar o conteúdo', () => {
  assert.throws(() => descreverAlvo('s3nh-solta'), (e: Error) => !e.message.includes('s3nh'))
})

test('produção sem --prod é recusada; com --prod segue', () => {
  const alvo = descreverAlvo(DIRETA_PROD)
  assert.notEqual(motivoRecusaProducao(alvo, false), null)
  assert.equal(motivoRecusaProducao(alvo, true), null)
})

test('staging não pede --prod', () => {
  assert.equal(motivoRecusaProducao(descreverAlvo(POOLER_STAGING), false), null)
})

const SUPABASE_STAGING = `https://${REF_STAGING}.supabase.co`
const SUPABASE_PROD = `https://${REF_PRODUCAO}.supabase.co`

test('banco e Supabase do staging passam na trava de staging', () => {
  assert.equal(motivoRecusaForaDoStaging(POOLER_STAGING, SUPABASE_STAGING), null)
})

test('conexão direta do staging passa na trava de staging', () => {
  const direta = `postgresql://postgres:x@db.${REF_STAGING}.supabase.co:5432/postgres`
  assert.equal(motivoRecusaForaDoStaging(direta, SUPABASE_STAGING), null)
})

test('banco do staging com Supabase da produção é recusado', () => {
  assert.notEqual(motivoRecusaForaDoStaging(POOLER_STAGING, SUPABASE_PROD), null)
})

test('banco da produção com Supabase do staging é recusado', () => {
  assert.notEqual(motivoRecusaForaDoStaging(POOLER_PROD, SUPABASE_STAGING), null)
})

test('usuário do staging com host de outro pooler é recusado (host e ref são conferidos juntos)', () => {
  const outroHost = `postgresql://postgres.${REF_STAGING}:x@producao.pooler.exemplo.test:5432/postgres`
  assert.notEqual(motivoRecusaForaDoStaging(outroHost, SUPABASE_STAGING), null)
})

test('host do pooler do staging com usuário da produção é recusado', () => {
  const misto = `postgresql://postgres.${REF_PRODUCAO}:x@${HOST_STAGING_POOLER}:5432/postgres`
  assert.notEqual(motivoRecusaForaDoStaging(misto, SUPABASE_STAGING), null)
})

test('URL ausente ou inválida é recusada', () => {
  assert.notEqual(motivoRecusaForaDoStaging(undefined, SUPABASE_STAGING), null)
  assert.notEqual(motivoRecusaForaDoStaging(POOLER_STAGING, 'não-é-url'), null)
})

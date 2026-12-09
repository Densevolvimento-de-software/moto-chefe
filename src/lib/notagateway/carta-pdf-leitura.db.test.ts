// Teste de banco: a leitura da carta do PDF (#396) só enxerga a Conta de quem pede. A camada de Conta do
// `where` é testada aqui, sozinha: na rota ela convive com a conferência de grupo, que esconderia a falta dela.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cnpjDeTeste, semearContaBase } from '@/test/semear-conta'
import { semearNotaDeCartas } from '@/test/semear-carta-correcao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let cartaAutorizadaDaConta: typeof import('./carta-pdf-leitura')['cartaAutorizadaDaConta']
before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ cartaAutorizadaDaConta } = await import('./carta-pdf-leitura'))
})
after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

async function conta(nome: string) {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'CARTALEIT396', nome: `${nome} ${suf}`, cnpj: cnpjDeTeste() })
  const { carta } = await semearNotaDeCartas(db, base.grupoId, { sufixo: suf, chave: '35261011111111000191550010000001231123456780', cliente: {} })
  return { contaId: base.contaId, grupoId: base.grupoId, carta }
}

test('a Conta da carta lê a linha, com o grupo e a NF dela', async () => {
  const a = await conta('A')
  const id = await a.carta('autorizada', 2)
  const linha = await cartaAutorizadaDaConta(id, a.contaId)
  assert.equal(linha?.carta.id, id)
  assert.equal(linha?.carta.grupoId, a.grupoId)
  assert.equal(linha?.numeroNf, '123')
})

test('outra Conta recebe undefined, igual a id que não existe', async () => {
  const a = await conta('A')
  const b = await conta('B')
  const id = await a.carta('autorizada')
  assert.equal(await cartaAutorizadaDaConta(id, b.contaId), undefined)
  assert.equal(await cartaAutorizadaDaConta(randomUUID(), b.contaId), undefined)
})

test('Conta nula (admin_geral) lê a carta de qualquer Conta', async () => {
  const a = await conta('A')
  const id = await a.carta('autorizada')
  assert.equal((await cartaAutorizadaDaConta(id, null))?.carta.id, id)
})

test('carta pendente ou recusada: undefined, mesmo para a própria Conta e para o admin_geral', async () => {
  const a = await conta('A')
  for (const situacao of ['pendente', 'recusada'] as const) {
    const id = await a.carta(situacao, 3)
    assert.equal(await cartaAutorizadaDaConta(id, a.contaId), undefined)
    assert.equal(await cartaAutorizadaDaConta(id, null), undefined)
  }
})

// Cores do filtro do Showroom: as motos da Conta nas lojas que a tela mostra (o escopo da tela, não a escolha do
// filtro), como a lista de motos ao lado. Cor que só existe em outra Conta, ou em loja fora do escopo da tela,
// não aparece. Dados gravados de verdade e apagados no after. O prefixo é deste teste (o test:db roda em paralelo).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'SRC546'

let db: typeof import('@/lib/db')['db']
let listarCoresDoShowroom: typeof import('@/lib/showroom-motos')['listarCoresDoShowroom']
let a: Awaited<ReturnType<typeof semearContaComMotos>>
let b: Awaited<ReturnType<typeof semearContaComMotos>>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarCoresDoShowroom } = await import('@/lib/showroom-motos'))
  a = await semearContaComMotos(db, P, 'CA', '54600000000101', '54600000000202')
  b = await semearContaComMotos(db, P, 'CB', '54600000000303', '54600000000404')
  const verdeA = await a.novaMoto('A', a.base.lojaId)
  await db.execute(sql`update motos set cor = 'VERDE-A' where id = ${verdeA}`)
  const azulOutro = await a.novaMoto('O', a.outro.lojaId)
  await db.execute(sql`update motos set cor = 'AZUL-OUTRO' where id = ${azulOutro}`)
  const roxoB = await b.novaMoto('B', b.base.lojaId)
  await db.execute(sql`update motos set cor = 'ROXO-B' where id = ${roxoB}`)
})

after(async () => {
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await apagarContasSemeadas(db, { contaIds: [a.base.contaId, b.base.contaId], prefixo: P })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// A loja da B entra na lista da tela de propósito: só o filtro da Conta no SQL tira dela a cor da B.
test('cor que só existe na Conta B não aparece na lista de cores da Conta A, mesmo com a loja da B na lista da tela', async () => {
  const cores = await listarCoresDoShowroom(a.base.contaId, null, [a.base.lojaId, a.outro.lojaId, b.base.lojaId])
  assert.ok(cores.includes('VERDE-A'), 'a cor da própria Conta aparece')
  assert.ok(!cores.includes('ROXO-B'), 'a cor da Conta B não aparece')
})

test('a Conta B vê a cor da própria loja; a loja da Conta A não está na lista da tela', async () => {
  const cores = await listarCoresDoShowroom(b.base.contaId, null, [b.base.lojaId])
  assert.ok(cores.includes('ROXO-B'), 'a cor da própria Conta aparece')
  assert.ok(!cores.includes('VERDE-A'), 'a cor da loja da Conta A não aparece: a loja não está na lista da tela')
})

test('o escopo da tela passado à lista não traz a cor de loja do outro grupo, mesmo da mesma Conta', async () => {
  const cores = await listarCoresDoShowroom(a.base.contaId, null, [a.base.lojaId])
  assert.ok(cores.includes('VERDE-A'), 'a cor da loja visível aparece')
  assert.ok(!cores.includes('AZUL-OUTRO'), 'a cor de loja fora do escopo da tela não aparece')
})

// Persona de grupo liberado (admin_rede): o escopo é o grupo, não a Conta. A loja do outro grupo, mesmo passada na lista, fica de fora.
// Em produção o grupo liberado vem de outra Conta (usuarioDaRede); a fixture usa a própria Conta A, então aqui o teste
// prova o escopo por grupo, não o isolamento entre Contas.
test('persona de grupo liberado: só as cores das lojas desse grupo, mesmo com a loja do outro grupo na lista', async () => {
  const cores = await listarCoresDoShowroom(a.base.contaId, a.base.grupoId, [a.base.lojaId, a.outro.lojaId])
  assert.ok(cores.includes('VERDE-A'), 'a cor da loja do grupo liberado aparece')
  assert.ok(!cores.includes('AZUL-OUTRO'), 'a cor da loja do outro grupo da mesma Conta não aparece')
})

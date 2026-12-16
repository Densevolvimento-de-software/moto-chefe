// Teste de banco da lista de Notas Recebidas por CNPJ (#629): a nota traz o CNPJ do grupo que a recebeu, o filtro por CNPJ mostra só as
// dele, e nada atravessa a Conta. A lista roda de verdade no Postgres descartável; nenhuma fronteira é simulada.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, cnpjIdDoGrupo, semearContaBase, semearDoisCnpjs, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use Postgres descartável em loopback')
process.env.DATABASE_URL = url

const PREFIXO = 'NFR629'
let db: typeof import('@/lib/db')['db']
let listar: typeof import('./nfe-recebidas')['listarNotasRecebidas']
const contas: Base[] = []
const nome = () => randomUUID().slice(0, 8)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarNotasRecebidas: listar } = await import('./nfe-recebidas'))
})
after(async () => {
  try {
    await apagarContasSemeadas(db, { contaIds: contas.map(c => c.contaId), prefixo: PREFIXO })
  } finally {
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

// Chave de 44 dígitos única no teste; o número da nota (posições 26-34) é a sequência.
let sequencia = 0
const novaChave = () => `${'0'.repeat(25)}${String(++sequencia).padStart(9, '0')}${'0'.repeat(10)}`
async function nota(grupoId: string, cnpjGrupoId: string, emitente = 'FORNECEDOR TESTE') {
  const chave = novaChave()
  await db.execute(sql`insert into nfe_recebidas (grupo_id, cnpj_grupo_id, chave, nsu, emitente_cnpj, emitente_nome, valor, data_emissao, situacao)
    values (${grupoId}, ${cnpjGrupoId}, ${chave}, '1', '11111111000191', ${emitente}, 100, now(), 'completa')`)
  return chave
}
const chaves = (notas: { chave: string }[]) => notas.map(n => n.chave).sort()

async function doisCnpjs() {
  const s = await semearDoisCnpjs(db, { prefixo: PREFIXO, nome: nome() })
  contas.push(s)
  return s
}

test('L1: com os CNPJs do grupo pedidos, cada nota traz o CNPJ que a recebeu', async () => {
  const s = await doisCnpjs()
  const [doA, doB] = [await nota(s.grupoId, s.cnpjAId), await nota(s.grupoId, s.cnpjBId)]
  const lista = await listar(s.grupoId, { comCnpj: true })
  assert.deepEqual(lista.map(n => [n.chave, n.cnpjGrupoId]).sort(), [[doA, s.cnpjAId], [doB, s.cnpjBId]].sort())
})

test('L2: o filtro de um CNPJ mostra só as notas que ele recebeu, e as outras não somem do grupo', async () => {
  const s = await doisCnpjs()
  const [a1, a2, b1] = [await nota(s.grupoId, s.cnpjAId), await nota(s.grupoId, s.cnpjAId), await nota(s.grupoId, s.cnpjBId)]
  assert.deepEqual(chaves(await listar(s.grupoId, { cnpjGrupoId: s.cnpjBId })), [b1])
  assert.deepEqual(chaves(await listar(s.grupoId, { cnpjGrupoId: s.cnpjAId })), [a1, a2].sort())
  assert.deepEqual(chaves(await listar(s.grupoId, { comCnpj: true })), [a1, a2, b1].sort())
})

// O id do CNPJ pode vir do endereço da página. Com o id de CNPJ de outra Conta o resultado é o mesmo de um id que não existe, e nunca
// traz nota da outra Conta (a página ainda confere o id contra a lista do grupo antes de chegar aqui).
test('L3: id de CNPJ de outra Conta dá o mesmo resultado que id inexistente e nunca traz nota de outra Conta', async () => {
  const [a, b] = [await doisCnpjs(), await doisCnpjs()]
  const deA = [await nota(a.grupoId, a.cnpjAId), await nota(a.grupoId, a.cnpjBId)]
  await nota(b.grupoId, b.cnpjAId)
  for (const comCnpj of [false, true]) {
    const forjado = await listar(b.grupoId, { cnpjGrupoId: a.cnpjAId, comCnpj })
    assert.deepEqual(forjado, await listar(b.grupoId, { cnpjGrupoId: randomUUID(), comCnpj }))
    assert.deepEqual(chaves(forjado).filter(c => deA.includes(c)), [])
  }
})

// Grupo de 1 CNPJ: a lista de hoje, sem o campo novo (o staging do preview ainda não tem a coluna, e a tela não precisa dela).
test('L4: sem pedir o CNPJ, a nota sai como hoje, sem o campo do CNPJ', async () => {
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: nome(), cnpj: cnpjDeTeste() })
  contas.push(base)
  const chave = await nota(base.grupoId, await cnpjIdDoGrupo(db, base.grupoId))
  const { dataEmissao, ...lida } = (await listar(base.grupoId))[0]
  assert.ok(dataEmissao instanceof Date)
  assert.deepEqual(lida, {
    chave, numeroNota: String(sequencia), emitenteNome: 'FORNECEDOR TESTE', emitenteCnpj: '11111111000191', valor: '100.00',
    situacao: 'completa', jaLancada: false, temXml: false,
  })
})

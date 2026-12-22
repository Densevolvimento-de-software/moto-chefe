// Teste de banco: a credencial do mcp.ai lida da linha do grupo (#236). Chave cifrada, grupo e CNPJ rodam no
// Postgres descartável; a env global é a da fronteira, simulada.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearContaVazia, semearSegundoCnpj } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const GLOBAL = 'https://api.mcp.ai/global/token-global-ficticio'
const envOriginal = process.env.MCPAI_ENDPOINT_URL
process.env.MCPAI_ENDPOINT_URL = GLOBAL

let db: typeof import('@/lib/db')['db']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let credencialMcpPeloGrupoId: typeof import('./mcpai-credencial')['credencialMcpPeloGrupoId']
let credencialMcpDoGrupoPorId: typeof import('./mcpai-credencial')['credencialMcpDoGrupoPorId']
before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ credencialMcpPeloGrupoId, credencialMcpDoGrupoPorId } = await import('./mcpai-credencial'))
})
after(async () => {
  if (envOriginal === undefined) delete process.env.MCPAI_ENDPOINT_URL
  else process.env.MCPAI_ENDPOINT_URL = envOriginal
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// CNPJ novo a cada grupo: `cnpjs_grupo` tem índice único (migração 0232).
async function grupo(o: { chave: string | null; ids: string[] }) {
  const cnpj = cnpjDeTeste()
  const base = await semearContaBase(db, { prefixo: 'MCPCRED', nome: randomUUID(), cnpj })
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${o.chave ? cifrar(o.chave) : null},
    mcpai_contas_pix_ids = ${sql.param(o.ids)}::text[] where id = ${base.grupoId}`)
  return { grupoId: base.grupoId, contaId: base.contaId, cnpj }
}

test('grupo com chave própria devolve a chave dele e só os ids dele', async () => {
  const a = await grupo({ chave: 'https://api.mcp.ai/a/token-a-ficticio', ids: ['conta-de-a'] })
  const b = await grupo({ chave: 'https://api.mcp.ai/b/token-b-ficticio', ids: ['conta-de-b'] })
  assert.deepEqual(await credencialMcpPeloGrupoId(a.grupoId), { url: 'https://api.mcp.ai/a/token-a-ficticio', chavePropria: true, contasPixIds: ['conta-de-a'] })
  assert.deepEqual((await credencialMcpPeloGrupoId(b.grupoId)).contasPixIds, ['conta-de-b'])
})

test('grupo na chave global ignora ids que estejam gravados', async () => {
  const g = await grupo({ chave: null, ids: ['conta-gravada-por-fora'] })
  assert.deepEqual(await credencialMcpPeloGrupoId(g.grupoId), { url: GLOBAL, chavePropria: false, contasPixIds: [] })
})

// #634: PIX e Despesas separam as contas pelo CNPJ de `cnpjs_grupo`, que o banco deixa em uma linha só (0232). O `grupos.cnpj` pode
// repetir (sem índice único): a credencial não recusa mais o grupo por isso. O repetido é gravado de verdade num grupo de 2 CNPJs,
// onde o espelho do cadastro não regrava `cnpjs_grupo`, e tudo é apagado no fim.
test('grupo na chave global cujo grupos.cnpj repete o de outros grupos, ativo ou não: devolve a conexão global, sem recusar', async () => {
  const g = await grupo({ chave: null, ids: [] })
  const outros = [await grupo({ chave: null, ids: [] }), await grupo({ chave: null, ids: [] })]
  try {
    for (const o of outros) {
      await semearSegundoCnpj(db, o.grupoId)
      await db.execute(sql`update grupos set cnpj = ${g.cnpj} where id = ${o.grupoId}`)
    }
    await db.execute(sql`update grupos set ativo = false where id = ${outros[1].grupoId}`)
    assert.deepEqual(await credencialMcpPeloGrupoId(g.grupoId), { url: GLOBAL, chavePropria: false, contasPixIds: [] })
    assert.deepEqual(await credencialMcpPeloGrupoId(outros[0].grupoId), { url: GLOBAL, chavePropria: false, contasPixIds: [] })
  } finally {
    await apagarContasSemeadas(db, { contaIds: [g.contaId, ...outros.map(o => o.contaId)], prefixo: 'MCPCRED' })
  }
})

// #632: o grupo pode nascer sem CNPJ (0253). Sem chave própria, a busca varre todos os grupos pelo CNPJ e não pode quebrar por ele.
// O grupo sem CNPJ é gravado de verdade (a leitura usa o `db` global, que não enxerga transação aberta) e apagado no fim.
test('grupo na chave global: outro grupo sem CNPJ não derruba a busca', async () => {
  const g = await grupo({ chave: null, ids: [] })
  const contaId = await semearContaVazia(db, { prefixo: 'MCPCRED', nome: randomUUID() })
  try {
    await db.execute(sql`insert into grupos (nome, cnpj, conta_id) values (${`MCPCRED sem CNPJ ${randomUUID()}`}, null, ${contaId})`)
    assert.deepEqual(await credencialMcpPeloGrupoId(g.grupoId), { url: GLOBAL, chavePropria: false, contasPixIds: [] })
  } finally {
    await apagarContasSemeadas(db, { contaIds: [contaId], prefixo: 'MCPCRED' })
  }
})

test('grupo inativo e id inexistente lançam "Grupo ativo não encontrado"', async () => {
  const inativo = await grupo({ chave: 'https://api.mcp.ai/i/token-i-ficticio', ids: [] })
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  await assert.rejects(credencialMcpPeloGrupoId(inativo.grupoId), /Grupo ativo não encontrado/)
  await assert.rejects(credencialMcpPeloGrupoId(randomUUID()), /Grupo ativo não encontrado/)
})

// #253: o rótulo dos ids lê a chave pelo id do grupo.
test('por id do grupo, cada grupo devolve a própria chave, com outro grupo com chave cadastrada', async () => {
  const a = await grupo({ chave: 'https://api.mcp.ai/a/token-a-ficticio', ids: [] })
  const b = await grupo({ chave: 'https://api.mcp.ai/b/token-b-ficticio', ids: [] })
  assert.deepEqual(await credencialMcpDoGrupoPorId(a.grupoId), { url: 'https://api.mcp.ai/a/token-a-ficticio' })
  assert.deepEqual(await credencialMcpDoGrupoPorId(b.grupoId), { url: 'https://api.mcp.ai/b/token-b-ficticio' })
})

test('por id do grupo, sem chave própria devolve url nula (a env global não vale) e id inexistente devolve null', async () => {
  const g = await grupo({ chave: null, ids: [] })
  assert.deepEqual(await credencialMcpDoGrupoPorId(g.grupoId), { url: null })
  assert.equal(await credencialMcpDoGrupoPorId(randomUUID()), null)
})

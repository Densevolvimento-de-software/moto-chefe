// A Server Action de gravar o orçamento de peças (#424, parte B): login, Liberação gradual `orcamento_pecas` e papel, nesta
// ordem, e a loja sempre do grupo ativo. Fronteira mockada: o login e o cookie do grupo. A liberação é gravada só por
// semear-liberacao, com a trava da chave. Contagem filtrada pelo grupo que o teste criou.
import { after, before, beforeEach, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert, semearContaBase, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { sessaoDe, type Sessao } from '@/test/sessao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let sessao: Sessao
let semLogin = false
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => { if (semLogin) throw new Error('sem login'); return sessao } } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let gravarOrcamentoPecasAction: typeof import('./orcamento-actions')['gravarOrcamentoPecasAction']
let soltarTrava: () => Promise<void>

const CHAVE = 'orcamento_pecas'
const PREFIXO = 'ORCACAO424'
type Cenario = Base & { aux: string; vendedor: string; mecanico: string; socio: string; peca: string; outraLoja: string }
let A: Cenario
let B: Cenario

async function semear(nome: string, cnpj: string): Promise<Cenario> {
  const base = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj }))
  return db.transaction(async tx => ({
    ...base,
    aux: await semearUsuario(tx, base, { papel: 'aux_adm' }),
    vendedor: await semearUsuario(tx, base, { papel: 'vendedor' }),
    mecanico: await semearUsuario(tx, base, { papel: 'mecanico' }),
    socio: await semearUsuario(tx, base, { papel: 'admin_socio', semLoja: true, comGrupo: true }),
    peca: await idDoInsert(tx, sql`insert into pecas_catalogo (nome, valor, conta_id) values ('Retrovisor', 100, ${base.contaId}) returning id`),
    outraLoja: await semearLoja(tx, base.grupoId, `Loja 2 ${nome}`),
  }))
}
const como = (c: Cenario, papel: 'aux_adm' | 'vendedor' | 'mecanico' | 'admin_socio') => {
  const id = { aux_adm: c.aux, vendedor: c.vendedor, mecanico: c.mecanico, admin_socio: c.socio }[papel]
  sessao = sessaoDe(c, papel, id, papel === 'admin_socio' ? { lojaId: null, gruposAcesso: [c.grupoId] } : {})
}
const pedido = (c: Cenario, lojaId?: string) => ({ lojaId, cliente: 'Maria', itens: [{ pecaId: c.peca, quantidade: 1 }] })
const quantos = async (grupoId: string) =>
  Number(((await db.execute(sql`select count(*) as n from orcamentos_pecas where grupo_id = ${grupoId}`)) as unknown as { rows: { n: string }[] }).rows[0].n)
const DESLIGADA = 'Esta função não está disponível'

before(async () => {
  ;({ db } = await import('@/lib/db'))
  soltarTrava = await travarChaveDeTeste()
  ;({ gravarOrcamentoPecasAction } = await import('./orcamento-actions'))
  A = await semear('A', '00000000000701')
  B = await semear('B', '00000000000702')
})

beforeEach(() => desligarLiberacao(db, CHAVE))

after(async () => {
  await desligarLiberacao(db, CHAVE)
  const contaIds = [A.contaId, B.contaId]
  const grupos = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
  await db.execute(sql`delete from orcamentos_pecas_itens where grupo_id in ${grupos}`)
  await db.execute(sql`delete from orcamentos_pecas where grupo_id in ${grupos}`)
  await db.execute(sql`delete from orcamentos_pecas_numeracao where grupo_id in ${grupos}`)
  await db.execute(sql`delete from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[])`)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds, prefixo: PREFIXO }))
  mocks.forEach(m => m.restore())
  await soltarTrava()
})

describe('gravarOrcamentoPecasAction', () => {
  test('liberação desligada: recusa com a frase única, para qualquer papel, e nada é gravado', async () => {
    const antes = await quantos(A.grupoId)
    for (const papel of ['aux_adm', 'vendedor', 'admin_socio'] as const) {
      como(A, papel)
      assert.deepEqual(await gravarOrcamentoPecasAction(pedido(A, A.lojaId)), { ok: false, erro: DESLIGADA }, papel)
    }
    assert.equal(await quantos(A.grupoId), antes)
  })

  test('ligada só para o grupo A: grava na A (com número e folha); a Conta B, não ligada, recebe a frase única', async () => {
    await ligarLiberacao(db, CHAVE, 'escolhidos', [A.grupoId])
    como(A, 'aux_adm')
    const r = await gravarOrcamentoPecasAction(pedido(A))
    assert.ok(r.ok && r.dados.numero >= 1 && r.dados.folha.numero === r.dados.numero)
    como(A, 'vendedor')
    assert.equal((await gravarOrcamentoPecasAction(pedido(A))).ok, true)
    como(B, 'aux_adm')
    assert.deepEqual(await gravarOrcamentoPecasAction(pedido(B)), { ok: false, erro: DESLIGADA })
    assert.equal(await quantos(B.grupoId), 0)
  })

  test('com a chave ligada, o mecânico continua sem permissão', async () => {
    await ligarLiberacao(db, CHAVE, 'escolhidos', [A.grupoId])
    como(A, 'mecanico')
    const antes = await quantos(A.grupoId)
    assert.deepEqual(await gravarOrcamentoPecasAction(pedido(A)), { ok: false, erro: 'Sem permissão' })
    assert.equal(await quantos(A.grupoId), antes)
  })

  test('admin com a loja de OUTRO grupo, mesmo com a chave ligada nos dois: recusa e não grava em nenhum', async () => {
    await ligarLiberacao(db, CHAVE, 'escolhidos', [A.grupoId, B.grupoId])
    como(A, 'admin_socio')
    assert.deepEqual(await gravarOrcamentoPecasAction(pedido(A, B.lojaId)), { ok: false, erro: 'Sem permissão para esta loja' })
    assert.equal(await quantos(B.grupoId), 0)
    // Sem loja o servidor não adivinha; com loja do grupo, grava nela.
    assert.deepEqual(await gravarOrcamentoPecasAction(pedido(A)), { ok: false, erro: 'Escolha a loja' })
    const r = await gravarOrcamentoPecasAction(pedido(A, A.outraLoja))
    assert.equal(r.ok, true)
    const [o] = ((await db.execute(sql`select loja_id from orcamentos_pecas where id = ${r.ok ? r.dados.id : ''}`)) as unknown as { rows: { loja_id: string }[] }).rows
    assert.equal(o.loja_id, A.outraLoja)
  })

  test('peça de outra Conta pela ação: a mesma frase de peça inexistente, e a liberação da loja não a salva', async () => {
    await ligarLiberacao(db, CHAVE, 'escolhidos', [A.grupoId, B.grupoId])
    como(A, 'aux_adm')
    const antes = await quantos(A.grupoId)
    assert.deepEqual(await gravarOrcamentoPecasAction({ cliente: '', itens: [{ pecaId: B.peca, quantidade: 1 }] }), { ok: false, erro: 'Peça não encontrada' })
    assert.equal(await quantos(A.grupoId), antes)
  })

  test('pedido forjado pela ação: vendedor com valor e campos a mais grava o preço do catálogo e os dados do servidor', async () => {
    await ligarLiberacao(db, CHAVE, 'escolhidos', [A.grupoId, B.grupoId])
    como(A, 'vendedor')
    const forjado = { cliente: 'Maria', itens: [{ pecaId: A.peca, quantidade: 1, valorUnitario: 0.01, grupoId: B.grupoId }], grupoId: B.grupoId, lojaId: B.lojaId, numero: 999, criadoPor: B.aux, alteradoEm: '2000-01-01' }
    const r = await gravarOrcamentoPecasAction(forjado as never)
    assert.ok(r.ok)
    assert.equal(r.dados.folha.linhas[0].unitario, 100)
    const q = (await db.execute(sql`select o.grupo_id, o.loja_id, o.numero, o.criado_por, o.alterado_em, i.valor_unitario, i.grupo_id as item_grupo
      from orcamentos_pecas o join orcamentos_pecas_itens i on i.orcamento_id = o.id where o.id = ${r.dados.id}`)) as unknown as { rows: Record<string, unknown>[] }
    const [o] = q.rows
    assert.deepEqual([o.grupo_id, o.loja_id, o.criado_por, o.valor_unitario, o.item_grupo], [A.grupoId, A.lojaId, A.vendedor, '100.00', A.grupoId])
    assert.notEqual(o.numero, 999)
    assert.ok(new Date(o.alterado_em as string).getFullYear() >= 2026)
    assert.equal(await quantos(B.grupoId), 0)
  })

  test('sem login a ação não grava: o erro do login sobe, nada é gravado', async () => {
    await ligarLiberacao(db, CHAVE, 'escolhidos', [A.grupoId])
    const antes = await quantos(A.grupoId)
    semLogin = true
    try {
      await assert.rejects(gravarOrcamentoPecasAction(pedido(A, A.lojaId)), /sem login/)
    } finally { semLogin = false }
    assert.equal(await quantos(A.grupoId), antes)
  })
})

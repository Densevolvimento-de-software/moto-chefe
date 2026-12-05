// Editar peça pelo lápis (#575): só admin_geral, admin_socio e admin_rede. aux_adm, vendedor e mecânico chamam a
// Server Action direto e recebem 'Sem permissão', sem nada gravado. Peça de outra Conta e id inexistente recebem a
// mesma frase. admin_rede entra pela sessão real de usuarioDaRede. Fronteira mockada: login, cookie do grupo e
// revalidatePath. Leitura e contagem filtradas pelas peças que o próprio teste criou.
import { after, before, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { sessaoDe, type Sessao } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let sessao: Sessao
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => undefined } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let atualizarPecaAction: typeof import('./actions')['atualizarPecaAction']
let inativarPecaAction: typeof import('./actions')['inativarPecaAction']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

const PREFIXO = 'LAPIS575'
const ID_INEXISTENTE = '00000000-0000-4000-8000-000000000575'
type Papel = 'aux_adm' | 'vendedor' | 'mecanico' | 'admin_socio' | 'admin_geral'
type Cenario = Base & {
  aux: string; vendedor: string; mecanico: string; socio: string; geral: string; rede: string
  peca: string; pecaDescartavel: string
}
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
    geral: await semearUsuario(tx, base, { papel: 'admin_geral', semLoja: true, comGrupo: true }),
    rede: await semearUsuario(tx, base, { papel: 'admin_rede', semLoja: true }),
    peca: await idDoInsert(tx, sql`insert into pecas_catalogo (nome, valor, conta_id) values (${`Retrovisor ${nome}`}, 100, ${base.contaId}) returning id`),
    pecaDescartavel: await idDoInsert(tx, sql`insert into pecas_catalogo (nome, valor, conta_id) values (${`Descartável ${nome}`}, 50, ${base.contaId}) returning id`),
  }))
}

const idDoPapel = (c: Cenario, papel: Papel): string =>
  ({ aux_adm: c.aux, vendedor: c.vendedor, mecanico: c.mecanico, admin_socio: c.socio, admin_geral: c.geral })[papel]

function como(c: Cenario, papel: Papel) {
  const sessaoDaLoja = papel === 'admin_socio' || papel === 'admin_geral'
    ? { lojaId: null, gruposAcesso: [c.grupoId] }
    : {}
  sessao = sessaoDe(c, papel, idDoPapel(c, papel), sessaoDaLoja)
}

// admin_rede chega ao servidor como admin_socio (usuarioDaRede): na Conta do grupo liberado ativo, ou na própria Conta sem grupo.
function comoAdminRede(c: Cenario, liberado: Cenario | null) {
  const base = sessaoDe(c, 'admin_rede', c.rede)
  sessao = usuarioDaRede(base, liberado ? [{ grupoId: liberado.grupoId, contaId: liberado.contaId }] : [], liberado?.grupoId ?? null)
}

async function lerPeca(id: string) {
  const [linha] = await execRows(sql`select nome, valor from pecas_catalogo where id = ${id}`)
  return { nome: linha.nome as string, valor: Number(linha.valor) }
}

async function lerAtivo(id: string): Promise<boolean> {
  const [linha] = await execRows(sql`select ativo from pecas_catalogo where id = ${id}`)
  return linha.ativo as boolean
}

const entrada = (nome: string) => ({ nome, valor: 321, quantidadeEstoque: 0 })

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ atualizarPecaAction, inativarPecaAction } = await import('./actions'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  A = await semear('A', '00000000000751')
  B = await semear('B', '00000000000752')
})

after(async () => {
  const contaIds = [A.contaId, B.contaId]
  await db.execute(sql`delete from pecas_estoque_loja where peca_id in (select id from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[]))`)
  await db.execute(sql`delete from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[])`)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds, prefixo: PREFIXO }))
  mocks.forEach(m => m.restore())
})

describe('atualizarPecaAction: lápis do catálogo (#575)', () => {
  test('admin_geral e admin_socio gravam nome e valor da peça da própria Conta', async () => {
    for (const papel of ['admin_geral', 'admin_socio'] as const) {
      como(A, papel)
      const r = await atualizarPecaAction(A.peca, entrada(`Retrovisor ${papel}`))
      assert.equal(r.ok, true, papel)
      assert.deepEqual(await lerPeca(A.peca), { nome: `Retrovisor ${papel}`, valor: 321 }, papel)
    }
  })

  test('aux_adm chamando a ação direto recebe Sem permissão e a peça não muda', async () => {
    const antes = await lerPeca(A.peca)
    como(A, 'aux_adm')
    assert.deepEqual(await atualizarPecaAction(A.peca, entrada('Alterado pelo aux')), { ok: false, erro: 'Sem permissão' })
    assert.deepEqual(await lerPeca(A.peca), antes)
  })

  test('vendedor e mecânico recebem Sem permissão e a peça não muda', async () => {
    for (const papel of ['vendedor', 'mecanico'] as const) {
      const antes = await lerPeca(A.peca)
      como(A, papel)
      assert.deepEqual(await atualizarPecaAction(A.peca, entrada('Alterado')), { ok: false, erro: 'Sem permissão' }, papel)
      assert.deepEqual(await lerPeca(A.peca), antes, papel)
    }
  })

  test('admin_rede edita a peça da Conta do grupo liberado ativo', async () => {
    comoAdminRede(A, B)
    const r = await atualizarPecaAction(B.peca, entrada('Retrovisor pela rede'))
    assert.equal(r.ok, true)
    assert.deepEqual(await lerPeca(B.peca), { nome: 'Retrovisor pela rede', valor: 321 })
  })

  test('peça de outra Conta e id inexistente recebem a mesma frase e nada muda na outra Conta', async () => {
    const antesB = await lerPeca(B.peca)
    como(A, 'admin_socio')
    assert.deepEqual(await atualizarPecaAction(B.peca, entrada('Invadido')), { ok: false, erro: 'Peça não encontrada' })
    assert.deepEqual(await atualizarPecaAction(ID_INEXISTENTE, entrada('Fantasma')), { ok: false, erro: 'Peça não encontrada' })
    comoAdminRede(A, null)
    assert.deepEqual(await atualizarPecaAction(B.peca, entrada('Invadido')), { ok: false, erro: 'Peça não encontrada' })
    assert.deepEqual(await lerPeca(B.peca), antesB)
  })

  test('inativar peça segue com aux_adm (a mudança é só na edição pelo lápis)', async () => {
    como(A, 'aux_adm')
    assert.equal((await inativarPecaAction(A.pecaDescartavel)).ok, true)
    assert.equal(await lerAtivo(A.pecaDescartavel), false)
  })
})

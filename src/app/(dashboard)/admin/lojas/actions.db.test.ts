// Teste de banco: Postgres descartável. Cadastro comum de loja (#321): criar e editar não gravam a marcação
// "Loja MotoChefe", nem com o campo a mais no formulário. Recusas de criar, editar e desativar voltam como
// valor, não lançadas (#404). Fronteira mockada: sessão, next/cache e geocodificação.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { idDoInsert, semearContaBase, semearLoja, semearUsuario } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

// Quem está logado: o id do usuário no token (fronteira do Supabase). O papel vem do banco, como em produção.
let logadoComo: string | null = null
mock.module('@/lib/supabase/server', { namedExports: {
  createClient: async () => ({ auth: { getClaims: async () => ({
    data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null,
  }) } }),
} })
mock.module('next/cache', { namedExports: { revalidatePath: () => {}, revalidateTag: () => {} } })
// Sem rede: a geocodificação do CEP não entra no teste.
mock.module('@/lib/frete', { namedExports: {
  geoDaLoja: async () => ({ cep: null, latitude: null, longitude: null }),
} })

let actions: typeof import('./actions')
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('./actions')
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

// Rótulo único por execução: o e-mail de usuario é único no banco, e o test:db local pode reaproveitar o banco.
const u = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
const marcadaDaLoja = async (id: string) =>
  (await execRows(sql`select loja_motochefe from lojas where id = ${id}`))[0].loja_motochefe
const formulario = (campos: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(campos)) f.set(k, v)
  return f
}

test('editar loja não altera a marcação, nem com lojaMotochefe no formulário', async () => {
  logadoComo = await semearUsuario(db, await semearContaBase(db, { prefixo: 'MCL0', nome: 'Adm', cnpj: cnpj() }), { papel: 'admin_geral', rotulo: `admin-lojas-${u()}`, semLoja: true })
  const conta = await semearContaBase(db, { prefixo: 'MCL1', nome: 'A', cnpj: cnpj() })
  const outra = await semearLoja(db, conta.grupoId, `Loja MCL1 Outra ${randomUUID()}`)
  await db.execute(sql`update lojas set loja_motochefe = true where id = ${conta.lojaId}`)

  assert.equal((await actions.editarLojaAction(conta.lojaId, formulario({ nome: 'Loja MCL1 A', cidade: 'C', endereco: 'R', lojaMotochefe: 'false' }))).ok, true)
  assert.equal((await actions.editarLojaAction(outra, formulario({ nome: 'Loja MCL1 Outra', cidade: 'C', endereco: 'R', lojaMotochefe: 'true' }))).ok, true)

  assert.equal(await marcadaDaLoja(conta.lojaId), true, 'loja marcada não pode ser desmarcada pelo formulário')
  assert.equal(await marcadaDaLoja(outra), false, 'loja desmarcada não pode ser marcada pelo formulário')
})

test('criar loja nova nasce desmarcada, mesmo com lojaMotochefe no formulário', async () => {
  logadoComo = await semearUsuario(db, await semearContaBase(db, { prefixo: 'MCL0b', nome: 'Adm', cnpj: cnpj() }), { papel: 'admin_geral', rotulo: `admin-lojas2-${u()}`, semLoja: true })
  const conta = await semearContaBase(db, { prefixo: 'MCL2', nome: 'A', cnpj: cnpj() })
  const nome = `Loja MCL2 Nova ${randomUUID()}`
  const r = await actions.criarLojaAction(formulario({ grupoId: conta.grupoId, nome, cidade: 'C', endereco: 'R', lojaMotochefe: 'true' }))
  assert.deepEqual(r, { ok: true, dados: { geocodificado: true } })
  const [nova] = await execRows(sql`select loja_motochefe from lojas where nome = ${nome}`)
  assert.equal(nova.loja_motochefe, false)
})

// #626, critério 5: criar, editar e desativar loja são ações só do admin_geral. O pedido forjado da Conta B,
// com o grupo, a loja ou o CD da Conta A, recebe a recusa, e as lojas da A seguem iguais.
test('pedido forjado: aux_adm, admin_socio e admin_rede da Conta B não criam, não editam e não desativam loja nem CD da Conta A', async () => {
  const a = await semearContaBase(db, { prefixo: 'MCL3', nome: 'A', cnpj: cnpj() })
  const cdDeA = await idDoInsert(db, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo)
    values (${`CD MCL3 ${randomUUID()}`}, 'C', 'R', ${a.grupoId}, 'cd') returning id`)
  const b = await semearContaBase(db, { prefixo: 'MCL4', nome: 'B', cnpj: cnpj() })
  const lojasDeA = sql`select id, nome, cidade, endereco, ativa, tipo from lojas where grupo_id = ${a.grupoId} order by id`
  const antes = await execRows(lojasDeA)
  const forjado = formulario({ grupoId: a.grupoId, nome: `Loja MCL4 Forjada ${randomUUID()}`, cidade: 'X', endereco: 'X' })
  const recusa = { ok: false, erro: 'Acesso restrito ao Admin Geral' }
  for (const papel of ['aux_adm', 'admin_socio', 'admin_rede']) {
    logadoComo = await semearUsuario(db, b, { papel, rotulo: `forjado-${papel}-${u()}` })
    assert.deepEqual(await actions.criarLojaAction(forjado), recusa, papel)
    for (const id of [a.lojaId, cdDeA]) {
      assert.deepEqual(await actions.editarLojaAction(id, forjado), recusa, papel)
      assert.deepEqual(await actions.desativarLojaAction(id), recusa, papel)
    }
  }
  assert.equal(antes.length, 2)
  assert.deepEqual(await execRows(lojasDeA), antes)
})

const ativaDaLoja = async (id: string) => (await execRows(sql`select ativa from lojas where id = ${id}`))[0].ativa

const logarAdmin = async (prefixo: string) => {
  logadoComo = await semearUsuario(db, await semearContaBase(db, { prefixo, nome: 'Adm', cnpj: cnpj() }), { papel: 'admin_geral', rotulo: `admin-${prefixo}-${u()}`, semLoja: true })
}

test('desativar loja com moto ativa devolve a recusa com a frase e a loja continua ativa', async () => {
  await logarAdmin('MCL3a')
  const c = await semearContaComMotos(db, 'MCL3', `M${u()}`, cnpj(), cnpj())
  const loja = await semearLoja(db, c.base.grupoId, `Loja MCL3 ${randomUUID()}`)
  await c.novaMoto('X', loja)

  assert.deepEqual(await actions.desativarLojaAction(loja),
    { ok: false, erro: 'Loja possui 1 moto(s) ativa(s). Transfira-as antes de desativar.' })
  assert.equal(await ativaDaLoja(loja), true)
})

test('desativar loja com usuário lotado devolve a recusa com a frase e a loja continua ativa', async () => {
  await logarAdmin('MCL4a')
  const conta = await semearContaBase(db, { prefixo: 'MCL4', nome: 'A', cnpj: cnpj() })
  await semearUsuario(db, conta, { papel: 'vendedor', rotulo: `vend-${u()}` })

  assert.deepEqual(await actions.desativarLojaAction(conta.lojaId),
    { ok: false, erro: 'Loja possui 1 usuário(s) associado(s). Reatribua-os antes de desativar.' })
  assert.equal(await ativaDaLoja(conta.lojaId), true)
})

test('desativar loja sem moto nem usuário desativa', async () => {
  await logarAdmin('MCL5a')
  const conta = await semearContaBase(db, { prefixo: 'MCL5', nome: 'A', cnpj: cnpj() })

  assert.deepEqual(await actions.desativarLojaAction(conta.lojaId), { ok: true, dados: undefined })
  assert.equal(await ativaDaLoja(conta.lojaId), false)
})

test('quem não é admin_geral recebe a recusa como valor em criar, editar e desativar, e nada grava', async () => {
  const conta = await semearContaBase(db, { prefixo: 'MCL6', nome: 'A', cnpj: cnpj() })
  logadoComo = await semearUsuario(db, conta, { papel: 'admin_socio', rotulo: `socio-${u()}`, semLoja: true, comGrupo: true })
  const recusa = { ok: false, erro: 'Acesso restrito ao Admin Geral' }
  const nome = `Loja MCL6 Nova ${randomUUID()}`

  assert.deepEqual(await actions.criarLojaAction(formulario({ grupoId: conta.grupoId, nome, cidade: 'C', endereco: 'R' })), recusa)
  assert.deepEqual(await actions.editarLojaAction(conta.lojaId, formulario({ nome: 'Renomeada', cidade: 'C', endereco: 'R' })), recusa)
  assert.deepEqual(await actions.desativarLojaAction(conta.lojaId), recusa)

  assert.equal((await execRows(sql`select 1 from lojas where nome = ${nome}`)).length, 0)
  const [loja] = await execRows(sql`select nome, ativa from lojas where id = ${conta.lojaId}`)
  assert.notEqual(loja.nome, 'Renomeada')
  assert.equal(loja.ativa, true)
})

test('criar loja sem grupo devolve a recusa com a frase', async () => {
  await logarAdmin('MCL7a')
  assert.deepEqual(await actions.criarLojaAction(formulario({ nome: `Loja MCL7 ${randomUUID()}`, cidade: 'C', endereco: 'R' })),
    { ok: false, erro: 'Selecione o grupo' })
})

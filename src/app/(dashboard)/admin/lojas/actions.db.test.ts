// Teste de banco: Postgres descartável. Cadastro comum de loja (#321): criar e editar não gravam a marcação
// "Loja MotoChefe", nem com o campo a mais no formulário. Fronteira mockada: sessão, next/cache e geocodificação.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearLoja, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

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
let lerChave: typeof import('@/lib/fabrica-api/chave')['lerChave']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('./actions')
  ;({ lerChave } = await import('@/lib/fabrica-api/chave'))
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

  await actions.editarLojaAction(conta.lojaId, formulario({ nome: 'Loja MCL1 A', cidade: 'C', endereco: 'R', lojaMotochefe: 'false' }))
  await actions.editarLojaAction(outra, formulario({ nome: 'Loja MCL1 Outra', cidade: 'C', endereco: 'R', lojaMotochefe: 'true' }))

  assert.equal(await marcadaDaLoja(conta.lojaId), true, 'loja marcada não pode ser desmarcada pelo formulário')
  assert.equal(await marcadaDaLoja(outra), false, 'loja desmarcada não pode ser marcada pelo formulário')
})

test('criar loja nova nasce desmarcada, mesmo com lojaMotochefe no formulário', async () => {
  logadoComo = await semearUsuario(db, await semearContaBase(db, { prefixo: 'MCL0b', nome: 'Adm', cnpj: cnpj() }), { papel: 'admin_geral', rotulo: `admin-lojas2-${u()}`, semLoja: true })
  const conta = await semearContaBase(db, { prefixo: 'MCL2', nome: 'A', cnpj: cnpj() })
  const nome = `Loja MCL2 Nova ${randomUUID()}`
  const r = await actions.criarLojaAction(formulario({ grupoId: conta.grupoId, nome, cidade: 'C', endereco: 'R', lojaMotochefe: 'true' }))
  assert.equal(r.geocodificado, true)
  const [nova] = await execRows(sql`select loja_motochefe from lojas where nome = ${nome}`)
  assert.equal(nova.loja_motochefe, false)
})

// Chave da API da fábrica (PR 1 da leitura pela API). Valor sintético: nenhuma chave real entra no repo.
const CHAVE = 'mcb_live_' + 'b2'.repeat(20)
const OUTRA_CHAVE = 'mcb_live_' + 'c3'.repeat(20)
const campos = { nome: 'Loja MCL3', cidade: 'C', endereco: 'R' }
const chaveDaLoja = async (id: string) =>
  (await execRows(sql`select fabrica_api_chave as chave, fabrica_api_chave_em as em from lojas where id = ${id}`))[0] as { chave: string | null; em: Date | null }

async function entrarComoAdminGeral() {
  logadoComo = await semearUsuario(db, await semearContaBase(db, { prefixo: 'MCL3adm', nome: 'Adm', cnpj: cnpj() }), { papel: 'admin_geral', rotulo: `admin-lojas3-${u()}`, semLoja: true })
}

test('chave válida, com espaços e quebra de linha, grava cifrada e marca a data', async () => {
  await entrarComoAdminGeral()
  const conta = await semearContaBase(db, { prefixo: 'MCL3', nome: 'A', cnpj: cnpj() })
  await actions.editarLojaAction(conta.lojaId, formulario({ ...campos, fabricaApiChave: `  ${CHAVE}
` }))
  const { chave, em } = await chaveDaLoja(conta.lojaId)
  assert.ok(chave)
  assert.notEqual(chave, CHAVE, 'no banco a chave não fica em claro')
  assert.ok(!chave.includes(CHAVE))
  assert.equal(lerChave(chave), CHAVE)
  assert.ok(em, 'fabrica_api_chave_em preenchida')
})

test('chave inválida lança e não grava nada da loja', async () => {
  await entrarComoAdminGeral()
  const conta = await semearContaBase(db, { prefixo: 'MCL3b', nome: 'A', cnpj: cnpj() })
  await actions.editarLojaAction(conta.lojaId, formulario({ ...campos, fabricaApiChave: CHAVE }))
  const antes = await chaveDaLoja(conta.lojaId)
  await assert.rejects(
    actions.editarLojaAction(conta.lojaId, formulario({ nome: 'Nome que não pode gravar', cidade: 'C', endereco: 'R', fabricaApiChave: 'mcb_test_' + 'a'.repeat(40) })),
    { message: 'Chave da API inválida: começa com mcb_live_ e tem 40 letras e números depois' },
  )
  assert.deepEqual(await chaveDaLoja(conta.lojaId), antes)
  const [l] = await execRows(sql`select nome from lojas where id = ${conta.lojaId}`)
  assert.notEqual(l.nome, 'Nome que não pode gravar', 'a recusa vem antes de qualquer gravação')
})

test('campo vazio mantém a chave anterior e a data', async () => {
  await entrarComoAdminGeral()
  const conta = await semearContaBase(db, { prefixo: 'MCL3c', nome: 'A', cnpj: cnpj() })
  await actions.editarLojaAction(conta.lojaId, formulario({ ...campos, fabricaApiChave: CHAVE }))
  const antes = await chaveDaLoja(conta.lojaId)
  await actions.editarLojaAction(conta.lojaId, formulario({ ...campos, fabricaApiChave: '   ' }))
  await actions.editarLojaAction(conta.lojaId, formulario({ ...campos }))
  assert.deepEqual(await chaveDaLoja(conta.lojaId), antes)
  assert.equal(lerChave(antes.chave), CHAVE)
})

test('chave nova troca a anterior; remover apaga a chave e a data', async () => {
  await entrarComoAdminGeral()
  const conta = await semearContaBase(db, { prefixo: 'MCL3d', nome: 'A', cnpj: cnpj() })
  await actions.editarLojaAction(conta.lojaId, formulario({ ...campos, fabricaApiChave: CHAVE }))
  await actions.editarLojaAction(conta.lojaId, formulario({ ...campos, fabricaApiChave: OUTRA_CHAVE }))
  assert.equal(lerChave((await chaveDaLoja(conta.lojaId)).chave), OUTRA_CHAVE)
  await actions.editarLojaAction(conta.lojaId, formulario({ ...campos, removerFabricaApiChave: 'true' }))
  assert.deepEqual(await chaveDaLoja(conta.lojaId), { chave: null, em: null })
})

test('quem não é admin_geral não grava a chave', async () => {
  const conta = await semearContaBase(db, { prefixo: 'MCL3e', nome: 'A', cnpj: cnpj() })
  logadoComo = await semearUsuario(db, conta, { papel: 'admin_socio', rotulo: `socio-lojas3-${u()}`, semLoja: true })
  await assert.rejects(
    actions.editarLojaAction(conta.lojaId, formulario({ ...campos, fabricaApiChave: CHAVE })),
    { message: 'Acesso restrito ao Admin Geral' },
  )
  assert.deepEqual(await chaveDaLoja(conta.lojaId), { chave: null, em: null })
})

// Teste de banco: Postgres descartável. Quem tem o CD como loja pode ter qualquer papel (#631, C14, ADR-0030): o sócio escolhe o CD no
// seletor de lojas, cria e edita usuário com o CD como loja para cada papel que a tela de /admin/usuarios oferece, e o que fica gravado
// é o papel e a loja CD. O CD é semeado direto (tipo 'cd', sem CNPJ): criar o CD é do #632. Fronteira mockada: sessão do Supabase,
// cabeçalhos e redirect do Next, next/cache, Supabase admin.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, emailDeTeste, semearCd, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { MENSAGEM_NAO_ENCONTRADO, limitesDaTela } from '@/lib/gestao-usuarios'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

// Quem está logado: o id do usuário no token.
let idDaSessao = ''
const mocks = [
  mock.module('@/lib/supabase/server', { namedExports: { createClient: async () => ({ auth: {
    getClaims: async () => ({ data: idDaSessao ? { claims: { sub: idDaSessao, app_metadata: {} } } : null }),
  } }) } }),
  mock.module('next/headers', { namedExports: { headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) } }),
  mock.module('next/navigation', { namedExports: { redirect: (d: string) => { throw new Error(`redirect ${d}`) }, notFound: () => { throw new Error('notFound') } } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('@/lib/supabase/admin', { namedExports: { clienteSupabaseAdmin: () => ({ auth: { admin: {
    createUser: async () => ({ data: { user: { id: randomUUID() } }, error: null }),
    deleteUser: async () => ({ error: null }),
  } } }) } }),
]

type Db = typeof import('@/lib/db')
type Acoes = typeof import('@/app/(dashboard)/admin/usuarios/actions')
let db: Db['db']
let execRows: Db['execRows']
let acoes: Acoes
let lojasDosGruposVisiveis: typeof import('@/lib/usuarios-gerenciaveis')['lojasDosGruposVisiveis']
// O editar atualiza o e-mail em auth.users (Supabase); o Postgres descartável pode não ter esse schema.
let criouAuthUsers = false
let contaA: Base
let contaB: Base
let cdDeA: string
let cargoDeA: string
let socioDeA: string
let socioDeB: string

const PREFIXO = 'CD631U'
const contasSemeadas: string[] = []
const u = () => randomUUID().slice(0, 8)
const logado = (id: string) => { idDaSessao = id }

// O que a tela oferece a um sócio que tem "Gerenciar cargos" (o admin_geral liga): é a mesma função que a página usa para montar o formulário.
const PAPEIS_DA_TELA = limitesDaTela({
  id: 'socio', papel: 'admin_socio', gruposVisiveis: [], gruposAprovacao: [], itensLiberaveis: [], aprovaPagamentoSensivel: false, podeCargos: true,
}).papeis

type Pedido = Parameters<Acoes['editarUsuarioAction']>[1]

// O pedido que o formulário manda para um usuário do papel, na loja: o que o teste não diz fica com o valor neutro (sem grupo, sem módulo).
const pedidoDe = (base: Base, papel: string, lojaId: string, extra: Partial<Pedido> = {}): Pedido => ({
  nome: `Usuário ${papel}`, email: emailDeTeste(PREFIXO, base.nome, `${papel}-${u()}`), papel, lojaId, conecta: null,
  gruposAprovacao: [], aprovaPagamentoSensivel: false, gruposAcesso: [], modulosExtras: [], modulosBloqueados: [],
  ...(papel === 'cargo' ? { cargoId: cargoDeA } : {}),
  ...extra,
})
// Criar pede, além do que editar pede, a senha inicial.
const criar = (pedido: Pedido) => acoes.criarUsuarioAction({ ...pedido, senha: 'senha-forte-123' })

const gravadoDe = async (id: string) =>
  (await execRows(sql`select nome, papel, loja_id, conta_id, cargo_id, ativo from usuarios where id = ${id}`))[0]
const gravadosComEmail = async (email: string) => (await execRows(sql`select id from usuarios where email = ${email}`)).length

// Usuário que já existe na loja comum, para a edição levá-lo ao CD (papel de partida neutro: o teste muda o papel no pedido).
const usuarioDaLojaComum = async (rotulo: string) => semearUsuario(db, contaA, { papel: 'vendedor', rotulo: `${rotulo}-${u()}`, comConta: true })

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  acoes = await import('@/app/(dashboard)/admin/usuarios/actions')
  ;({ lojasDosGruposVisiveis } = await import('@/lib/usuarios-gerenciaveis'))
  const [r] = await execRows(sql`select to_regclass('auth.users') is null as falta`)
  criouAuthUsers = r.falta === true
  if (criouAuthUsers) await db.execute(sql.raw(`create schema if not exists auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, updated_at timestamptz)`))
  contaA = await semearContaBase(db, { prefixo: PREFIXO, nome: 'A', cnpj: cnpjDeTeste() })
  contaB = await semearContaBase(db, { prefixo: PREFIXO, nome: 'B', cnpj: cnpjDeTeste() })
  contasSemeadas.push(contaA.contaId, contaB.contaId)
  cdDeA = await semearCd(db, contaA.grupoId, `CD ${PREFIXO} A`)
  const [cargo] = await execRows(sql`insert into cargos (conta_id, nome, papel_base) values (${contaA.contaId}, ${`Cargo ${PREFIXO} ${u()}`}, 'aux_adm') returning id`)
  cargoDeA = cargo.id
  // "Gerenciar cargos" é do admin_geral ligar: sem ele o sócio não atribui o papel cargo (só quem gerencia cargos atribui cargo).
  socioDeA = await semearUsuario(db, contaA, { papel: 'admin_socio', rotulo: `socio-${u()}`, semLoja: true, comGrupo: true, comConta: true })
  await db.execute(sql`update usuarios set modulos_extras = array['cargos'] where id = ${socioDeA}`)
  socioDeB = await semearUsuario(db, contaB, { papel: 'admin_socio', rotulo: `socio-${u()}`, semLoja: true, comGrupo: true, comConta: true })
})

after(async () => {
  try {
    // O log da criação e da edição aponta para o grupo: sai antes, senão a FK barra a limpeza das contas.
    const contas = sql.param(contasSemeadas)
    await db.execute(sql`delete from log_acoes where grupo_id in (select id from grupos where conta_id = any(${contas}::uuid[]))`)
    // usuarios.cargo_id prende o cargo, e usuarios_cargo_papel_check exige papel 'cargo' só com cargo_id: o usuário sai do cargo antes dele.
    await db.execute(sql`update usuarios set papel = 'vendedor', cargo_id = null where cargo_id is not null and conta_id = any(${contas}::uuid[])`)
    await db.execute(sql`delete from cargos where conta_id = any(${contas}::uuid[])`)
    await apagarContasSemeadas(db, { contaIds: contasSemeadas, prefixo: PREFIXO })
    if (criouAuthUsers) await db.execute(sql.raw('drop table auth.users'))
  } finally {
    for (const m of mocks) m.restore()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

test('o seletor de lojas do sócio oferece o CD', async () => {
  assert.ok((await lojasDosGruposVisiveis([contaA.grupoId])).some(l => l.id === cdDeA))
})

for (const papel of PAPEIS_DA_TELA) {
  test(`criar ${papel} com o CD como loja: grava o papel e a loja CD`, async () => {
    logado(socioDeA)
    const pedido = pedidoDe(contaA, papel, cdDeA)
    const r = await criar(pedido)
    assert.equal(r.ok, true, r.ok ? '' : r.erro)
    if (!r.ok) return
    assert.deepEqual(await gravadoDe(r.id), {
      nome: pedido.nome, papel, loja_id: cdDeA, conta_id: contaA.contaId, cargo_id: papel === 'cargo' ? cargoDeA : null, ativo: true,
    })
  })

  test(`editar para ${papel} com o CD como loja: grava o papel e a loja CD, e a edição de quem já está no CD segue`, async () => {
    logado(socioDeA)
    const id = await usuarioDaLojaComum(`edita-${papel}`)
    const { email } = (await execRows(sql`select email from usuarios where id = ${id}`))[0]
    const pedido = pedidoDe(contaA, papel, cdDeA, { email })
    assert.deepEqual(await acoes.editarUsuarioAction(id, pedido), { ok: true })
    assert.deepEqual(await gravadoDe(id), {
      nome: pedido.nome, papel, loja_id: cdDeA, conta_id: contaA.contaId, cargo_id: papel === 'cargo' ? cargoDeA : null, ativo: true,
    })
    // Quem já está no CD: o sócio o lê e o grava de novo (cadastroAtual lê o grupo da loja do usuário).
    assert.deepEqual(await acoes.editarUsuarioAction(id, { ...pedido, nome: `Renomeado ${papel}` }), { ok: true })
    assert.deepEqual(await gravadoDe(id), {
      nome: `Renomeado ${papel}`, papel, loja_id: cdDeA, conta_id: contaA.contaId, cargo_id: papel === 'cargo' ? cargoDeA : null, ativo: true,
    })
  })
}

// Isolamento (CLAUDE.md): o CD da Conta A forjado por quem é da Conta B recebe a resposta de loja inexistente, e nada é gravado.
test('sócio da Conta B com o CD da Conta A: criar e editar recebem a resposta do id inexistente, e nada é gravado', async () => {
  logado(socioDeB)
  const doCd = pedidoDe(contaB, 'aux_adm', cdDeA)
  const inexistente = pedidoDe(contaB, 'aux_adm', randomUUID())
  const respostaDoCd = await criar(doCd)
  assert.deepEqual(respostaDoCd, { ok: false, erro: 'Loja não encontrada' })
  assert.deepEqual(await criar(inexistente), respostaDoCd)
  assert.equal(await gravadosComEmail(doCd.email), 0)

  const alvoDeA = await usuarioDaLojaComum('alvo-de-a')
  await db.execute(sql`update usuarios set loja_id = ${cdDeA} where id = ${alvoDeA}`)
  const antes = await gravadoDe(alvoDeA)
  const { email } = (await execRows(sql`select email from usuarios where id = ${alvoDeA}`))[0]
  assert.deepEqual(await acoes.editarUsuarioAction(alvoDeA, pedidoDe(contaB, 'aux_adm', contaB.lojaId, { email })), { ok: false, erro: MENSAGEM_NAO_ENCONTRADO })
  assert.deepEqual(await acoes.editarUsuarioAction(randomUUID(), pedidoDe(contaB, 'aux_adm', contaB.lojaId, { email })), { ok: false, erro: MENSAGEM_NAO_ENCONTRADO })
  assert.deepEqual(await gravadoDe(alvoDeA), antes)
})

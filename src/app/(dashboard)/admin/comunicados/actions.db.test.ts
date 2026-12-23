// Teste de banco: marcar comunicado como lido, um ou todos, só grava para comunicado do grupo ativo de quem pede.
// Pedido forjado com id de outra Conta ou inexistente: mesma resposta e nada gravado (#939).
// A busca dos não lidos não traz o que é de antes do cadastro de quem entra (#1052).
// Roda no Postgres descartável do CI. Local: `npm run test:db:local`.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let sessao: Record<string, unknown> = {}
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let marcarComoLidoAction: typeof import('./actions')['marcarComoLidoAction']
let marcarTodosComoLidosAction: typeof import('./actions')['marcarTodosComoLidosAction']
let buscarComunicadosNaoLidosAction: typeof import('./actions')['buscarComunicadosNaoLidosAction']
let listarComunicadosAction: typeof import('./actions')['listarComunicadosAction']
const s = { contaA: '', grupoA: '', contaB: '', grupoB: '', comunicadoA: '', comunicadoB: '' }
const usuarios = { vendedorA: '', socioA: '', vendedorSemLoja: '' }
let a: Base

const semearComunicado = async (grupoId: string, titulo: string, datas: { criadoEm?: string; postagem?: string } = {}) =>
  (await execRows(sql`insert into comunicados (grupo_id, titulo, conteudo, criado_em, data_postagem)
    values (${grupoId}, ${titulo}, 'Aviso de teste', coalesce(${datas.criadoEm ?? null}::timestamptz, now()), ${datas.postagem ?? null})
    returning id`))[0].id as string

const lidosPor = async (usuarioId: string) => (await execRows(sql`
  select comunicado_id from comunicados_lidos where usuario_id = ${usuarioId}`)).map(l => l.comunicado_id as string)

const comoVendedor = (id: string) => {
  sessao = { id, papel: 'vendedor', lojaId: a.lojaId, gruposAcesso: [], contaId: a.contaId, grupoLiberado: null }
}
const comoVendedorA = () => comoVendedor(usuarios.vendedorA)
const comoSocio = (id: string) => {
  sessao = { id, papel: 'admin_socio', lojaId: null, gruposAcesso: [a.grupoId], contaId: a.contaId, grupoLiberado: null }
}

// Usuário novo por teste: os de cima dependem do que o vendedorA já leu.
const novoVendedor = (rotulo: string) => semearUsuario(db, a, { papel: 'vendedor', rotulo })
const cadastradoEm = (usuarioId: string, data: string | null) =>
  db.execute(sql`insert into auth.users (id, created_at) values (${usuarioId}, ${data})`)

const naoLidos = async () => (await buscarComunicadosNaoLidosAction()).map(c => c.id)
/** Dos ids dados, os que a busca devolve, na ordem dela: o grupo acumula os comunicados dos outros testes. */
const naoLidosEntre = async (ids: string[]) => (await naoLidos()).filter(id => ids.includes(id))

const ANTES_DO_CADASTRO = '2026-06-09T12:00:00Z'
const CADASTRO = '2026-06-10T12:00:00Z'
const DEPOIS_DO_CADASTRO = '2026-06-11T12:00:00Z'

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ marcarComoLidoAction, marcarTodosComoLidosAction, buscarComunicadosNaoLidosAction, listarComunicadosAction } = await import('./actions'))
  // A action usa o db global: a semente é gravada e apagada no after.
  a = await semearContaBase(db, { prefixo: 'CL939', nome: 'A', cnpj: '00000000093901' })
  const b = await semearContaBase(db, { prefixo: 'CL939', nome: 'B', cnpj: '00000000093902' })
  Object.assign(s, { contaA: a.contaId, grupoA: a.grupoId, contaB: b.contaId, grupoB: b.grupoId })
  usuarios.vendedorA = await semearUsuario(db, a, { papel: 'vendedor' })
  usuarios.socioA = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  usuarios.vendedorSemLoja = await semearUsuario(db, a, { papel: 'vendedor', rotulo: 'semloja', semLoja: true })
  s.comunicadoA = await semearComunicado(a.grupoId, 'Comunicado da Conta A')
  s.comunicadoB = await semearComunicado(b.grupoId, 'Comunicado da Conta B')
})

after(async () => {
  // Só o que a semente chegou a criar: um before que falhou no meio não esconde o erro dele.
  const grupos = sql.param([s.grupoA, s.grupoB].filter(Boolean))
  const contas = sql.param([s.contaA, s.contaB].filter(Boolean))
  try {
    await db.execute(sql`delete from comunicados where grupo_id = any(${grupos}::uuid[])`)
    await db.execute(sql`delete from auth.users where id in (select id from usuarios where email like '%-cl939-%')`)
    await db.execute(sql`delete from usuarios where email like '%-cl939-%'`)
    await db.execute(sql`delete from lojas where grupo_id = any(${grupos}::uuid[])`)
    await db.execute(sql`delete from grupos where id = any(${grupos}::uuid[])`)
    await db.execute(sql`delete from contas where id = any(${contas}::uuid[])`)
  } finally {
    for (const m of mocks) m.restore()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

test('vendedor marca como lido o comunicado do próprio grupo, uma vez só mesmo clicando duas', async () => {
  comoVendedorA()
  await marcarComoLidoAction(s.comunicadoA)
  await marcarComoLidoAction(s.comunicadoA)
  assert.deepEqual(await lidosPor(usuarios.vendedorA), [s.comunicadoA])
})

test('pedido forjado com comunicado de outra Conta e com id inexistente: mesma resposta e nada gravado', async () => {
  comoVendedorA()
  const respostas = await Promise.allSettled([marcarComoLidoAction(s.comunicadoB), marcarComoLidoAction(randomUUID())])
  assert.deepEqual(respostas, [{ status: 'fulfilled', value: undefined }, { status: 'fulfilled', value: undefined }])
  assert.deepEqual(await lidosPor(usuarios.vendedorA), [s.comunicadoA])
})

test('sócio sem loja marca o comunicado do grupo que ele acessa, e não o da outra Conta', async () => {
  sessao = { id: usuarios.socioA, papel: 'admin_socio', lojaId: null, gruposAcesso: [a.grupoId], contaId: a.contaId, grupoLiberado: null }
  await marcarComoLidoAction(s.comunicadoA)
  await marcarComoLidoAction(s.comunicadoB)
  assert.deepEqual(await lidosPor(usuarios.socioA), [s.comunicadoA])
})

test('login sem grupo (vendedor sem loja) é recusado e não grava nem o comunicado da própria Conta', async () => {
  sessao = { id: usuarios.vendedorSemLoja, papel: 'vendedor', lojaId: null, gruposAcesso: [], contaId: a.contaId, grupoLiberado: null }
  await assert.rejects(marcarComoLidoAction(s.comunicadoA), /Usuário sem loja associada/)
  assert.deepEqual(await lidosPor(usuarios.vendedorSemLoja), [])
})

test('quem se cadastrou não recebe o que é de antes; o da hora do cadastro e o posterior aparecem', async () => {
  const novo = await novoVendedor('cadastro')
  await cadastradoEm(novo, CADASTRO)
  const antes = await semearComunicado(a.grupoId, 'Antes', { criadoEm: ANTES_DO_CADASTRO })
  const naHora = await semearComunicado(a.grupoId, 'Na hora', { criadoEm: CADASTRO })
  const depois = await semearComunicado(a.grupoId, 'Depois', { criadoEm: DEPOIS_DO_CADASTRO })
  comoVendedor(novo)
  assert.deepEqual(await naoLidosEntre([antes, naHora, depois]), [naHora, depois])
})

test('comunicado criado antes do cadastro e postado depois dele aparece', async () => {
  const novo = await novoVendedor('agendado')
  await cadastradoEm(novo, CADASTRO)
  const agendado = await semearComunicado(a.grupoId, 'Agendado', { criadoEm: ANTES_DO_CADASTRO, postagem: DEPOIS_DO_CADASTRO })
  comoVendedor(novo)
  assert.deepEqual(await naoLidosEntre([agendado]), [agendado])
})

test('comunicado criado depois do cadastro com postagem de antes dele não aparece: vale a postagem', async () => {
  const novo = await novoVendedor('retroativo')
  await cadastradoEm(novo, CADASTRO)
  const retroativo = await semearComunicado(a.grupoId, 'Retroativo', { criadoEm: DEPOIS_DO_CADASTRO, postagem: ANTES_DO_CADASTRO })
  comoVendedor(novo)
  assert.deepEqual(await naoLidosEntre([retroativo]), [])
})

test('comunicado agendado para o futuro ainda não aparece', async () => {
  const novo = await novoVendedor('futuro')
  await cadastradoEm(novo, CADASTRO)
  const amanha = new Date(Date.now() + 86_400_000).toISOString()
  const futuro = await semearComunicado(a.grupoId, 'Futuro', { postagem: amanha })
  comoVendedor(novo)
  assert.deepEqual(await naoLidosEntre([futuro]), [])
})

test('sem data de cadastro (sem linha no auth, ou linha sem a data) recebe até o mais antigo', async () => {
  const antigo = await semearComunicado(a.grupoId, 'Antigo', { criadoEm: '2020-01-01T12:00:00Z' })
  const semLinha = await novoVendedor('semlinha')
  const semData = await novoVendedor('semdata')
  await cadastradoEm(semData, null)
  for (const id of [semLinha, semData]) {
    comoVendedor(id)
    assert.deepEqual(await naoLidosEntre([antigo]), [antigo])
  }
})

test('o que é de antes do cadastro só deixa de aparecer: o total de lidos do admin não muda', async () => {
  const antigo = await semearComunicado(a.grupoId, 'Lido por um', { criadoEm: ANTES_DO_CADASTRO })
  comoVendedor(await novoVendedor('leitor'))
  await marcarComoLidoAction(antigo)

  const novo = await novoVendedor('recem')
  await cadastradoEm(novo, CADASTRO)
  comoVendedor(novo)
  assert.deepEqual(await naoLidosEntre([antigo]), [])

  comoSocio(usuarios.socioA)
  assert.equal((await listarComunicadosAction()).find(c => c.id === antigo)?.totalLidos, 1)
})

test('marcar todos grava os comunicados enviados só para quem pediu, e eles não voltam', async () => {
  const ids = [
    await semearComunicado(a.grupoId, 'Lote 1'),
    await semearComunicado(a.grupoId, 'Lote 2'),
    await semearComunicado(a.grupoId, 'Lote 3'),
  ]
  const quem = await novoVendedor('lote')
  const colega = await novoVendedor('colega')
  comoVendedor(quem)
  await marcarTodosComoLidosAction(ids)
  assert.deepEqual((await lidosPor(quem)).sort(), [...ids].sort())
  assert.deepEqual(await lidosPor(colega), [])
  assert.deepEqual(await naoLidosEntre(ids), [])
})

test('lote com um já lido e um id repetido: sem erro, uma linha por comunicado, e a leitura antiga fica como estava', async () => {
  const lido = await semearComunicado(a.grupoId, 'Já lido')
  const novo = await semearComunicado(a.grupoId, 'Ainda não lido')
  const quem = await novoVendedor('repetido')
  comoVendedor(quem)
  await marcarComoLidoAction(lido)
  await db.execute(sql`update comunicados_lidos set lido_em = ${CADASTRO} where usuario_id = ${quem}`)

  await marcarTodosComoLidosAction([lido, lido, novo])

  const linhas = await execRows(sql`
    select comunicado_id, lido_em = ${CADASTRO}::timestamptz as intacta from comunicados_lidos where usuario_id = ${quem}`)
  assert.equal(linhas.length, 2)
  assert.deepEqual(Object.fromEntries(linhas.map(l => [l.comunicado_id, l.intacta])), { [lido]: true, [novo]: false })
})

test('lote forjado com id de outra Conta, inexistente e malformado: mesma resposta e só o do próprio grupo é gravado', async () => {
  const meu = await semearComunicado(a.grupoId, 'Do grupo')
  const quem = await novoVendedor('forjado')
  comoVendedor(quem)
  assert.equal(await marcarTodosComoLidosAction([meu, s.comunicadoB, randomUUID(), 'não-é-uuid']), undefined)
  assert.deepEqual(await lidosPor(quem), [meu])
})

test('lote só com ids de fora, ou vazio: sem erro e nada gravado', async () => {
  const quem = await novoVendedor('defora')
  comoVendedor(quem)
  await marcarTodosComoLidosAction([s.comunicadoB, randomUUID()])
  await marcarTodosComoLidosAction([])
  assert.deepEqual(await lidosPor(quem), [])
})

test('sócio sem loja marca em lote só o do grupo que ele acessa', async () => {
  const meu = await semearComunicado(a.grupoId, 'Do grupo do sócio')
  const quem = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'sociolote', semLoja: true, comGrupo: true })
  comoSocio(quem)
  await marcarTodosComoLidosAction([meu, s.comunicadoB])
  assert.deepEqual(await lidosPor(quem), [meu])
})

test('login sem grupo é recusado no lote e não grava nada', async () => {
  sessao = { id: usuarios.vendedorSemLoja, papel: 'vendedor', lojaId: null, gruposAcesso: [], contaId: a.contaId, grupoLiberado: null }
  await assert.rejects(marcarTodosComoLidosAction([s.comunicadoA]), /Usuário sem loja associada/)
  assert.deepEqual(await lidosPor(usuarios.vendedorSemLoja), [])
})

test('o publicado depois da busca, fora da lista enviada, não é marcado e é o único que volta', async () => {
  const quem = await novoVendedor('janela')
  await semearComunicado(a.grupoId, 'Na fila 1')
  await semearComunicado(a.grupoId, 'Na fila 2')
  comoVendedor(quem)
  const fila = await naoLidos()
  const publicadoDepois = await semearComunicado(a.grupoId, 'Publicado depois')
  await marcarTodosComoLidosAction(fila)
  assert.deepEqual(await naoLidos(), [publicadoDepois])
})

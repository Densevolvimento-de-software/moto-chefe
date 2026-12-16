// Teste de banco do envio ao contador por CNPJ (#629, PR3). Só a fronteira de fora é simulada: sessão e cookie do grupo ativo, o e-mail
// (Resend), os downloads das notas (fetch) e o Storage, que não é chamado porque o zip de teste cabe no anexo. Grupo, CNPJ, notas, e-mail
// salvo e log rodam de verdade no Postgres descartável. Tudo sintético: CNPJs, e-mails e links inventados.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import { unzipSync } from 'fflate'
import { emailValido } from '@/lib/email-valido'
import { FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { FRASE_ESCOLHER_CNPJ_DO_ENVIO } from '@/lib/notas-contador'
import { apagarContasSemeadas, cnpjDeTeste, cnpjIdDoGrupo, semearContaBase, semearDoisCnpjs, semearGrupo, semearUsuario, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
const P = 'CR629'

type Enviado = { para: string; assunto: string; texto: string; anexos?: { nome: string; conteudo: Uint8Array }[] }
let sessao: Record<string, unknown>
let cookieGrupo: string | undefined
let enviados: Enviado[]
let baixados: string[]
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: (n: string) => (n === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }), headers: async () => new Headers() } }),
  mock.module('@/lib/email', { namedExports: { emailValido, enviarEmail: async (e: Enviado) => { enviados.push(e); return { status: 'enviado', id: 'teste' } } } }),
]
const fetchOriginal = globalThis.fetch

let db: typeof import('@/lib/db')['db']
let POST: typeof import('./route')['POST']
const contas: Base[] = []
before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ POST } = await import('./route'))
})
beforeEach(() => {
  enviados = []
  baixados = []
  globalThis.fetch = (async (u: string) => { baixados.push(u); return new Response('conteudo-de-teste') }) as typeof fetch
})
afterEach(() => { globalThis.fetch = fetchOriginal })
after(async () => {
  try {
    const grupos = sql`(select id from grupos where conta_id = any(${sql.param(contas.map(c => c.contaId))}::uuid[]))`
    await db.execute(sql`delete from notas_fiscais_saida where grupo_id in ${grupos}`)
    await db.execute(sql`delete from log_acoes where grupo_id in ${grupos}`)
    await apagarContasSemeadas(db, { contaIds: contas.map(c => c.contaId), prefixo: P })
  } finally {
    for (const m of mocks) m.restore()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

async function nota(grupoId: string, cnpjGrupoId: string, numero: string) {
  await db.execute(sql`insert into notas_fiscais_saida (grupo_id, cnpj_grupo_id, venda_numero, id_externo, ambiente, status, numero, serie, link_xml, link_danfe, payload)
    values (${grupoId}, ${cnpjGrupoId}, 1, ${`ext629r${numero}${randomUUID()}`}, 'Producao', 'Autorizada', ${numero}, '1', ${`https://nf.teste/${numero}.xml`}, ${`https://nf.teste/${numero}.pdf`}, '{}'::jsonb)`)
}
async function entrar(base: Base, papel = 'admin_socio') {
  const id = await semearUsuario(db, base, { papel, rotulo: randomUUID().slice(0, 6), semLoja: true, comGrupo: true })
  sessao = { ...sessaoDe(base, papel, id, { gruposAcesso: [base.grupoId] }), lojaId: null, lojaTipo: 'loja', modulosExtras: [], modulosBloqueados: [], grupoLiberado: null, papeisExtras: [] }
  cookieGrupo = undefined
}
const enviar = (corpo: Record<string, unknown>) =>
  POST(new NextRequest('http://localhost/api/notas-emitidas/contador', { method: 'POST', body: JSON.stringify({ email: 'contador@escritorio.test', ...corpo }) }))
const emailsGravados = async (grupoId: string) =>
  ((await db.execute(sql`select c.id, c.email_contador as email from cnpjs_grupo c where c.grupo_id = ${grupoId}`)) as unknown as { rows: { id: string; email: string | null }[] }).rows
const emailDoGrupo = async (grupoId: string) =>
  ((await db.execute(sql`select email_contador as email from grupos where id = ${grupoId}`)) as unknown as { rows: { email: string | null }[] }).rows[0].email
const logsDoEnvio = async (grupoId: string) =>
  ((await db.execute(sql`select detalhe from log_acoes where grupo_id = ${grupoId} and tipo = 'notas_enviadas_contador'`)) as unknown as { rows: { detalhe: Record<string, unknown> }[] }).rows.map(r => r.detalhe)

async function cenario(nome: string) {
  const a = await semearDoisCnpjs(db, { prefixo: P, nome })
  const b = await semearContaBase(db, { prefixo: P, nome: `${nome} outra Conta`, cnpj: cnpjDeTeste() })
  const mesmaConta = await semearGrupo(db, a.contaId, { prefixo: P, nome: `${nome} outro grupo`, cnpj: cnpjDeTeste() })
  contas.push(a, b)
  await nota(a.grupoId, a.cnpjAId, 'A1')
  await nota(a.grupoId, a.cnpjAId, 'A2')
  await nota(a.grupoId, a.cnpjBId, 'B1')
  await nota(b.grupoId, await cnpjIdDoGrupo(db, b.grupoId), 'X1')
  return { a, b, cnpjDaOutraConta: await cnpjIdDoGrupo(db, b.grupoId), cnpjDeOutroGrupo: await cnpjIdDoGrupo(db, mesmaConta.grupoId) }
}

test('C4/I3: CNPJ de outra Conta, de outro grupo da mesma Conta, inexistente ou lixo recebem a mesma recusa, e nada é gravado, lido ou enviado', async () => {
  const { a, b, cnpjDaOutraConta, cnpjDeOutroGrupo } = await cenario('I3')
  const recusa = [404, { error: FRASE_CNPJ_NAO_ENCONTRADO }]
  const pedir = async (corpo: Record<string, unknown>) => { const r = await enviar(corpo); return [r.status, await r.json()] }

  await entrar(a)
  for (const cnpjGrupoId of [cnpjDaOutraConta, cnpjDeOutroGrupo, randomUUID(), 'lixo', '', 7, null, {}, ['x']]) {
    assert.deepEqual(await pedir({ cnpjGrupoId }), recusa, `A pediu ${JSON.stringify(cnpjGrupoId)}`)
  }
  // A Conta B pedindo o CNPJ da Conta A: a mesma recusa.
  await entrar(b)
  assert.deepEqual(await pedir({ cnpjGrupoId: a.cnpjAId }), recusa)

  assert.deepEqual(enviados, [])
  assert.deepEqual(baixados, [])
  assert.deepEqual((await emailsGravados(a.grupoId)).map(l => l.email), [null, null])
  assert.deepEqual([await emailDoGrupo(a.grupoId), ...(await emailsGravados(b.grupoId)).map(l => l.email), await emailDoGrupo(b.grupoId)], [null, null, null])
  assert.deepEqual([await logsDoEnvio(a.grupoId), await logsDoEnvio(b.grupoId)], [[], []])
})

test('N8: grupo de 2 CNPJs sem escolha é 400, sem gravar nem enviar nada', async () => {
  const { a } = await cenario('N8')
  await entrar(a)
  const r = await enviar({})
  assert.deepEqual([r.status, await r.json()], [400, { error: FRASE_ESCOLHER_CNPJ_DO_ENVIO }])
  assert.deepEqual([enviados, baixados, (await emailsGravados(a.grupoId)).map(l => l.email), await logsDoEnvio(a.grupoId)], [[], [], [null, null], []])
})

test('o envio do CNPJ B leva só as notas de B, com razão e CNPJ no assunto, grava o e-mail só na linha de B e registra o CNPJ no log', async () => {
  const { a } = await cenario('envio B')
  await entrar(a)
  const r = await enviar({ cnpjGrupoId: a.cnpjBId, email: 'b@assessoria.test' })
  assert.deepEqual([r.status, await r.json()], [200, { ok: true, modo: 'anexo', notas: 1, faltaram: 0 }])

  assert.equal(enviados.length, 1)
  assert.equal(enviados[0].para, 'b@assessoria.test')
  assert.match(enviados[0].assunto, /^Notas fiscais EMPRESA B \(\d\d\.\d{3}\.\d{3}\/\d{4}-\d\d\) /)
  assert.match(enviados[0].texto, /notas fiscais de saída de EMPRESA B \(/)
  assert.deepEqual(Object.keys(unzipSync(enviados[0].anexos![0].conteudo)).sort(), ['NF-B1-serie-1.pdf', 'NF-B1-serie-1.xml'])
  assert.deepEqual(baixados.sort(), ['https://nf.teste/B1.pdf', 'https://nf.teste/B1.xml'])
  const gravados = Object.fromEntries((await emailsGravados(a.grupoId)).map(l => [l.id, l.email]))
  assert.deepEqual(gravados, { [a.cnpjAId]: null, [a.cnpjBId]: 'b@assessoria.test' })
  assert.equal(await emailDoGrupo(a.grupoId), null, 'com 2 CNPJs o e-mail do grupo não muda')
  const [log, ...resto] = await logsDoEnvio(a.grupoId)
  assert.deepEqual([resto.length, log.cnpjGrupoId, log.para, log.notas], [0, a.cnpjBId, 'b@assessoria.test', 1])
})

test('grupo de 1 CNPJ, sem cnpjGrupoId no pedido: o envio é o de sempre (nome do grupo no assunto), com e-mail na linha e no grupo e o CNPJ no log', async () => {
  const u = await semearContaBase(db, { prefixo: P, nome: 'um CNPJ', cnpj: cnpjDeTeste() })
  contas.push(u)
  const cnpjUnico = await cnpjIdDoGrupo(db, u.grupoId)
  await nota(u.grupoId, cnpjUnico, 'U1')
  await entrar(u)
  const r = await enviar({ email: 'unico@escritorio.test' })
  assert.equal(r.status, 200)
  assert.match(enviados[0].assunto, new RegExp(`^Notas fiscais ${u.prefixo} um CNPJ \\d`))
  assert.deepEqual([(await emailsGravados(u.grupoId))[0].email, await emailDoGrupo(u.grupoId)], ['unico@escritorio.test', 'unico@escritorio.test'])
  assert.equal((await logsDoEnvio(u.grupoId))[0].cnpjGrupoId, cnpjUnico)
})

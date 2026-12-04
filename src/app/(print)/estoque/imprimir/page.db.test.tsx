// Teste de banco do relatório impresso do estoque (#474), contra o Postgres descartável.
// Só a fronteira de fora é simulada: sessão, cookie de grupo ativo e o redirect do Next. Lojas, filtros e a lista rodam de verdade.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearGrupo, semearLoja, semearModelo, semearUsuario } from '@/test/semear-conta'
import { paginaPorConta } from '@/test/pagina-por-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let Pagina: typeof import('./page')['default']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ default: Pagina } = await import('./page'))
})

const PREFIXO = 'IMP474'
// Registrada antes do paginaPorConta: as motos saem antes das lojas e das Contas.
after(async () => {
  await db.execute(sql`delete from motos where chassi like ${PREFIXO + '%'}`)
})
const pagina = paginaPorConta(PREFIXO)

const nomeDaLoja = async (lojaId: string): Promise<string> => (await execRows(sql`select nome from lojas where id = ${lojaId}`))[0].nome
const nomeDoGrupo = async (grupoId: string): Promise<string> => (await execRows(sql`select nome from grupos where id = ${grupoId}`))[0].nome

async function moto(lojaId: string) {
  const modeloId = await semearModelo(db, `M474-${randomUUID().slice(0, 8)}`)
  const chassi = `${PREFIXO}${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`
  await db.execute(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade, preco_compra)
    values (${chassi}, ${modeloId}, ${lojaId}, 'CINZA', '1', 'montada', 'disponivel', 1000)`)
  return chassi
}

// Conta com o grupo A (duas lojas), um grupo G2 (uma loja) e um grupo vazio, sem loja nenhuma.
async function cenario() {
  const suf = randomUUID()
  const a = await pagina.conta(`${suf}-a`, suf.slice(0, 14))
  const a2Id = await semearLoja(db, a.grupoId, `${PREFIXO} ${suf} Loja A2`)
  const g2 = await semearGrupo(db, a.contaId, { prefixo: PREFIXO, nome: `${suf}-g2`, cnpj: suf.slice(12, 26) })
  const vazioId = (await execRows(sql`insert into grupos (nome, cnpj, conta_id) values (${`${PREFIXO} ${suf} vazio`}, ${suf.slice(4, 18)}, ${a.contaId}) returning id`))[0].id as string
  const socio = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const chassiA = await moto(a.lojaId)
  const chassiG2 = await moto(g2.lojaId)
  const nomes = {
    lojaA1: await nomeDaLoja(a.lojaId), lojaA2: await nomeDaLoja(a2Id), lojaG2: await nomeDaLoja(g2.lojaId),
    grupoA: await nomeDoGrupo(a.grupoId), grupoG2: await nomeDoGrupo(g2.grupoId), grupoVazio: await nomeDoGrupo(vazioId),
  }
  return { a, a2Id, g2, vazioId, socio, chassiA, chassiG2, nomes }
}

// Sessão do sócio com os grupos que ele vê (o cookie de grupo ativo vai junto em `entrar`).
const sessaoDoSocio = (c: Awaited<ReturnType<typeof cenario>>, gruposAcesso: string[]) =>
  ({ id: c.socio, nome: 'socio-teste', email: `socio-${c.socio}@teste.invalid`, papel: 'admin_socio', lojaId: null, contaId: c.a.contaId, gruposAcesso, gruposAprovacao: [] })

// Texto do cabeçalho da impressão: o primeiro `.sub` sem estilo (o do relatório, não o da data).
const cabecalho = (html: string) => html.match(/<div class="sub">([^<]*)<\/div>/)?.[1]

const abrir = (params: Record<string, string>) => pagina.renderizarSessao(() => Pagina({ searchParams: Promise.resolve(params) }))

test('sem loja na URL e grupo sem loja: o cabeçalho sai com o grupo ativo e "Nenhuma loja"', async () => {
  const c = await cenario()
  pagina.entrar(sessaoDoSocio(c, [c.vazioId]), c.vazioId)
  assert.equal(cabecalho(await abrir({})), `${c.nomes.grupoVazio} · Nenhuma loja`)
})

test('sem loja na URL, um grupo com lojas: o cabeçalho traz o grupo e as lojas do escopo', async () => {
  const c = await cenario()
  pagina.entrar(sessaoDoSocio(c, [c.a.grupoId]), c.a.grupoId)
  const cab = cabecalho(await abrir({}))
  assert.ok(cab?.startsWith(`${c.nomes.grupoA} · `), cab)
  assert.ok(cab?.includes(c.nomes.lojaA1) && cab?.includes(c.nomes.lojaA2), cab)
})

test('sem loja na URL, dois grupos: o cabeçalho traz os dois grupos e cada loja sai com o seu', async () => {
  const c = await cenario()
  pagina.entrar(sessaoDoSocio(c, [c.a.grupoId, c.g2.grupoId]), c.a.grupoId)
  const html = await abrir({})
  const cab = cabecalho(html)
  assert.ok(cab?.includes(c.nomes.grupoA) && cab?.includes(c.nomes.grupoG2), cab)
  assert.ok(html.includes(`${c.nomes.lojaG2} (${c.nomes.grupoG2})`), 'a loja do segundo grupo sai com o grupo')
  assert.ok(html.includes(`${c.nomes.lojaA1} (${c.nomes.grupoA})`), 'a loja do grupo A sai com o grupo')
  assert.ok(html.includes(`${c.nomes.lojaA2} (${c.nomes.grupoA})`), 'a outra loja do grupo A sai com o grupo')
})

test('com loja na URL, dois grupos: o cabeçalho traz o grupo da loja impressa, não o grupo ativo', async () => {
  const c = await cenario()
  pagina.entrar(sessaoDoSocio(c, [c.a.grupoId, c.g2.grupoId]), c.a.grupoId)
  assert.equal(cabecalho(await abrir({ loja: c.g2.lojaId })), `${c.nomes.grupoG2} · ${c.nomes.lojaG2} (${c.nomes.grupoG2})`)
})

// Conta B com a loja da A na URL: a impressão mostra só a B, e nenhum nome nem moto da A.
test('Conta B abre a impressão com a loja da Conta A na URL: não sai moto nem nome da A', async () => {
  const c = await cenario()
  const b = await pagina.conta(`${randomUUID()}-b`, randomUUID().slice(0, 14))
  const socioB = await semearUsuario(db, b, { papel: 'admin_socio', rotulo: 'socioB', semLoja: true, comGrupo: true })
  const chassiB = await moto(b.lojaId)
  pagina.entrar({ id: socioB, nome: 'socio-b-teste', email: `socio-b-${socioB}@teste.invalid`, papel: 'admin_socio', lojaId: null, contaId: b.contaId, gruposAcesso: [b.grupoId], gruposAprovacao: [] }, b.grupoId)
  const html = await abrir({ loja: c.a.lojaId })
  for (const chassi of [c.chassiA, c.chassiG2]) assert.ok(!html.includes(chassi), `a moto da Conta A não sai: ${chassi}`)
  for (const nome of [c.nomes.lojaA1, c.nomes.lojaA2, c.nomes.lojaG2, c.nomes.grupoA, c.nomes.grupoG2, c.nomes.grupoVazio]) assert.ok(!html.includes(nome), `o nome da Conta A não sai: ${nome}`)
  assert.ok(html.includes(chassiB), 'a moto da própria Conta sai')
  assert.equal(cabecalho(html), `${await nomeDoGrupo(b.grupoId)} · ${await nomeDaLoja(b.lojaId)}`)
})

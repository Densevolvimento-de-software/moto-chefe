// Teste de banco da página do estoque (#474) com o admin de rede no grupo liberado. Prova que a lista mostra só as motos do grupo liberado.
// A sessão, o cookie de grupo ativo e o redirect são simulados; lojas, filtros e consultas rodam no Postgres descartável.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearLoja, semearUsuario } from '@/test/semear-conta'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { semearMotoNaLoja } from '@/test/semear-motos'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let Pagina: typeof import('./page')['default']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
let gruposLiberadosVivos: typeof import('@/lib/grupos-liberados')['gruposLiberadosVivos']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ default: Pagina } = await import('./page'))
  ;({ usuarioDaRede, gruposLiberadosVivos } = await import('@/lib/grupos-liberados'))
})

const PREFIXO = 'EPG474'
// Registrada antes do paginaPorConta: as motos e as liberações saem antes dos usuários e das Contas.
after(async () => {
  await db.execute(sql`delete from motos where chassi like ${PREFIXO + '%'}`)
  await db.execute(sql`delete from grupos_liberados where usuario_id in (select id from usuarios where email like ${'%-' + PREFIXO.toLowerCase() + '-%'})`)
})
const pagina = paginaPorConta(PREFIXO)

// Conta A (grupo liberado à rede) e Conta C (de onde vem o admin de rede), cada uma com uma moto numa loja.
async function cenario() {
  const suf = randomUUID()
  const a = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-a`, cnpj: suf.slice(0, 14) })
  const c = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-c`, cnpj: suf.slice(8, 22) })
  const socioA = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const redeC = await semearUsuario(db, c, { papel: 'admin_rede', rotulo: 'rede' })
  const chassiA = await semearMotoNaLoja(db, PREFIXO, a.lojaId, 'A')
  const chassiC = await semearMotoNaLoja(db, PREFIXO, c.lojaId, 'C')
  await db.execute(sql`insert into grupos_liberados (usuario_id, grupo_id, liberado_por) values (${redeC}, ${a.grupoId}, ${socioA})`)
  return { a, c, redeC, chassiA, chassiC }
}

test('admin de rede no grupo liberado: a página do estoque mostra as motos do grupo liberado, não as da Conta de quem entrou', async () => {
  const c = await cenario()
  const liberados = await gruposLiberadosVivos(c.redeC)
  const crua = { id: c.redeC, nome: 'rede-teste', email: `rede-${c.redeC}@teste.invalid`, papel: 'admin_rede', lojaId: null, contaId: c.c.contaId, gruposAcesso: [], gruposAprovacao: [] }
  pagina.entrar(usuarioDaRede(crua, liberados, c.a.grupoId) as unknown as Record<string, unknown>, c.a.grupoId)
  const html = await pagina.renderizarSessao(() => Pagina({ searchParams: Promise.resolve({}) }))
  assert.ok(html.includes(c.chassiA), 'a moto do grupo liberado aparece na lista')
  assert.ok(!html.includes(c.chassiC), 'a moto da Conta de quem entrou não aparece')
})

test('"Todas as lojas" do estoque não traz a moto de loja inativa; a inativa escolhida na URL também cai em "Todas"', async () => {
  const c = await cenario()
  const lojaFechada = await semearLoja(db, c.a.grupoId, `${PREFIXO} loja inativa do estoque`)
  const chassiFechada = await semearMotoNaLoja(db, PREFIXO, lojaFechada, 'F')
  await db.execute(sql`update lojas set ativa = false where id = ${lojaFechada}`)
  const idSocio = await semearUsuario(db, c.a, { papel: 'admin_socio', rotulo: 'socio-fechada', semLoja: true, comGrupo: true })
  pagina.entrar({ id: idSocio, nome: 'Sócio', email: `socio-fechada-${idSocio}@teste.invalid`, papel: 'admin_socio', lojaId: null, contaId: c.a.contaId, gruposAcesso: [c.a.grupoId], gruposAprovacao: [] }, c.a.grupoId)
  const semUrl = await pagina.renderizarSessao(() => Pagina({ searchParams: Promise.resolve({}) }))
  const daFechada = await pagina.renderizarSessao(() => Pagina({ searchParams: Promise.resolve({ loja: lojaFechada }) }))
  assert.ok(semUrl.includes(c.chassiA), 'controle: a moto da loja ativa aparece em "Todas as lojas"')
  assert.ok(!semUrl.includes(chassiFechada), '"Todas as lojas" deixa de fora a moto da loja inativa')
  assert.ok(!daFechada.includes(chassiFechada), 'loja inativa na URL cai em "Todas as lojas": a moto dela fica de fora')
  assert.ok(daFechada.includes(c.chassiA), 'loja inativa na URL cai em "Todas as lojas": a moto da ativa continua')
})

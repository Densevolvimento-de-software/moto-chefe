// Teste de banco da página do estoque (#474) com o admin de rede no grupo liberado: a composição da tela (lojas,
// filtros e lista) roda de verdade no Postgres descartável. Só a sessão, o cookie de grupo ativo e o redirect são simulados.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearModelo, semearUsuario } from '@/test/semear-conta'
import { paginaPorConta } from '@/test/pagina-por-conta'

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

const PREFIXO = 'EST474'
// Registrada antes do paginaPorConta: as motos e as liberações saem antes dos usuários e das Contas.
after(async () => {
  await db.execute(sql`delete from motos where chassi like ${PREFIXO + '%'}`)
  await db.execute(sql`delete from grupos_liberados where usuario_id in (select id from usuarios where email like ${'%-' + PREFIXO.toLowerCase() + '-%'})`)
})
const pagina = paginaPorConta(PREFIXO)

async function moto(lojaId: string, marca: string) {
  const modeloId = await semearModelo(db, `M474-${randomUUID().slice(0, 8)}`)
  const chassi = `${PREFIXO}${marca}${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`
  await db.execute(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade, preco_compra)
    values (${chassi}, ${modeloId}, ${lojaId}, 'CINZA', '1', 'montada', 'disponivel', 1000)`)
  return chassi
}

// Conta A (grupo liberado à rede) e Conta C (de onde vem o admin de rede), cada uma com uma moto numa loja.
async function cenario() {
  const suf = randomUUID()
  const a = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-a`, cnpj: suf.slice(0, 14) })
  const c = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-c`, cnpj: suf.slice(8, 22) })
  const socioA = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const redeC = await semearUsuario(db, c, { papel: 'admin_rede', rotulo: 'rede' })
  const chassiA = await moto(a.lojaId, 'A')
  const chassiC = await moto(c.lojaId, 'C')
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

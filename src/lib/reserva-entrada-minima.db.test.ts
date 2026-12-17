// Teste de banco (#283): a entrada mínima da reserva é a porcentagem da LOJA da moto, aplicada ao
// preço mínimo PIX do modelo, pela Server Action de verdade contra o Postgres descartável. Só a
// fronteira de fora é simulada: sessão, cookie do grupo ativo, revalidatePath, Kommo e WhatsApp.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { type Base, cnpjDeTeste, semearContaBase, semearLoja, semearModelo, semearUsuario } from '@/test/semear-conta'
import { espacoComum } from '@/test/espaco-comum'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let vendas: typeof import('@/app/(dashboard)/vendas/actions')
let usuario: Record<string, unknown> = {}
let grupoAtivoNoCookie: string | null = null

const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('next/headers', {
    namedExports: { cookies: async () => ({ get: (n: string) => (n === 'grupoAtivo' && grupoAtivoNoCookie ? { value: grupoAtivoNoCookie } : undefined) }) },
  }),
  mock.module('@/lib/kommo', { namedExports: { virarLeadKommo: async () => ({ resultado: 'sem_lead' }) } }),
  mock.module('@/lib/whatsapp/venda', { namedExports: { notificarVendaWhatsapp: async () => ({ resultado: 'desligado' }) } }),
]

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  vendas = await import('@/app/(dashboard)/vendas/actions')
})
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PIX = 15000
const CPF = '52998224725'
const cliente = { clienteNome: 'Cliente sintético', clienteCpf: CPF, clienteCelular: '35999990283', clienteEmail: 'c@teste.invalid',
  clienteCep: '', clienteLogradouro: '', clienteNumero: '', clienteComplemento: '', clienteBairro: '', clienteCidade: '', clienteEstado: '' }

type Cenario = { base: Base; socioId: string; vendedorId: string; modeloId: string; modeloSemPrecoId: string; lojas: Record<number, string> }

/** Conta nova com uma loja para cada porcentagem pedida (a do padrão é a loja da base, que não é tocada). */
async function novaConta(porcentagens: number[]): Promise<Cenario> {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'EM283', nome: suf, cnpj: cnpjDeTeste() })
  const socioId = await semearUsuario(db, base, { papel: 'admin_socio', rotulo: 'socio', comGrupo: true })
  const vendedorId = await semearUsuario(db, base, { papel: 'vendedor', comGrupo: true })
  const modelo = 'EM283 ' + suf
  const modeloId = await semearModelo(db, modelo)
  const modeloSemPrecoId = await semearModelo(db, 'EM283 sem preço ' + suf)
  const lojas: Record<number, string> = {}
  for (const pct of porcentagens) {
    const lojaId = await semearLoja(db, base.grupoId, `EM283 ${pct}% ${suf}`)
    await db.execute(sql`update lojas set entrada_minima_reserva_pct = ${pct} where id = ${lojaId}`)
    lojas[pct] = lojaId
  }
  // Taxa e preço são da loja (#882): a reserva só confere o mínimo de loja que tem linha de taxas e preço do modelo.
  await db.execute(sql`insert into configuracao_taxas_loja (loja_id) select id from lojas where grupo_id = ${base.grupoId}`)
  await db.execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo) select id, ${modelo}, ${PIX} from lojas where grupo_id = ${base.grupoId}`)
  return { base, socioId, vendedorId, modeloId, modeloSemPrecoId, lojas }
}

const entrarComoSocio = (c: Cenario) => {
  usuario = { id: c.socioId, nome: 'sócio de teste', email: 'socio@teste.invalid', papel: 'admin_socio', lojaId: c.base.lojaId,
    contaId: c.base.contaId, gruposAcesso: [c.base.grupoId], gruposAprovacao: [], grupoLiberado: null, aprovaPagamentoSensivel: true }
  grupoAtivoNoCookie = c.base.grupoId
}

async function novaMoto(c: Cenario, lojaId: string, modeloId = c.modeloId) {
  const [m] = await execRows(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${'EM283' + randomUUID()}, ${modeloId}, ${lojaId}, 'CINZA', '1', 'montada', 'disponivel') returning id`)
  return m.id as string
}

const reservar = (motoId: string, entrada: number) => vendas.registrarReservaAction({
  motoId, ...cliente, valorReserva: entrada.toFixed(2), valorTotalVenda: '20000.00',
  pagamentos: [{ tipo: 'pix', valor: entrada }], dataPrevistaFinalizacao: '2026-12-01',
} as never)

const reservasDaMoto = async (motoId: string) => (await execRows(sql`select valor_reserva::float8 as valor, status from reservas where moto_id = ${motoId}`))

test('loja com 20%: aceita R$ 3.000,00 e recusa R$ 2.999,00, e a recusa não grava nada', async () => {
  const c = await novaConta([20])
  entrarComoSocio(c)
  const recusada = await novaMoto(c, c.lojas[20])
  const r = await reservar(recusada, 2999)
  assert.deepEqual(r.ok ? r : { ok: false, erro: espacoComum(r.erro) }, { ok: false, erro: 'Entrada mínima de R$ 3.000,00 (20% do preço PIX R$ 15.000,00)' })
  assert.deepEqual(await reservasDaMoto(recusada), [])
  const aceita = await novaMoto(c, c.lojas[20])
  assert.equal((await reservar(aceita, 3000)).ok, true)
  assert.deepEqual(await reservasDaMoto(aceita), [{ valor: 3000, status: 'ativa' }])
})

test('loja sem ajuste segue em 30%: recusa R$ 4.499,00 com a frase dos 30% e aceita R$ 4.500,00', async () => {
  const c = await novaConta([])
  entrarComoSocio(c)
  const moto = await novaMoto(c, c.base.lojaId)
  const r = await reservar(moto, 4499)
  assert.deepEqual(r.ok ? r : { ok: false, erro: espacoComum(r.erro) }, { ok: false, erro: 'Entrada mínima de R$ 4.500,00 (30% do preço PIX R$ 15.000,00)' })
  assert.equal((await reservar(await novaMoto(c, c.base.lojaId), 4500)).ok, true)
})

test('0% aceita qualquer entrada; 100% exige o preço PIX inteiro', async () => {
  const c = await novaConta([0, 100])
  entrarComoSocio(c)
  assert.equal((await reservar(await novaMoto(c, c.lojas[0]), 1)).ok, true)
  assert.equal((await reservar(await novaMoto(c, c.lojas[100]), 14999)).ok, false)
  assert.equal((await reservar(await novaMoto(c, c.lojas[100]), 15000)).ok, true)
})

test('vale a porcentagem da loja da MOTO, não a da loja de quem reserva', async () => {
  const c = await novaConta([20])
  entrarComoSocio(c) // o sócio trabalha na loja da base (30%); a moto está na loja de 20%
  const moto = await novaMoto(c, c.lojas[20])
  assert.equal((await reservar(moto, 3000)).ok, true)
})

test('cada loja confere a entrada pelo preço PIX da própria loja: a mesma entrada de R$ 2.500,00 passa na de R$ 10.000,00 e é recusada na de R$ 15.000,00', async () => {
  const c = await novaConta([20, 25])
  await db.execute(sql`update precificacao_loja set valor_minimo = 10000 where loja_id = ${c.lojas[25]}`)
  entrarComoSocio(c)
  const naBarata = await novaMoto(c, c.lojas[25])
  assert.equal((await reservar(naBarata, 2500)).ok, true)
  const naCara = await novaMoto(c, c.lojas[20])
  const r = await reservar(naCara, 2500)
  assert.deepEqual(r.ok ? r : { ok: false, erro: espacoComum(r.erro) }, { ok: false, erro: 'Entrada mínima de R$ 3.000,00 (20% do preço PIX R$ 15.000,00)' })
  assert.deepEqual(await reservasDaMoto(naCara), [])
})

test('modelo sem precificação continua sem conferência da entrada', async () => {
  const c = await novaConta([])
  entrarComoSocio(c)
  assert.equal((await reservar(await novaMoto(c, c.base.lojaId, c.modeloSemPrecoId), 1)).ok, true)
})

test('buscarPrecoMinimoAction devolve a porcentagem da loja da moto; usuário de outra Conta e id inexistente recebem null', async () => {
  const a = await novaConta([20])
  const b = await novaConta([])
  const moto = await novaMoto(a, a.lojas[20])
  entrarComoSocio(a) // o sócio trabalha na loja da base (30%); a moto está na loja de 20%
  const daConta = await vendas.buscarPrecoMinimoAction(moto)
  assert.deepEqual(daConta && { pix: daConta.valorMinimoPix, pct: daConta.entradaMinimaPct }, { pix: PIX, pct: 20 })
  entrarComoSocio(b)
  assert.equal(await vendas.buscarPrecoMinimoAction(moto), null)
  assert.equal(await vendas.buscarPrecoMinimoAction(randomUUID()), null)
})

test('pedido forjado: porcentagem, loja e campos a mais no pedido não mudam o mínimo; a recusa continua e nada é gravado', async () => {
  const c = await novaConta([20, 0])
  entrarComoSocio(c)
  const moto = await novaMoto(c, c.lojas[20])
  const forjado = {
    motoId: moto, ...cliente, valorReserva: '1000.00', valorTotalVenda: '20000.00',
    pagamentos: [{ tipo: 'pix', valor: 1000 }], dataPrevistaFinalizacao: '2026-12-01',
    entradaMinimaPct: 0, lojaId: c.lojas[0], precoMinimoPix: 100, valorMinimoPix: 100,
  }
  const r = await vendas.registrarReservaAction(forjado as never)
  assert.deepEqual(r.ok ? r : { ok: false, erro: espacoComum(r.erro) }, { ok: false, erro: 'Entrada mínima de R$ 3.000,00 (20% do preço PIX R$ 15.000,00)' })
  assert.deepEqual(await reservasDaMoto(moto), [])
})

test('moto de outra Conta: a mesma frase de moto inexistente, e nada é gravado', async () => {
  const a = await novaConta([20])
  const b = await novaConta([])
  const moto = await novaMoto(a, a.lojas[20])
  entrarComoSocio(b)
  const deOutraConta = await reservar(moto, 3000)
  const inexistente = await reservar(randomUUID(), 3000)
  assert.deepEqual(deOutraConta, { ok: false, erro: 'Moto não encontrada' })
  assert.deepEqual(inexistente, deOutraConta)
  assert.deepEqual(await reservasDaMoto(moto), [])
})

test('mudar a porcentagem vale só para a reserva seguinte; a já registrada fica como está', async () => {
  const c = await novaConta([20])
  entrarComoSocio(c)
  const primeira = await novaMoto(c, c.lojas[20])
  assert.equal((await reservar(primeira, 3000)).ok, true)
  await db.execute(sql`update lojas set entrada_minima_reserva_pct = 100 where id = ${c.lojas[20]}`)
  const segunda = await novaMoto(c, c.lojas[20])
  const r = await reservar(segunda, 3000)
  assert.deepEqual(r.ok ? r : { ok: false, erro: espacoComum(r.erro) }, { ok: false, erro: 'Entrada mínima de R$ 15.000,00 (100% do preço PIX R$ 15.000,00)' })
  assert.deepEqual(await reservasDaMoto(primeira), [{ valor: 3000, status: 'ativa' }])
  assert.deepEqual(await reservasDaMoto(segunda), [])
})

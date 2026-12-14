// Teste de banco: Postgres descartável. O CD só recebe, monta e transfere motos (ADR-0030, #631): ninguém reserva, vende,
// pede venda nem pede aprovação de moto do CD, em nenhum papel (admin_geral incluído), pelas Server Actions de verdade.
// O CD é semeado direto (tipo 'cd', sem CNPJ): criar o CD é do #632. Só a fronteira de fora é simulada: sessão, cookie do
// grupo ativo, revalidatePath, Kommo e WhatsApp.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { type Base, cnpjDeTeste, semearContaBase, semearModelo, semearUsuario } from '@/test/semear-conta'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let vendas: typeof import('@/app/(dashboard)/vendas/actions')
let transferencias: typeof import('@/app/(dashboard)/transferencias/actions')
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
  transferencias = await import('@/app/(dashboard)/transferencias/actions')
})
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const P = 'CD631V'
const CPF = '52998224725'
const cliente = { clienteNome: 'Cliente sintético', clienteCpf: CPF, clienteCelular: '35999990631', clienteEmail: 'c@teste.invalid',
  clienteCep: '', clienteLogradouro: '', clienteNumero: '', clienteComplemento: '', clienteBairro: '', clienteCidade: '', clienteEstado: '' }

type Persona = { chave: string; papel: string; papeisExtras?: string[]; semLoja?: boolean; noCd?: boolean }
const PERSONAS: Record<string, Persona> = {
  'admin_geral': { chave: 'geral', papel: 'admin_geral', semLoja: true },
  'admin_socio': { chave: 'socio', papel: 'admin_socio' },
  'aux_adm': { chave: 'aux', papel: 'aux_adm' },
  'aux_adm com o CD como loja': { chave: 'aux-cd', papel: 'aux_adm', noCd: true },
  'vendedor': { chave: 'vend', papel: 'vendedor' },
  'vendedor com o CD como loja': { chave: 'vend-cd', papel: 'vendedor', noCd: true },
  'aux_adm com o papel extra de vendedor': { chave: 'aux-vend', papel: 'aux_adm', papeisExtras: ['vendedor'] },
}

type Conta = Base & { cdId: string | null; modeloId: string; origemId: string; usuarioIds: Record<string, string> }

/** Conta nova por teste (o que o teste lê é só dele): loja comum, CD sem CNPJ (se `comCd`) e um usuário por persona. */
async function novaConta({ comCd = true } = {}): Promise<Conta> {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: P, nome: suf, cnpj: cnpjDeTeste() })
  const cdId = comCd
    ? (await execRows(sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo) values (${`CD ${P} ${suf}`}, 'C', 'R', ${base.grupoId}, 'cd') returning id`))[0].id as string
    : null
  const usuarioIds: Record<string, string> = {}
  for (const p of Object.values(PERSONAS)) {
    if (p.noCd && !cdId) continue
    usuarioIds[p.chave] = await semearUsuario(db, { ...base, lojaId: p.noCd ? cdId! : base.lojaId }, { papel: p.papel, rotulo: p.chave, semLoja: p.semLoja, comGrupo: true })
  }
  const modelo = `${P} ${suf}`
  const modeloId = await semearModelo(db, modelo)
  // Preço mínimo e taxas do grupo: sem eles o preço mínimo devolve null e a guarda "a loja vende" não provaria nada.
  await db.execute(sql`insert into configuracao_taxas (grupo_id) values (${base.grupoId})`)
  await db.execute(sql`insert into precificacao (nome, valor_minimo, grupo_id) values (${modelo}, 500, ${base.grupoId})`)
  const [origem] = await execRows(sql`insert into origens_venda (grupo_id, nome) values (${base.grupoId}, 'Loja') returning id`)
  return { ...base, cdId, modeloId, origemId: origem.id, usuarioIds }
}

function entrarComo(c: Conta, p: Persona) {
  usuario = {
    id: c.usuarioIds[p.chave], nome: `${p.papel} de teste`, email: `${p.chave}@teste.invalid`, papel: p.papel, papeisExtras: p.papeisExtras ?? [],
    lojaId: p.semLoja ? null : p.noCd ? c.cdId : c.lojaId, contaId: p.papel === 'admin_geral' ? null : c.contaId,
    gruposAcesso: [c.grupoId], gruposAprovacao: [], grupoLiberado: null, aprovaPagamentoSensivel: p.papel === 'admin_socio',
  }
  grupoAtivoNoCookie = c.grupoId
}

async function novaMoto(c: Conta, lojaId: string) {
  const [m] = await execRows(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${P + randomUUID()}, ${c.modeloId}, ${lojaId}, 'CINZA', '1', 'montada', 'disponivel') returning id`)
  return m.id as string
}

const venda = (c: Conta, motoId: string, tipo = 'pix') =>
  ({ motoId, ...cliente, valorTotal: '1000', pagamentos: [{ tipo, valor: 1000 }], origemId: c.origemId })
const reserva = (motoId: string) => ({ motoId, ...cliente, valorReserva: '300', valorTotalVenda: '1000',
  pagamentos: [{ tipo: 'pix', valor: 300 }], dataPrevistaFinalizacao: '2026-11-30' })

/** O que as quatro gravações deixam para trás na moto, e a disponibilidade dela. */
const gravadoDaMoto = async (motoId: string) => (await execRows(sql`select m.disponibilidade,
  (select count(*)::int from reservas where moto_id = m.id) as reservas,
  (select count(*)::int from pedidos_venda where moto_id = m.id) as pedidos,
  (select count(*)::int from vendas where moto_id = m.id) as vendas,
  (select count(*)::int from aprovacoes_venda where moto_id = m.id) as aprovacoes
  from motos m where m.id = ${motoId}`))[0]
const NADA_GRAVADO = { disponibilidade: 'disponivel', reservas: 0, pedidos: 0, vendas: 0, aprovacoes: 0 }

// A guarda vem primeiro e já passa: a loja comum segue vendendo, com ou sem CD no grupo.
test('grupo sem CD: reservar, vender, pedir venda, pedir aprovação e ver o preço mínimo seguem como sempre', async () => {
  const c = await novaConta({ comCd: false })
  for (const p of [PERSONAS['vendedor'], PERSONAS['admin_socio']]) {
    entrarComo(c, p)
    const comoNaLoja = async (rotulo: string, acao: (motoId: string) => Promise<{ ok: boolean; erro?: string }>) => {
      const moto = await novaMoto(c, c.lojaId)
      const r = await acao(moto)
      assert.equal(r.ok, true, `${p.papel}, ${rotulo}: ${r.erro ?? ''}`)
    }
    await comoNaLoja('reservar', moto => vendas.registrarReservaAction(reserva(moto)))
    await comoNaLoja('vender', moto => vendas.registrarVendaCompletaAction(venda(c, moto)))
    await comoNaLoja('pedir venda', moto => vendas.criarPedidoVendaAction(moto))
    await comoNaLoja('pedir aprovação', moto => vendas.solicitarAprovacaoVendaAction(venda(c, moto, 'transferencia'), '', 'pagamento_sensivel'))
    const info = await vendas.buscarPrecoMinimoAction(await novaMoto(c, c.lojaId))
    assert.equal(info?.valorMinimoPix, 500, `${p.papel}: preço mínimo`)
  }
})

test('moto que o CD transfere para uma loja vende normalmente na loja', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c, c.cdId!)
  entrarComo(c, PERSONAS['aux_adm com o CD como loja'])
  assert.deepEqual(await transferencias.solicitarTransferenciaAction(moto, c.lojaId), { ok: true, dados: undefined })
  const [{ id: transferenciaId }] = await execRows(sql`select id from transferencias where moto_id = ${moto} and status = 'pendente'`)
  entrarComo(c, PERSONAS['admin_socio'])
  await transferencias.aceitarTransferenciaAction(transferenciaId)
  entrarComo(c, PERSONAS['vendedor'])
  const r = await vendas.registrarVendaCompletaAction(venda(c, moto))
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual((await execRows(sql`select loja_id from vendas where moto_id = ${moto}`)).map(v => v.loja_id), [c.lojaId])
})

for (const [rotulo, p] of Object.entries(PERSONAS)) {
  test(`${rotulo}: reservar, vender, pedir venda, pedir aprovação e ver o preço mínimo de moto do CD recusam com a frase do CD, e nada é gravado`, async () => {
    const c = await novaConta()
    const moto = await novaMoto(c, c.cdId!)
    entrarComo(c, p)
    const recusa = { ok: false, erro: FRASE_CD_SO_MOTO }
    assert.deepEqual(await vendas.registrarReservaAction(reserva(moto)), recusa, 'reservar')
    assert.deepEqual(await vendas.registrarVendaCompletaAction(venda(c, moto)), recusa, 'vender')
    assert.deepEqual(await vendas.criarPedidoVendaAction(moto), recusa, 'pedir venda')
    assert.deepEqual(await vendas.solicitarAprovacaoVendaAction(venda(c, moto, 'transferencia'), '', 'pagamento_sensivel'), recusa, 'pedir aprovação')
    assert.equal(await vendas.buscarPrecoMinimoAction(moto), null, 'preço mínimo')
    assert.deepEqual(await gravadoDaMoto(moto), NADA_GRAVADO)
  })
}

// Isolamento (CLAUDE.md): o tipo da loja só é lido depois da Conta. Quem chama com a moto ou o pedido do CD de outra Conta
// recebe a resposta de id inexistente, e a frase do CD nunca aparece (ela revelaria que o id existe).
test('Conta B com a moto e o pedido de aprovação do CD da Conta A forjados: mesma resposta de id inexistente, nunca a frase do CD, e nada é gravado', async () => {
  const a = await novaConta()
  const b = await novaConta()
  const motoDoCdDeA = await novaMoto(a, a.cdId!)
  const motoComPedidoDeA = await novaMoto(a, a.lojaId)
  entrarComo(a, PERSONAS['vendedor'])
  assert.equal((await vendas.solicitarAprovacaoVendaAction(venda(a, motoComPedidoDeA, 'transferencia'), '', 'pagamento_sensivel')).ok, true)
  await db.execute(sql`update motos set loja_id = ${a.cdId} where id = ${motoComPedidoDeA}`)
  const [{ id: pedidoDeA }] = await execRows(sql`select id from aprovacoes_venda where moto_id = ${motoComPedidoDeA}`)

  const respostas = async (motoId: string) => [
    await vendas.registrarReservaAction(reserva(motoId)),
    await vendas.registrarVendaCompletaAction(venda(b, motoId)),
    await vendas.criarPedidoVendaAction(motoId),
    await vendas.solicitarAprovacaoVendaAction(venda(b, motoId, 'transferencia'), '', 'pagamento_sensivel'),
    await vendas.buscarPrecoMinimoAction(motoId),
  ]
  for (const quem of ['admin_socio', 'aux_adm', 'vendedor']) {
    entrarComo(b, PERSONAS[quem])
    const inexistente = await respostas(randomUUID())
    assert.deepEqual(inexistente.slice(0, 4), Array(4).fill({ ok: false, erro: 'Moto não encontrada' }), `${quem}: o id inexistente`)
    assert.deepEqual(await respostas(motoDoCdDeA), inexistente, `${quem}: moto do CD da Conta A`)
    assert.deepEqual(await vendas.aprovarVendaAction(pedidoDeA), { ok: false, erro: 'Solicitação não encontrada' }, `${quem}: pedido da Conta A`)
  }
  assert.deepEqual(await gravadoDaMoto(motoDoCdDeA), NADA_GRAVADO)
  assert.deepEqual(await gravadoDaMoto(motoComPedidoDeA), { ...NADA_GRAVADO, disponibilidade: 'aguardando_aprovacao', aprovacoes: 1 })
})

async function pedidoDeAprovacao(c: Conta, motoId: string) {
  entrarComo(c, PERSONAS['vendedor'])
  const r = await vendas.solicitarAprovacaoVendaAction(venda(c, motoId, 'transferencia'), '', 'pagamento_sensivel')
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  return (await execRows(sql`select id from aprovacoes_venda where moto_id = ${motoId}`))[0].id as string
}

test('aprovar a venda de moto que segue na loja grava a venda na loja', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c, c.lojaId)
  const pedido = await pedidoDeAprovacao(c, moto)
  entrarComo(c, PERSONAS['admin_socio'])
  const r = await vendas.aprovarVendaAction(pedido)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual((await execRows(sql`select loja_id from vendas where moto_id = ${moto}`)).map(v => v.loja_id), [c.lojaId])
})

test('aprovar a venda de moto que foi para o CD depois do pedido de aprovação recusa com a frase do CD; a venda não é gravada e o pedido segue pendente', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c, c.lojaId)
  const pedido = await pedidoDeAprovacao(c, moto)
  // Forjado: nenhuma ação do app leva a moto com pedido pendente ao CD (D6), mas o banco pode ter uma assim (SQL, script, dado antigo).
  await db.execute(sql`update motos set loja_id = ${c.cdId} where id = ${moto}`)
  entrarComo(c, PERSONAS['admin_socio'])
  assert.deepEqual(await vendas.aprovarVendaAction(pedido), { ok: false, erro: FRASE_CD_SO_MOTO })
  assert.deepEqual(await gravadoDaMoto(moto), { ...NADA_GRAVADO, disponibilidade: 'aguardando_aprovacao', aprovacoes: 1 })
  assert.equal((await execRows(sql`select status from aprovacoes_venda where id = ${pedido}`))[0].status, 'pendente')
})

// A lista do "Criar pedido" da tela Vendas (vendas/page.tsx) é esta consulta.
test('"Criar pedido" lista a moto disponível da loja', async () => {
  const c = await novaConta()
  const daLoja = await novaMoto(c, c.lojaId)
  const { listarMotosParaPedido } = await import('@/lib/queries/vendas')
  assert.deepEqual((await listarMotosParaPedido([c.lojaId])).map(m => m.id), [daLoja])
})

test('"Criar pedido" não lista a moto do CD, mesmo com o CD entre as lojas pedidas', async () => {
  const c = await novaConta()
  const daLoja = await novaMoto(c, c.lojaId)
  await novaMoto(c, c.cdId!)
  const { listarMotosParaPedido } = await import('@/lib/queries/vendas')
  assert.deepEqual((await listarMotosParaPedido([c.lojaId, c.cdId!])).map(m => m.id), [daLoja])
})

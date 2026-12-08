// Teste de banco: a referência ao comprovante do sinal (demandas.comprovantes_sinal) sai na mesma transação que
// encerra a demanda, pelos fluxos de verdade contra o Postgres descartável: venda direta com a demanda vinculada
// (criarVendaTx), reserva que atende a demanda (grava reserva_id e mantém o comprovante), reserva convertida pela
// venda (criarVendaTx e efetivarPedidoTx) e reserva cancelada. Demanda de outra Conta com o id forjado não muda.
// Só a fronteira de fora é simulada: sessão, cookie do grupo ativo, revalidatePath, Kommo e WhatsApp. Nada toca o Storage.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { caminhoDoComprovanteSinal } from '@/lib/comprovante-sinal'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let vendas: typeof import('@/app/(dashboard)/vendas/actions')
let efetivarPedidoTx: typeof import('@/lib/efetivar-pedido')['efetivarPedidoTx']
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
  ;({ efetivarPedidoTx } = await import('@/lib/efetivar-pedido'))
})
afterEach(() => { grupoAtivoNoCookie = null })
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const CPF = '52998224725'
const cliente = { clienteNome: 'Cliente sintético', clienteCpf: CPF, clienteCelular: '35999990224', clienteEmail: 'c@teste.invalid',
  clienteCep: '', clienteLogradouro: '', clienteNumero: '', clienteComplemento: '', clienteBairro: '', clienteCidade: '', clienteEstado: '' }

type Conta = Base & { vendedorId: string; auxId: string; modeloId: string; origemId: string }

// Conta nova por teste: o que o teste lê é só dele.
async function novaConta(): Promise<Conta> {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'CSD224', nome: suf, cnpj: suf })
  const vendedorId = await semearUsuario(db, base, { papel: 'vendedor', comGrupo: true })
  const auxId = await semearUsuario(db, base, { papel: 'aux_adm', comGrupo: true })
  const [origem] = await execRows(sql`insert into origens_venda (grupo_id, nome) values (${base.grupoId}, 'Loja') returning id`)
  return { ...base, vendedorId, auxId, modeloId: await semearModelo(db, 'CSD224 ' + suf), origemId: origem.id as string }
}

const entrarComo = (c: Conta, papel: 'vendedor' | 'aux_adm') => {
  usuario = {
    id: papel === 'vendedor' ? c.vendedorId : c.auxId, nome: `${papel} de teste`, email: `${papel}@teste.invalid`, papel,
    lojaId: c.lojaId, contaId: c.contaId, gruposAcesso: [c.grupoId], gruposAprovacao: [], grupoLiberado: null, aprovaPagamentoSensivel: false,
  }
  grupoAtivoNoCookie = c.grupoId
}

async function novaMoto(c: Conta) {
  const [m] = await execRows(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${'CSD224' + randomUUID()}, ${c.modeloId}, ${c.lojaId}, 'CINZA', '1', 'montada', 'disponivel') returning id`)
  return m.id as string
}

/** Demanda aberta com dois comprovantes do sinal gravados (caminhos sintéticos; o Storage não entra aqui). */
async function demandaComComprovante(c: Conta) {
  const caminhos = [
    caminhoDoComprovanteSinal(c.grupoId, 'application/pdf', randomUUID()),
    caminhoDoComprovanteSinal(c.grupoId, 'image/jpeg', randomUUID()),
  ]
  const [d] = await execRows(sql`insert into demandas (modelo, cor, loja_id, solicitante_id, sinal_recebido, comprovantes_sinal)
    values ('CSD224 modelo', 'PRETA', ${c.lojaId}, ${c.vendedorId}, true, ${sql.param(caminhos)}::text[]) returning id`)
  return { id: d.id as string, caminhos }
}

const demanda = async (id: string) => {
  const [d] = await execRows(sql`select status::text as status, comprovantes_sinal as comprovantes, reserva_id as "reservaId", venda_id as "vendaId"
    from demandas where id = ${id}`)
  return d as { status: string; comprovantes: string[] | null; reservaId: string | null; vendaId: string | null }
}

const ok = (r: { ok: boolean; erro?: string }, onde: string) => assert.equal(r.ok, true, `${onde}: ${r.ok ? '' : r.erro}`)

const vender = (c: Conta, motoId: string, demandaVinculadaId?: string) => vendas.registrarVendaCompletaAction({
  motoId, ...cliente, valorTotal: '1500.00', origemId: c.origemId, pagamentos: [{ tipo: 'pix', valor: 1500 }], demandaVinculadaId,
} as Parameters<typeof vendas.registrarVendaCompletaAction>[0])

const reservar = (motoId: string, demandaVinculadaId?: string) => vendas.registrarReservaAction({
  motoId, ...cliente, valorReserva: '500.00', valorTotalVenda: '1500.00', pagamentos: [{ tipo: 'pix', valor: 500 }],
  dataPrevistaFinalizacao: '2026-12-31', demandaVinculadaId,
} as Parameters<typeof vendas.registrarReservaAction>[0])

const reservaDa = async (motoId: string) =>
  ((await execRows(sql`select id from reservas where moto_id = ${motoId} and status = 'ativa'`))[0]?.id as string | undefined) ?? null

test('venda direta com a demanda vinculada: a demanda vira atendida e os comprovantes saem na mesma gravação', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c)
  const d = await demandaComComprovante(c)
  const outra = await demandaComComprovante(c)
  entrarComo(c, 'vendedor')
  ok(await vender(c, moto, d.id), 'venda')
  const [venda] = await execRows(sql`select id from vendas where moto_id = ${moto}`)
  assert.deepEqual(await demanda(d.id), { status: 'atendida', comprovantes: null, reservaId: null, vendaId: venda.id })
  // A demanda que a venda não vinculou fica como estava.
  assert.deepEqual(await demanda(outra.id), { status: 'aberta', comprovantes: outra.caminhos, reservaId: null, vendaId: null })
})

test('reserva com a demanda vinculada: grava reserva_id e mantém os comprovantes até a venda', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c)
  const d = await demandaComComprovante(c)
  entrarComo(c, 'vendedor')
  ok(await reservar(moto, d.id), 'reserva')
  const reservaId = await reservaDa(moto)
  assert.ok(reservaId)
  assert.deepEqual(await demanda(d.id), { status: 'atendida', comprovantes: d.caminhos, reservaId, vendaId: null })
})

test('venda de outra moto com o id de demanda já atendida por reserva ativa: a demanda guarda comprovantes e reserva_id', async () => {
  const c = await novaConta()
  const motoReservada = await novaMoto(c)
  const outraMoto = await novaMoto(c)
  const d = await demandaComComprovante(c)
  entrarComo(c, 'vendedor')
  ok(await reservar(motoReservada, d.id), 'reserva')
  const reservaId = await reservaDa(motoReservada)
  // Aba velha ou pedido forjado: a venda manda o id da demanda que a reserva já atendeu.
  ok(await vender(c, outraMoto, d.id), 'venda da outra moto')
  assert.deepEqual(await demanda(d.id), { status: 'atendida', comprovantes: d.caminhos, reservaId, vendaId: null })
  assert.equal(await reservaDa(motoReservada), reservaId)
})

test('venda direta converte a reserva (criarVendaTx): os comprovantes da demanda da reserva saem', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c)
  const d = await demandaComComprovante(c)
  entrarComo(c, 'vendedor')
  ok(await reservar(moto, d.id), 'reserva')
  const reservaId = await reservaDa(moto)
  ok(await vender(c, moto), 'venda')
  const [r] = await execRows(sql`select status::text as status from reservas where id = ${reservaId}`)
  assert.equal(r.status, 'convertida')
  assert.deepEqual(await demanda(d.id), { status: 'atendida', comprovantes: null, reservaId, vendaId: null })
})

test('pedido efetivado converte a reserva (efetivarPedidoTx): os comprovantes da demanda da reserva saem', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c)
  const d = await demandaComComprovante(c)
  entrarComo(c, 'vendedor')
  ok(await reservar(moto, d.id), 'reserva')
  const reservaId = await reservaDa(moto)
  const [pedido] = await execRows(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${moto}, ${c.lojaId}, ${c.vendedorId}) returning id`)
  await db.transaction(tx => efetivarPedidoTx(tx, {
    pedidoId: pedido.id as string, lojaId: c.lojaId, efetivadoPor: c.auxId, clienteId: null, clienteNome: cliente.clienteNome,
    clienteCpf: CPF, valor: 1500, formaPagamento: 'pix', origem: { origemId: c.origemId, origemDetalhe: null }, grupoLiberado: null,
  }))
  const [r] = await execRows(sql`select status::text as status from reservas where id = ${reservaId}`)
  assert.equal(r.status, 'convertida')
  assert.deepEqual(await demanda(d.id), { status: 'atendida', comprovantes: null, reservaId, vendaId: null })
})

test('reserva cancelada: os comprovantes da demanda dela saem; os da demanda de outra reserva ficam', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c)
  const motoOutra = await novaMoto(c)
  const d = await demandaComComprovante(c)
  const daOutraReserva = await demandaComComprovante(c)
  entrarComo(c, 'vendedor')
  ok(await reservar(moto, d.id), 'reserva')
  ok(await reservar(motoOutra, daOutraReserva.id), 'outra reserva')
  const reservaId = await reservaDa(moto)
  const outraReservaId = await reservaDa(motoOutra)
  entrarComo(c, 'aux_adm')
  ok(await vendas.cancelarReservaAction(reservaId!, 'cliente desistiu'), 'cancelar reserva')
  assert.deepEqual(await demanda(d.id), { status: 'atendida', comprovantes: null, reservaId, vendaId: null })
  assert.deepEqual(await demanda(daOutraReserva.id),
    { status: 'atendida', comprovantes: daOutraReserva.caminhos, reservaId: outraReservaId, vendaId: null })
})

test('pedido forjado com o id de demanda de outra Conta: na venda e na reserva a demanda dela não muda', async () => {
  const a = await novaConta()
  const b = await novaConta()
  const daB = await demandaComComprovante(b)
  const intacta = { status: 'aberta', comprovantes: daB.caminhos, reservaId: null, vendaId: null }
  entrarComo(a, 'vendedor')

  ok(await vender(a, await novaMoto(a), daB.id), 'venda com id forjado')
  assert.deepEqual(await demanda(daB.id), intacta)

  ok(await reservar(await novaMoto(a), daB.id), 'reserva com id forjado')
  assert.deepEqual(await demanda(daB.id), intacta)
})

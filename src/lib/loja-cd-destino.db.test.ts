// Teste de banco: Postgres descartável. D6 do #631: o CD não vende, então não recebe moto com reserva ativa, pedido de aprovação
// pendente, pedido de venda pendente ou faturada, que a venda dela ficaria no CD. Pedir a transferência, aceitá-la, Editar moto e
// Reatribuir loja recusam o destino CD com a frase da venda em andamento; para uma loja comum nada muda. Só a fronteira de fora é
// simulada: sessão, cookie do grupo ativo, revalidatePath, Kommo e WhatsApp.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { ate, sessaoQueSegura, type SessaoDeCorrida } from '@/test/corrida'
import { nomeDeTeste, semearLoja } from '@/test/semear-conta'
import { PERSONAS, lojaDaMoto, reservaDe, semearContaComCd, semearMotoDisponivel, sessaoDaPersona, vendaDe, type ContaComCd, type Persona } from '@/test/semear-loja-cd'
import { FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD } from '@/lib/loja-cd'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let vendas: typeof import('@/app/(dashboard)/vendas/actions')
let transferencias: typeof import('@/app/(dashboard)/transferencias/actions')
let estoque: typeof import('@/app/(dashboard)/estoque/[id]/actions')
let acoes: typeof import('@/app/(dashboard)/admin/acoes/actions')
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
  estoque = await import('@/app/(dashboard)/estoque/[id]/actions')
  acoes = await import('@/app/(dashboard)/admin/acoes/actions')
})
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const P = 'CD631D'
const novaConta = () => semearContaComCd(db, { prefixo: P })
const novaMoto = (c: ContaComCd, lojaId: string, status?: string) => semearMotoDisponivel(db, c, lojaId, status)

function entrarComo(c: ContaComCd, p: Persona) {
  usuario = sessaoDaPersona(c, p)
  grupoAtivoNoCookie = c.grupoId
}

const ok = (r: { ok: boolean; erro?: string }, onde: string) => assert.equal(r.ok, true, `${onde}: ${r.erro ?? ''}`)

// Os três estados que o D6 barra. Reserva e pedido de aprovação nascem pelas actions de verdade, na loja, como o vendedor faz.
async function motoComReserva(c: ContaComCd) {
  const moto = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['vendedor'])
  ok(await vendas.registrarReservaAction(reservaDe(moto)), 'reservar')
  return moto
}
async function motoComPedidoDeAprovacao(c: ContaComCd) {
  const moto = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['vendedor'])
  ok(await vendas.solicitarAprovacaoVendaAction(vendaDe(c, moto, 'transferencia'), '', 'pagamento_sensivel'), 'pedir aprovação')
  return moto
}
const motoFaturada = (c: ContaComCd) => novaMoto(c, c.lojaId, 'faturada')
// Fica fora de motosQueNaoVaoParaOCd: pedir a transferência para uma loja comum já é recusado pela função do banco quando há pedido de venda pendente.
async function motoComPedidoDeVenda(c: ContaComCd) {
  const moto = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['vendedor'])
  ok(await vendas.criarPedidoVendaAction(moto), 'criar pedido de venda')
  return moto
}

async function motosQueNaoVaoParaOCd(c: ContaComCd) {
  return {
    'com reserva ativa': await motoComReserva(c),
    'com pedido de aprovação pendente': await motoComPedidoDeAprovacao(c),
    'faturada': await motoFaturada(c),
  }
}

const statusDaMoto = async (motoId: string) => (await execRows(sql`select status from motos where id = ${motoId}`))[0].status as string
const transferenciasDaMoto = async (motoId: string) => (await execRows(sql`select status from transferencias where moto_id = ${motoId}`)).map(t => t.status as string)

test('pedir a transferência para o CD: moto com reserva ativa, com pedido de aprovação pendente ou faturada recusa com a frase da venda em andamento e não grava; a livre vai', async () => {
  const c = await novaConta()
  const barradas = await motosQueNaoVaoParaOCd(c)
  const livre = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['admin_socio'])
  for (const [estado, moto] of Object.entries(barradas)) {
    assert.deepEqual(await transferencias.solicitarTransferenciaAction(moto, c.cdId!), { ok: false, erro: FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD }, `moto ${estado}`)
    assert.deepEqual(await transferenciasDaMoto(moto), [], `moto ${estado}: nada gravado`)
  }
  assert.deepEqual(await transferencias.solicitarTransferenciaAction(livre, c.cdId!), { ok: true, dados: undefined })
  assert.deepEqual(await transferenciasDaMoto(livre), ['pendente'])
})

test('pedir a transferência para outra loja comum: moto com reserva, com pedido de aprovação ou faturada segue como sempre', async () => {
  const c = await novaConta()
  const outraLoja = await semearLoja(db, c.grupoId, nomeDeTeste(P, 'Outra', 'Loja'))
  const motos = await motosQueNaoVaoParaOCd(c)
  entrarComo(c, PERSONAS['admin_socio'])
  for (const [estado, moto] of Object.entries(motos)) {
    ok(await transferencias.solicitarTransferenciaAction(moto, outraLoja), `moto ${estado}`)
    assert.deepEqual(await transferenciasDaMoto(moto), ['pendente'], `moto ${estado}`)
  }
})

test('aceitar a transferência para o CD de moto que ganhou reserva depois do pedido recusa com a frase da venda em andamento e deixa a moto na loja; sem reserva, a moto vai ao CD', async () => {
  const c = await novaConta()
  const comReserva = await novaMoto(c, c.lojaId)
  const livre = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['admin_socio'])
  for (const moto of [comReserva, livre]) ok(await transferencias.solicitarTransferenciaAction(moto, c.cdId!), 'pedir a transferência')
  // Nada no app segura a moto enquanto a transferência está pendente: a reserva nasce entre o pedido e o aceite.
  entrarComo(c, PERSONAS['vendedor'])
  ok(await vendas.registrarReservaAction(reservaDe(comReserva)), 'reservar')
  const transferenciaDe = async (moto: string) => (await execRows(sql`select id from transferencias where moto_id = ${moto}`))[0].id as string

  entrarComo(c, PERSONAS['admin_socio'])
  assert.deepEqual(await transferencias.aceitarTransferenciaAction(await transferenciaDe(comReserva)), { ok: false, erro: FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD })
  assert.equal(await lojaDaMoto(db, comReserva), c.lojaId)
  assert.deepEqual(await transferenciasDaMoto(comReserva), ['pendente'])

  ok(await transferencias.aceitarTransferenciaAction(await transferenciaDe(livre)), 'aceitar a transferência')
  assert.equal(await lojaDaMoto(db, livre), c.cdId)
})

test('aceitar a transferência para outra loja comum de moto com reserva segue como sempre', async () => {
  const c = await novaConta()
  const outraLoja = await semearLoja(db, c.grupoId, nomeDeTeste(P, 'Outra', 'Loja'))
  const moto = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['admin_socio'])
  ok(await transferencias.solicitarTransferenciaAction(moto, outraLoja), 'pedir a transferência')
  entrarComo(c, PERSONAS['vendedor'])
  ok(await vendas.registrarReservaAction(reservaDe(moto)), 'reservar')
  entrarComo(c, PERSONAS['admin_socio'])
  const [{ id }] = await execRows(sql`select id from transferencias where moto_id = ${moto}`)
  ok(await transferencias.aceitarTransferenciaAction(id), 'aceitar a transferência')
  assert.equal(await lojaDaMoto(db, moto), outraLoja)
})

// Corrida com a ordem fixada pela fila da linha da moto: uma sessão à parte trava a moto e grava a reserva sem comitar; quem confere o
// destino começa e espera a linha. Só vê a reserva quem confere depois de ter a linha: com a conferência antes da transação ela rodava
// sem ver a reserva e a moto ia ao CD assim que a sessão soltava.
const comReservaSemCommit = async (c: ContaComCd, moto: string, durante: (segura: SessaoDeCorrida) => Promise<void>) => {
  const segura = await sessaoQueSegura(url)
  try {
    await segura.travar('select id from motos where id = $1 for update', [moto])
    await segura.travar(
      `insert into reservas (moto_id, loja_id, vendedor_id, valor_reserva, meio_pagamento, data_prevista_finalizacao) values ($1, $2, $3, 100, 'pix', '2026-12-31')`,
      [moto, c.lojaId, c.usuarioIds[PERSONAS['vendedor'].chave]],
    )
    await durante(segura)
  } finally {
    await segura.fim()
  }
}

test('aceitar a transferência para o CD enquanto outra sessão segura a moto com uma reserva sem commit: o aceite espera, vê a reserva comitada e recusa; a moto fica na loja', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['admin_socio'])
  ok(await transferencias.solicitarTransferenciaAction(moto, c.cdId!), 'pedir a transferência')
  const [{ id: transferenciaId }] = await execRows(sql`select id from transferencias where moto_id = ${moto}`)

  await comReservaSemCommit(c, moto, async segura => {
    const aceite = transferencias.aceitarTransferenciaAction(transferenciaId).then(r => (r.ok ? 'aceitou' : r.erro), (e: Error) => e.message)
    await ate(async () => (await segura.esperandoPor([segura.pid])).length === 1, 'o aceite esperando a linha da moto')
    await segura.soltar()
    assert.equal(await aceite, FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD)
  })
  assert.equal(await lojaDaMoto(db, moto), c.lojaId)
  assert.deepEqual(await transferenciasDaMoto(moto), ['pendente'])
})

test('Editar moto trocando a loja para o CD: moto com reserva ativa, com pedido de aprovação pendente ou faturada recusa com a frase da venda em andamento; a livre vai', async () => {
  const c = await novaConta()
  const barradas = await motosQueNaoVaoParaOCd(c)
  const livre = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['admin_socio'])
  for (const [estado, moto] of Object.entries(barradas)) {
    assert.deepEqual(await estoque.editarMotoAction(moto, { lojaId: c.cdId! }), { ok: false, erro: FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD }, `moto ${estado}`)
    assert.equal(await lojaDaMoto(db, moto), c.lojaId, `moto ${estado}: continua na loja`)
  }
  ok(await estoque.editarMotoAction(livre, { lojaId: c.cdId! }), 'Editar moto')
  assert.equal(await lojaDaMoto(db, livre), c.cdId)
})

test('Editar moto trocando a loja para o CD enquanto outra sessão segura a moto com uma reserva sem commit: a edição espera, vê a reserva comitada e recusa; a moto fica na loja', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['admin_socio'])
  await comReservaSemCommit(c, moto, async segura => {
    const edicao = estoque.editarMotoAction(moto, { lojaId: c.cdId! }).then(r => (r.ok ? 'editou' : r.erro), (e: Error) => e.message)
    await ate(async () => (await segura.esperandoPor([segura.pid])).length === 1, 'a edição esperando a linha da moto')
    await segura.soltar()
    assert.equal(await edicao, FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD)
  })
  assert.equal(await lojaDaMoto(db, moto), c.lojaId)
})

test('Editar moto trocando a loja para o CD: moto com pedido de venda pendente recusa com a frase da venda em andamento e fica na loja; para outra loja comum segue como sempre', async () => {
  const c = await novaConta()
  const outraLoja = await semearLoja(db, c.grupoId, nomeDeTeste(P, 'Outra', 'Loja'))
  const moto = await motoComPedidoDeVenda(c)
  entrarComo(c, PERSONAS['admin_socio'])
  assert.deepEqual(await estoque.editarMotoAction(moto, { lojaId: c.cdId! }), { ok: false, erro: FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD })
  assert.equal(await lojaDaMoto(db, moto), c.lojaId)
  ok(await estoque.editarMotoAction(moto, { lojaId: outraLoja }), 'Editar moto')
  assert.equal(await lojaDaMoto(db, moto), outraLoja)
})

// O Editar moto não aceita o status faturada (valor antigo do enum, fora dos editáveis): com a loja do CD no mesmo envio, o resultado
// é a recusa do status e nada grava. Se faturada virar editável, a regra do CD precisa olhar o status que a edição grava.
test('Editar moto com o status faturada e a loja do CD no mesmo envio recusa o status e não grava nada', async () => {
  const c = await novaConta()
  const moto = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['admin_socio'])
  assert.deepEqual(await estoque.editarMotoAction(moto, { status: 'faturada', lojaId: c.cdId! }), { ok: false, erro: 'Status inválido' })
  assert.equal(await lojaDaMoto(db, moto), c.lojaId)
  assert.equal(await statusDaMoto(moto), 'montada')
})

test('Editar moto trocando a loja para outra loja comum: moto com reserva, com pedido de aprovação ou faturada segue como sempre', async () => {
  const c = await novaConta()
  const outraLoja = await semearLoja(db, c.grupoId, nomeDeTeste(P, 'Outra', 'Loja'))
  const motos = await motosQueNaoVaoParaOCd(c)
  entrarComo(c, PERSONAS['admin_socio'])
  for (const [estado, moto] of Object.entries(motos)) {
    ok(await estoque.editarMotoAction(moto, { lojaId: outraLoja }), `moto ${estado}`)
    assert.equal(await lojaDaMoto(db, moto), outraLoja, `moto ${estado}`)
  }
})

test('Reatribuir a loja de moto faturada para o CD recusa com a frase da venda em andamento; para outra loja comum segue como sempre', async () => {
  const c = await novaConta()
  const outraLoja = await semearLoja(db, c.grupoId, nomeDeTeste(P, 'Outra', 'Loja'))
  const faturada = await motoFaturada(c)
  entrarComo(c, PERSONAS['admin_geral'])
  assert.deepEqual(await acoes.reatribuirLojaMotaAction(faturada, c.cdId!, 'corrigir a loja'), { ok: false, erro: FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD })
  assert.equal(await lojaDaMoto(db, faturada), c.lojaId)
  ok(await acoes.reatribuirLojaMotaAction(faturada, outraLoja, 'corrigir a loja'), 'Reatribuir')
  assert.equal(await lojaDaMoto(db, faturada), outraLoja)
})

// As outras recusas do Reatribuir também voltam como valor, cada uma com a frase de sempre, e a moto não muda.
test('Reatribuir a loja: quem não é admin_geral, moto que não existe, moto que não é faturada e motivo vazio recusam com a frase; a moto fica na loja', async () => {
  const c = await novaConta()
  const outraLoja = await semearLoja(db, c.grupoId, nomeDeTeste(P, 'Outra', 'Loja'))
  const faturada = await motoFaturada(c)
  const montada = await novaMoto(c, c.lojaId)
  entrarComo(c, PERSONAS['admin_socio'])
  assert.deepEqual(await acoes.reatribuirLojaMotaAction(faturada, outraLoja, 'corrigir a loja'), { ok: false, erro: 'Acesso restrito ao Admin Geral' })
  entrarComo(c, PERSONAS['admin_geral'])
  assert.deepEqual(await acoes.reatribuirLojaMotaAction('00000000-0000-4000-8000-000000000631', outraLoja, 'corrigir a loja'), { ok: false, erro: 'Moto não encontrada' })
  assert.deepEqual(await acoes.reatribuirLojaMotaAction(montada, outraLoja, 'corrigir a loja'),
    { ok: false, erro: 'Reatribuição de loja só permitida para motos com status "faturada"' })
  assert.deepEqual(await acoes.reatribuirLojaMotaAction(faturada, outraLoja, ''), { ok: false, erro: 'Observação obrigatória para reatribuição de loja' })
  assert.equal(await lojaDaMoto(db, faturada), c.lojaId)
  assert.equal(await lojaDaMoto(db, montada), c.lojaId)
})

// Isolamento (CLAUDE.md): o destino é conferido na Conta antes de qualquer regra do CD. A moto da Conta B está num estado que o D6
// barraria, para que a frase do CD aparecesse se a regra viesse antes; com o CD da Conta A forjado, vale a recusa de destino de sempre.
test('Conta B com o CD da Conta A forjado como destino: a recusa de destino de sempre, nunca a frase do CD, e nada muda', async () => {
  const a = await novaConta()
  const b = await novaConta()
  const comReservaDeB = await motoComReserva(b)
  const faturadaDeB = await motoFaturada(b)
  const livreDeA = await novaMoto(a, a.lojaId)
  entrarComo(a, PERSONAS['admin_socio'])
  ok(await transferencias.solicitarTransferenciaAction(livreDeA, a.cdId!), 'pedir a transferência da Conta A')
  const [{ id: transferenciaDeA }] = await execRows(sql`select id from transferencias where moto_id = ${livreDeA}`)

  entrarComo(b, PERSONAS['admin_socio'])
  assert.deepEqual(await transferencias.solicitarTransferenciaAction(comReservaDeB, a.cdId!), { ok: false, erro: 'Loja de destino fora do seu grupo' })
  assert.deepEqual(await estoque.editarMotoAction(comReservaDeB, { lojaId: a.cdId! }), { ok: false, erro: 'Loja fora do seu grupo' })
  assert.deepEqual(await transferencias.aceitarTransferenciaAction(transferenciaDeA), { ok: false, erro: 'Transferência não encontrada' })
  entrarComo(b, PERSONAS['admin_geral'])
  assert.deepEqual(await acoes.reatribuirLojaMotaAction(faturadaDeB, a.cdId!, 'x'), { ok: false, erro: 'Loja não encontrada' })

  assert.equal(await lojaDaMoto(db, comReservaDeB), b.lojaId)
  assert.equal(await lojaDaMoto(db, faturadaDeB), b.lojaId)
  assert.deepEqual(await transferenciasDaMoto(comReservaDeB), [])
  assert.deepEqual(await transferenciasDaMoto(livreDeA), ['pendente'])
})

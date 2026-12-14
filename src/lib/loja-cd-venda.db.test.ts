// Teste de banco: Postgres descartável. O CD só recebe, monta e transfere motos (ADR-0030, #631): ninguém reserva, vende,
// pede venda nem pede aprovação de moto do CD, em nenhum papel (admin_geral incluído), pelas Server Actions de verdade.
// O CD é semeado direto (tipo 'cd', sem CNPJ): criar o CD é do #632. Só a fronteira de fora é simulada: sessão, cookie do
// grupo ativo, revalidatePath, Kommo e WhatsApp.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { ate, sessaoQueSegura, type SessaoDeCorrida } from '@/test/corrida'
import { nomeDeTeste, semearLoja } from '@/test/semear-conta'
import { PERSONAS, reservaDe, semearContaComCd, semearMotoDisponivel, sessaoDaPersona, vendaDe, type ContaComCd, type Persona } from '@/test/semear-loja-cd'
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

const novaConta = (opcoes: { comCd?: boolean } = {}) => semearContaComCd(db, { prefixo: 'CD631V', ...opcoes })
const novaMoto = (c: ContaComCd, lojaId: string) => semearMotoDisponivel(db, c, lojaId)

function entrarComo(c: ContaComCd, p: Persona) {
  usuario = sessaoDaPersona(c, p)
  grupoAtivoNoCookie = c.grupoId
}

/** O que as quatro gravações deixam para trás na moto, e a disponibilidade dela. */
const gravadoDaMoto = async (motoId: string) => (await execRows(sql`select m.disponibilidade,
  (select count(*)::int from reservas where moto_id = m.id) as reservas,
  (select count(*)::int from pedidos_venda where moto_id = m.id) as pedidos,
  (select count(*)::int from vendas where moto_id = m.id) as vendas,
  (select count(*)::int from aprovacoes_venda where moto_id = m.id) as aprovacoes
  from motos m where m.id = ${motoId}`))[0]
const NADA_GRAVADO = { disponibilidade: 'disponivel', reservas: 0, pedidos: 0, vendas: 0, aprovacoes: 0 }

// Guarda: a regra decide pelo tipo da loja (D1 = a), então sem CD no grupo nada muda para ninguém.
test('grupo sem CD: reservar, vender, pedir venda, pedir aprovação e ver o preço mínimo seguem como sempre', async () => {
  const c = await novaConta({ comCd: false })
  for (const p of [PERSONAS['vendedor'], PERSONAS['admin_socio']]) {
    entrarComo(c, p)
    const comoNaLoja = async (rotulo: string, acao: (motoId: string) => Promise<{ ok: boolean; erro?: string }>) => {
      const moto = await novaMoto(c, c.lojaId)
      const r = await acao(moto)
      assert.equal(r.ok, true, `${p.papel}, ${rotulo}: ${r.erro ?? ''}`)
    }
    await comoNaLoja('reservar', moto => vendas.registrarReservaAction(reservaDe(moto)))
    await comoNaLoja('vender', moto => vendas.registrarVendaCompletaAction(vendaDe(c, moto)))
    await comoNaLoja('pedir venda', moto => vendas.criarPedidoVendaAction(moto))
    await comoNaLoja('pedir aprovação', moto => vendas.solicitarAprovacaoVendaAction(vendaDe(c, moto, 'transferencia'), '', 'pagamento_sensivel'))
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
  const r = await vendas.registrarVendaCompletaAction(vendaDe(c, moto))
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual((await execRows(sql`select loja_id from vendas where moto_id = ${moto}`)).map(v => v.loja_id), [c.lojaId])
})

for (const [rotulo, p] of Object.entries(PERSONAS)) {
  test(`${rotulo}: reservar, vender, pedir venda e pedir aprovação de moto do CD recusam com a frase do CD, o preço mínimo não sai, e nada é gravado`, async () => {
    const c = await novaConta()
    const moto = await novaMoto(c, c.cdId!)
    entrarComo(c, p)
    const recusa = { ok: false, erro: FRASE_CD_SO_MOTO }
    assert.deepEqual(await vendas.registrarReservaAction(reservaDe(moto)), recusa, 'reservar')
    assert.deepEqual(await vendas.registrarVendaCompletaAction(vendaDe(c, moto)), recusa, 'vender')
    assert.deepEqual(await vendas.criarPedidoVendaAction(moto), recusa, 'pedir venda')
    assert.deepEqual(await vendas.solicitarAprovacaoVendaAction(vendaDe(c, moto, 'transferencia'), '', 'pagamento_sensivel'), recusa, 'pedir aprovação')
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
  assert.equal((await vendas.solicitarAprovacaoVendaAction(vendaDe(a, motoComPedidoDeA, 'transferencia'), '', 'pagamento_sensivel')).ok, true)
  await db.execute(sql`update motos set loja_id = ${a.cdId} where id = ${motoComPedidoDeA}`)
  const [{ id: pedidoDeA }] = await execRows(sql`select id from aprovacoes_venda where moto_id = ${motoComPedidoDeA}`)

  const respostas = async (motoId: string) => [
    await vendas.registrarReservaAction(reservaDe(motoId)),
    await vendas.registrarVendaCompletaAction(vendaDe(b, motoId)),
    await vendas.criarPedidoVendaAction(motoId),
    await vendas.solicitarAprovacaoVendaAction(vendaDe(b, motoId, 'transferencia'), '', 'pagamento_sensivel'),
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

async function pedidoDeAprovacao(c: ContaComCd, motoId: string) {
  entrarComo(c, PERSONAS['vendedor'])
  const r = await vendas.solicitarAprovacaoVendaAction(vendaDe(c, motoId, 'transferencia'), '', 'pagamento_sensivel')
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

// Corrida com a ordem fixada pela fila da linha da moto: `segurar` roda numa sessão à parte, sem comitar, e a gravação (como o
// vendedor) começa depois. Ela lê a moto na loja de origem, espera a linha, que reservar, vender e pedir aprovação travam antes de
// gravar, e só quando a sessão comita vê o que ela fez. Quem grava a loja lida antes da trava grava na loja antiga uma moto que
// já saiu dela (o gatilho da 0260 só olha o loja_id que se grava).
type Resposta = { ok: boolean; erro?: string }
const gravarComAMotoSegurada = async (
  c: ContaComCd,
  segurar: (segura: SessaoDeCorrida, motoId: string) => Promise<unknown>,
  gravar: (c: ContaComCd, motoId: string) => Promise<Resposta>,
) => {
  const moto = await novaMoto(c, c.lojaId)
  const segura = await sessaoQueSegura(url)
  try {
    await segurar(segura, moto)
    entrarComo(c, PERSONAS['vendedor'])
    const gravacao = gravar(c, moto)
    await ate(async () => (await segura.esperandoPor([segura.pid])).length === 1, 'a gravação esperando a linha da moto')
    await segura.soltar()
    return { moto, resposta: await gravacao }
  } finally {
    await segura.fim()
  }
}

// O aceite da transferência para `destinoId` ainda sem commit: a função do banco que o app chama trava a transferência e a moto e muda a loja dela.
const aceiteSemCommit = (c: ContaComCd, destinoId: string) => async (segura: SessaoDeCorrida, motoId: string) => {
  const socio = PERSONAS['admin_socio']
  entrarComo(c, socio)
  assert.deepEqual(await transferencias.solicitarTransferenciaAction(motoId, destinoId), { ok: true, dados: undefined })
  const [{ id: transferenciaId }] = await execRows(sql`select id from transferencias where moto_id = ${motoId}`)
  await segura.travar('select aceitar_transferencia($1::uuid, $2::uuid)', [transferenciaId, c.usuarioIds[socio.chave]])
}

const GRAVADORES: Record<string, (c: ContaComCd, motoId: string) => Promise<Resposta>> = {
  'reservar': (_c, motoId) => vendas.registrarReservaAction(reservaDe(motoId)),
  'vender': (c, motoId) => vendas.registrarVendaCompletaAction(vendaDe(c, motoId)),
  'pedir aprovação': (c, motoId) => vendas.solicitarAprovacaoVendaAction(vendaDe(c, motoId, 'transferencia'), '', 'pagamento_sensivel'),
}
const lojaDaMoto = async (motoId: string) => (await execRows(sql`select loja_id from motos where id = ${motoId}`))[0].loja_id as string

for (const [rotulo, gravar] of Object.entries(GRAVADORES)) {
  test(`${rotulo} enquanto o aceite da transferência para o CD ainda não comitou: espera a linha, vê a moto no CD e recusa com a frase do CD; nada é gravado`, async () => {
    const c = await novaConta()
    const { moto, resposta } = await gravarComAMotoSegurada(c, aceiteSemCommit(c, c.cdId!), gravar)
    assert.deepEqual(resposta, { ok: false, erro: FRASE_CD_SO_MOTO })
    assert.deepEqual(await gravadoDaMoto(moto), NADA_GRAVADO)
    assert.equal(await lojaDaMoto(moto), c.cdId)
  })

  test(`${rotulo} enquanto o aceite da transferência para outra loja comum ainda não comitou: espera a linha, vê a moto na outra loja e recusa; nada é gravado na loja antiga`, async () => {
    const c = await novaConta()
    const outraLoja = await semearLoja(db, c.grupoId, nomeDeTeste('CD631V', 'Outra', 'Loja'))
    const { moto, resposta } = await gravarComAMotoSegurada(c, aceiteSemCommit(c, outraLoja), gravar)
    assert.deepEqual(resposta, { ok: false, erro: 'Moto não encontrada' })
    assert.deepEqual(await gravadoDaMoto(moto), NADA_GRAVADO)
    assert.equal(await lojaDaMoto(moto), outraLoja)
  })
}

// Guarda: esperar a linha não basta para recusar. Se a sessão que a segura só muda a cor e a moto segue na loja, a reserva grava nela.
test('reservar com outra sessão segurando a moto e comitando só a cor: espera a linha e reserva na loja, como sempre', async () => {
  const c = await novaConta()
  const { moto, resposta } = await gravarComAMotoSegurada(
    c, (segura, motoId) => segura.travar(`update motos set cor = 'AZUL' where id = $1`, [motoId]), GRAVADORES['reservar'])
  assert.equal(resposta.ok, true, resposta.erro ?? '')
  assert.equal((await gravadoDaMoto(moto)).reservas, 1)
  assert.equal(await lojaDaMoto(moto), c.lojaId)
})

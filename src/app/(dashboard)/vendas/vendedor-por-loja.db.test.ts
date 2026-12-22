// Teste de banco (#1046): quem o aux_adm, o sócio e o vendedor conseguem pôr como vendedor na venda, na reserva e no pedido
// de aprovação, pelas Server Actions de verdade contra o Postgres descartável. Só a fronteira de fora é simulada: sessão,
// cookie do grupo ativo, revalidatePath, Kommo e WhatsApp. O Galpão Matriz também é apontado para uma loja do teste.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { type Base, cnpjDeTeste, semearContaBase, semearLoja, semearModelo, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let vendas: typeof import('@/app/(dashboard)/vendas/actions')
let buscarMoto: typeof import('@/lib/queries/motos')['buscarMoto']
let usuario: Record<string, unknown> = {}
let grupoAtivoNoCookie: string | null = null
let galpaoDoTeste = ''

const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('next/headers', {
    namedExports: { cookies: async () => ({ get: (n: string) => (n === 'grupoAtivo' && grupoAtivoNoCookie ? { value: grupoAtivoNoCookie } : undefined) }) },
  }),
  mock.module('@/lib/kommo', { namedExports: { virarLeadKommo: async () => ({ resultado: 'sem_lead' }) } }),
  mock.module('@/lib/whatsapp/venda', { namedExports: { notificarVendaWhatsapp: async () => ({ resultado: 'desligado' }) } }),
  // O id do Galpão é fixo e o acesso-registro.db.test.ts o insere: gravar a mesma linha aqui disputaria a chave.
  mock.module('@/lib/loja-galpao', { namedExports: { podeVendedorReservarForaDaLoja: (lojaId: string) => lojaId === galpaoDoTeste } }),
]

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  vendas = await import('@/app/(dashboard)/vendas/actions')
  ;({ buscarMoto } = await import('@/lib/queries/motos'))
})
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const P = 'VPL1046'
const CPF = '52998224725'
const RECUSA = { ok: false, erro: 'Vendedor não encontrado' }

type Mundo = Base & {
  l2: string
  origemId: string
  modeloId: string
  socioId: string
  auxId: string
  vendL1: string
  vendL2: string
  outroVendL2: string
  mecL1: string
  mecExtraL1: string
  cargoL1: string
  inativoL1: string
}

// Conta nova por teste: um grupo com duas lojas (L1, a da base, e L2).
async function novoMundo(): Promise<Mundo> {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: P, nome: suf, cnpj: cnpjDeTeste() })
  const l2 = await semearLoja(db, base.grupoId, `${P} L2 ${suf}`)
  const [origem] = await execRows(sql`insert into origens_venda (grupo_id, nome) values (${base.grupoId}, ${'Origem ' + suf}) returning id`)
  const modeloId = await semearModelo(db, `${P} ${suf}`)
  const pessoa = (papel: string, rotulo: string, lojaId = base.lojaId) =>
    semearUsuario(db, { ...base, lojaId }, { papel, rotulo, comConta: true })
  const socioId = await semearUsuario(db, base, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true, comConta: true })
  await db.execute(sql`update usuarios set aprova_pagamento_sensivel = true where id = ${socioId}`)
  const mecExtraL1 = await pessoa('mecanico', 'mecextra')
  await db.execute(sql`update usuarios set papeis_extras = '{vendedor}' where id = ${mecExtraL1}`)
  const [cargo] = await execRows(sql`insert into cargos (conta_id, nome, papel_base) values (${base.contaId}, ${'Cargo ' + suf}, 'vendedor') returning id`)
  const [cargoL1] = await execRows(sql`insert into usuarios (id, nome, email, papel, cargo_id, loja_id, conta_id)
    values (gen_random_uuid(), 'cargo', ${`cargo-${P}-${suf}@teste.invalid`.toLowerCase()}, 'cargo', ${cargo.id}, ${base.lojaId}, ${base.contaId}) returning id`)
  const inativoL1 = await pessoa('vendedor', 'inativo')
  await db.execute(sql`update usuarios set ativo = false where id = ${inativoL1}`)
  return {
    ...base, l2, origemId: origem.id, modeloId, socioId, mecExtraL1, inativoL1, cargoL1: cargoL1.id,
    auxId: await pessoa('aux_adm', 'aux'),
    vendL1: await pessoa('vendedor', 'vendl1'),
    vendL2: await pessoa('vendedor', 'vendl2', l2),
    outroVendL2: await pessoa('vendedor', 'outrovendl2', l2),
    mecL1: await pessoa('mecanico', 'mec'),
  }
}

function entrarComo(m: Mundo, id: string, papel: string, extra: Record<string, unknown> = {}) {
  const socio = papel === 'admin_socio'
  usuario = {
    id, nome: `${papel} de teste`, email: `${papel}@teste.invalid`, papel, papeisExtras: [], lojaId: socio ? null : m.lojaId,
    contaId: m.contaId, gruposAcesso: [m.grupoId], gruposAprovacao: socio ? [m.grupoId] : [], grupoLiberado: null,
    aprovaPagamentoSensivel: socio, ...extra,
  }
  grupoAtivoNoCookie = m.grupoId
}
const comoAux = (m: Mundo) => entrarComo(m, m.auxId, 'aux_adm')
const comoSocio = (m: Mundo) => entrarComo(m, m.socioId, 'admin_socio')

const ligarOpcao = (grupoId: string, ligada = true) =>
  db.execute(sql`update grupos set aux_adm_vendedor_de_outra_loja = ${ligada} where id = ${grupoId}`)

async function novaMoto(m: Mundo, lojaId = m.lojaId) {
  const [moto] = await execRows(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${P + randomUUID()}, ${m.modeloId}, ${lojaId}, 'CINZA', '1', 'montada', 'disponivel') returning id`)
  return moto.id as string
}

const cliente = {
  clienteNome: 'Cliente sintético', clienteCpf: CPF, clienteCelular: '35999991046', clienteEmail: 'c@teste.invalid', clienteCep: '',
  clienteLogradouro: '', clienteNumero: '', clienteComplemento: '', clienteBairro: '', clienteCidade: '', clienteEstado: '',
}
type Venda = Parameters<typeof vendas.registrarVendaCompletaAction>[0]
const dadosDaVenda = (m: Mundo, motoId: string, vendedorId: string | undefined, tipo: string) =>
  ({ motoId, ...cliente, valorTotal: '1000.00', pagamentos: [{ tipo, valor: 1000 }], origemId: m.origemId, vendedorId }) as Venda

const vender = (m: Mundo, motoId: string, vendedorId?: string) =>
  vendas.registrarVendaCompletaAction(dadosDaVenda(m, motoId, vendedorId, 'dinheiro'))
const pedirAprovacao = (m: Mundo, motoId: string, vendedorId?: string) =>
  vendas.solicitarAprovacaoVendaAction(dadosDaVenda(m, motoId, vendedorId, 'transferencia'), '', 'pagamento_sensivel')
const reservar = (motoId: string, vendedorId?: string) => vendas.registrarReservaAction({
  motoId, ...cliente, vendedorId, valorReserva: '500.00', valorTotalVenda: '1000.00',
  pagamentos: [{ tipo: 'dinheiro', valor: 500 }], dataPrevistaFinalizacao: '2026-12-31',
} as Parameters<typeof vendas.registrarReservaAction>[0])

const vendasDaMoto = async (motoId: string) => (await execRows(sql`select vendedor_id from vendas where moto_id = ${motoId}`)).map(v => v.vendedor_id)
const reservasDaMoto = (motoId: string) => execRows(sql`select vendedor_id, status from reservas where moto_id = ${motoId}`)
const aprovacoesDaMoto = (motoId: string) => execRows(sql`select id, vendedor_id, status from aprovacoes_venda where moto_id = ${motoId}`)
// Tudo o que uma recusa não pode mexer: a moto, a venda, a reserva, a aprovação e o caixa da loja.
const estado = async (m: Mundo, motoId: string) => ({
  moto: (await execRows(sql`select status, disponibilidade from motos where id = ${motoId}`))[0],
  vendas: await vendasDaMoto(motoId),
  reservas: await reservasDaMoto(motoId),
  aprovacoes: await aprovacoesDaMoto(motoId),
  caixa: await execRows(sql`select id from lancamentos_caixa where loja_id = ${m.lojaId}`),
})
const INTOCADA = { moto: { status: 'montada', disponibilidade: 'disponivel' }, vendas: [], reservas: [], aprovacoes: [], caixa: [] }

async function recusaNasTres(m: Mundo, vendedorId: string, quem: string) {
  for (const [caminho, lancar] of Object.entries({ vender, pedirAprovacao })) {
    const motoId = await novaMoto(m)
    assert.deepEqual(await lancar(m, motoId, vendedorId), RECUSA, `${quem}: ${caminho}`)
    assert.deepEqual(await estado(m, motoId), INTOCADA, `${quem}: ${caminho}`)
  }
  const motoId = await novaMoto(m)
  assert.deepEqual(await reservar(motoId, vendedorId), RECUSA, `${quem}: reservar`)
  assert.deepEqual(await estado(m, motoId), INTOCADA, `${quem}: reservar`)
}

/** Vende, reserva e pede aprovação (uma moto para cada) e confere o vendedor gravado nas três. */
async function gravaNasTres(m: Mundo, vendedorId: string | undefined, gravado: string) {
  const [daVenda, daReserva, daAprovacao] = [await novaMoto(m), await novaMoto(m), await novaMoto(m)]
  for (const r of [await vender(m, daVenda, vendedorId), await reservar(daReserva, vendedorId), await pedirAprovacao(m, daAprovacao, vendedorId)]) {
    assert.equal(r.ok, true, r.ok ? '' : r.erro)
  }
  assert.deepEqual(await vendasDaMoto(daVenda), [gravado])
  assert.deepEqual((await reservasDaMoto(daReserva)).map(r => r.vendedor_id), [gravado])
  assert.deepEqual((await aprovacoesDaMoto(daAprovacao)).map(a => a.vendedor_id), [gravado])
}

test('grupo novo nasce com a opção desligada', async () => {
  const m = await novoMundo()
  assert.deepEqual(await execRows(sql`select aux_adm_vendedor_de_outra_loja as opcao from grupos where id = ${m.grupoId}`), [{ opcao: false }])
})

test('aux_adm com a opção desligada: vendedor de outra loja é recusado na venda, na reserva e no pedido de aprovação, e nada muda', async () => {
  const m = await novoMundo()
  comoAux(m)
  await recusaNasTres(m, m.vendL2, 'vendedor de L2')
})

test('aux_adm com a opção desligada: vende, reserva e pede aprovação no nome de um colega da loja e no próprio', async () => {
  const m = await novoMundo()
  comoAux(m)
  await gravaNasTres(m, m.vendL1, m.vendL1)
  await gravaNasTres(m, undefined, m.auxId)
})

test('aux_adm com a opção ligada: grava no nome de vendedor de outra loja do grupo', async () => {
  const m = await novoMundo()
  await ligarOpcao(m.grupoId)
  comoAux(m)
  await gravaNasTres(m, m.vendL2, m.vendL2)
})

test('mecânico e vendedor desativado não entram, nem para o aux_adm nem para o sócio', async () => {
  const m = await novoMundo()
  for (const entrar of [comoAux, comoSocio]) {
    entrar(m)
    await recusaNasTres(m, m.mecL1, 'mecânico')
    await recusaNasTres(m, m.inativoL1, 'desativado')
  }
})

test('papel extra de vendedor e cargo de base vendedor contam', async () => {
  const m = await novoMundo()
  comoAux(m)
  await gravaNasTres(m, m.mecExtraL1, m.mecExtraL1)
  await gravaNasTres(m, m.cargoL1, m.cargoL1)
})

test('sócio sem loja escolhe vendedor de qualquer loja do grupo', async () => {
  const m = await novoMundo()
  comoSocio(m)
  await gravaNasTres(m, m.vendL2, m.vendL2)
})

test('admin_rede em grupo liberado reserva no nome de vendedor de outra loja do grupo', async () => {
  const m = await novoMundo()
  const propria = await novoMundo()
  const { usuarioDaRede } = await import('@/lib/grupos-liberados')
  const redeId = await semearUsuario(db, propria, { papel: 'admin_rede', rotulo: 'rede', comConta: true, semLoja: true })
  usuario = usuarioDaRede({
    id: redeId, nome: 'admin_rede de teste', email: 'rede@teste.invalid', papel: 'admin_rede', lojaId: null, contaId: propria.contaId,
    gruposAcesso: [propria.grupoId], gruposAprovacao: [], aprovaPagamentoSensivel: false,
  }, [{ grupoId: m.grupoId, contaId: m.contaId }], m.grupoId)
  grupoAtivoNoCookie = m.grupoId
  const motoId = await novaMoto(m)
  const r = await reservar(motoId, m.vendL2)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual((await reservasDaMoto(motoId)).map(x => x.vendedor_id), [m.vendL2])
})

/** Moto de L1 com reserva ativa no nome de quem é de outra loja, lançada pelo sócio. */
async function motoReservadaPara(m: Mundo, vendedorId: string) {
  const motoId = await novaMoto(m)
  comoSocio(m)
  const r = await reservar(motoId, vendedorId)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  return motoId
}

test('reserva no nome de vendedor de outra loja: o aux_adm efetiva a venda mantendo o nome', async () => {
  const m = await novoMundo()
  const motoId = await motoReservadaPara(m, m.vendL2)
  comoAux(m)
  const r = await vender(m, motoId, m.vendL2)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual(await vendasDaMoto(motoId), [m.vendL2])
  assert.deepEqual(await reservasDaMoto(motoId), [{ vendedor_id: m.vendL2, status: 'convertida' }])
})

test('a mesma reserva por pedido de aprovação: o pedido e a venda aprovada saem no nome do vendedor da reserva', async () => {
  const m = await novoMundo()
  const motoId = await motoReservadaPara(m, m.vendL2)
  comoAux(m)
  const pedido = await pedirAprovacao(m, motoId, m.vendL2)
  assert.equal(pedido.ok, true, pedido.ok ? '' : pedido.erro)
  const [aprovacao] = await aprovacoesDaMoto(motoId)
  assert.equal(aprovacao.vendedor_id, m.vendL2)
  comoSocio(m)
  const aprovada = await vendas.aprovarVendaAction(aprovacao.id)
  assert.equal(aprovada.ok, true, aprovada.ok ? '' : aprovada.erro)
  assert.deepEqual(await vendasDaMoto(motoId), [m.vendL2])
})

test('a reserva não abre a porta para um terceiro de outra loja', async () => {
  const m = await novoMundo()
  const motoId = await motoReservadaPara(m, m.vendL2)
  comoAux(m)
  assert.deepEqual(await vender(m, motoId, m.outroVendL2), RECUSA)
  assert.deepEqual(await pedirAprovacao(m, motoId, m.outroVendL2), RECUSA)
  assert.deepEqual(await reservasDaMoto(motoId), [{ vendedor_id: m.vendL2, status: 'ativa' }])
  assert.deepEqual(await vendasDaMoto(motoId), [])
  assert.deepEqual(await aprovacoesDaMoto(motoId), [])
})

test('reserva no nome de vendedor desativado depois: o aux_adm efetiva a venda mantendo o nome', async () => {
  const m = await novoMundo()
  const motoId = await motoReservadaPara(m, m.vendL1)
  await db.execute(sql`update usuarios set ativo = false where id = ${m.vendL1}`)
  comoAux(m)
  const r = await vender(m, motoId, m.vendL1)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual(await vendasDaMoto(motoId), [m.vendL1])
})

test('reserva ativa no nome de vendedor de outra Conta: venda e pedido de aprovação são recusados, e nada grava', async () => {
  const a = await novoMundo()
  const b = await novoMundo()
  const motoId = await motoReservadaPara(a, a.vendL1)
  // A action não reserva no nome de outra Conta: a linha é forçada no banco.
  await db.execute(sql`update reservas set vendedor_id = ${b.vendL1} where moto_id = ${motoId}`)
  comoAux(a)
  const antes = await estado(a, motoId)
  assert.deepEqual(await vender(a, motoId, b.vendL1), RECUSA)
  assert.deepEqual(await pedirAprovacao(a, motoId, b.vendL1), RECUSA)
  assert.deepEqual(await estado(a, motoId), antes)
})

test('reserva cancelada não vale: o nome dela volta a ser recusado', async () => {
  const m = await novoMundo()
  const motoId = await motoReservadaPara(m, m.vendL2)
  await db.execute(sql`update reservas set status = 'cancelada' where moto_id = ${motoId}`)
  await db.execute(sql`update motos set disponibilidade = 'disponivel' where id = ${motoId}`)
  comoAux(m)
  assert.deepEqual(await vender(m, motoId, m.vendL2), RECUSA)
  assert.deepEqual(await vendasDaMoto(motoId), [])
})

/** A action não cria a segunda reserva ativa; há moto assim na base, de antes da trava. A mais antiga fica gravada primeiro. */
async function motoComDuasReservas(m: Mundo, daMaisAntiga: string, daMaisNova: string) {
  const motoId = await motoReservadaPara(m, daMaisAntiga)
  await db.execute(sql`insert into reservas (moto_id, loja_id, vendedor_id, valor_reserva, meio_pagamento, data_prevista_finalizacao, criado_em)
    select moto_id, loja_id, ${daMaisNova}, valor_reserva, meio_pagamento, data_prevista_finalizacao, criado_em + interval '1 minute'
    from reservas where moto_id = ${motoId}`)
  return motoId
}

test('moto com duas reservas ativas: vale o vendedor da mais nova, o mesmo que a tela traz', async () => {
  const m = await novoMundo()
  const motoId = await motoComDuasReservas(m, m.outroVendL2, m.vendL2)
  comoAux(m)
  const naTela = await buscarMoto(usuario as Parameters<typeof buscarMoto>[0], motoId)
  assert.equal(naTela?.reservaVendedorId, m.vendL2)
  const r = await vender(m, motoId, m.vendL2)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual(await vendasDaMoto(motoId), [m.vendL2])

  const outra = await motoComDuasReservas(m, m.outroVendL2, m.vendL2)
  comoAux(m)
  assert.deepEqual(await vender(m, outra, m.outroVendL2), RECUSA, 'o da mais antiga')
  assert.deepEqual(await vendasDaMoto(outra), [])
})

test('editar venda de vendedor de outra loja sem trocá-lo segue funcionando para o aux_adm', async () => {
  const m = await novoMundo()
  comoSocio(m)
  const motoId = await novaMoto(m)
  assert.equal((await vender(m, motoId, m.vendL2)).ok, true)
  const [venda] = await execRows(sql`select id from vendas where moto_id = ${motoId}`)
  comoAux(m)
  const r = await vendas.editarVendaAction(venda.id, {
    valor: '1000.00', dataVenda: '2026-12-22', pagamentos: [{ tipo: 'dinheiro', valor: 1000 }], vendedorId: m.vendL2,
    clienteNome: 'Cliente corrigido', clienteCpf: CPF,
  })
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual(await execRows(sql`select vendedor_id, cliente_nome from vendas where id = ${venda.id}`), [{ vendedor_id: m.vendL2, cliente_nome: 'Cliente corrigido' }])
})

test('pedido pendente gravado no nome de vendedor de outra loja é aprovado mesmo com a opção já desligada', async () => {
  const m = await novoMundo()
  await ligarOpcao(m.grupoId)
  comoAux(m)
  const motoId = await novaMoto(m)
  assert.equal((await pedirAprovacao(m, motoId, m.vendL2)).ok, true)
  await ligarOpcao(m.grupoId, false)
  comoSocio(m)
  const [aprovacao] = await aprovacoesDaMoto(motoId)
  const r = await vendas.aprovarVendaAction(aprovacao.id)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual(await vendasDaMoto(motoId), [m.vendL2])
})

test('o vendedor que manda o id de um colega lança no próprio nome', async () => {
  const m = await novoMundo()
  entrarComo(m, m.vendL1, 'vendedor')
  await gravaNasTres(m, m.mecExtraL1, m.vendL1)
})

test('vendedor de outra Conta, id inexistente e id que não é UUID recebem a mesma frase, e nada grava', async () => {
  const a = await novoMundo()
  const b = await novoMundo()
  comoAux(a)
  for (const [quem, id] of Object.entries({ 'outra Conta': b.vendL1, inexistente: randomUUID(), 'não é UUID': 'nao-e-uuid' })) {
    await recusaNasTres(a, id, quem)
  }
})

test('a opção ligada em outra Conta não muda nada no grupo com ela desligada', async () => {
  const a = await novoMundo()
  const b = await novoMundo()
  await ligarOpcao(b.grupoId)
  comoAux(a)
  await recusaNasTres(a, a.vendL2, 'vendedor de L2')
})

test('a lista de vendedoresParaLancar, mais quem lança, é exatamente quem a venda aceita', async () => {
  const m = await novoMundo()
  const outra = await novoMundo()
  const { vendedoresParaLancar } = await import('@/lib/vendedor-do-lancamento')
  const { PAPEIS_VENDE } = await import('@/lib/papeis-vende')
  const candidatos = (x: Mundo) => [x.socioId, x.auxId, x.vendL1, x.vendL2, x.outroVendL2, x.mecL1, x.mecExtraL1, x.cargoL1, x.inativoL1]
  for (const opcao of [false, true]) {
    await ligarOpcao(m.grupoId, opcao)
    for (const entrar of [comoAux, comoSocio]) {
      entrar(m)
      const logado = usuario as { id: string; papel: string; lojaId: string | null }
      const lista = (await vendedoresParaLancar(logado, m.grupoId, PAPEIS_VENDE)).map(p => p.id)
      const aceitos: string[] = []
      for (const id of [...candidatos(m), ...candidatos(outra)]) {
        if ((await vender(m, await novaMoto(m), id)).ok) aceitos.push(id)
      }
      assert.deepEqual(aceitos.sort(), [...new Set([...lista, logado.id])].sort(), `${logado.papel}, opção ${opcao}`)
    }
  }
})

test('aux_adm que também é vendedor, vendendo moto do Galpão: vale quem é da loja dele, não quem é só do Galpão', async () => {
  const m = await novoMundo()
  galpaoDoTeste = await semearLoja(db, m.grupoId, `${P} Galpão ${randomUUID()}`)
  const soDoGalpao = await semearUsuario(db, { ...m, lojaId: galpaoDoTeste }, { papel: 'vendedor', rotulo: 'galpao', comConta: true })
  entrarComo(m, m.auxId, 'aux_adm', { papeisExtras: ['vendedor'] })
  const daRecusa = await novaMoto(m, galpaoDoTeste)
  assert.deepEqual(await vender(m, daRecusa, soDoGalpao), RECUSA)
  assert.deepEqual(await vendasDaMoto(daRecusa), [])
  const aceita = await novaMoto(m, galpaoDoTeste)
  const r = await vender(m, aceita, m.vendL1)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual(await vendasDaMoto(aceita), [m.vendL1])
})

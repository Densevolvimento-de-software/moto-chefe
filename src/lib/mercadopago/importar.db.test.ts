// Teste de banco: importação da maquininha Mercado Pago de um grupo (#51), contra o Postgres descartável.
// Só a API do Mercado Pago (a rede) é simulada, pelo `buscar` injetado; credencial, casamento, gravação e
// estorno rodam de verdade. A importação abre a própria transação, então cada cenário cria as próprias
// Contas e ids de pagamento e só olha o que é dele.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, semearContaBase, semearDoisCnpjs, semearModelo, semearSegundoCnpj, semearUsuario, semearVenda } from '@/test/semear-conta'
import { semearVendaMoto, type Pagamentos } from '@/test/semear-alvos-conciliacao'
import type { PagamentoMp } from './point'
import credito3x from '@/test/mercadopago-sintetico/credito-3x.json'
import creditoEstornado from '@/test/mercadopago-sintetico/credito-estornado.json'
import debito from '@/test/mercadopago-sintetico/debito.json'
import pixFixture from '@/test/mercadopago-sintetico/pix.json'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let mod: typeof import('./importar')
let cifrar: typeof import('@/lib/cripto')['cifrar']
let RecusaUsuario: typeof import('@/lib/resultado-action')['RecusaUsuario']
let ErroMercadoPago: typeof import('./cliente')['ErroMercadoPago']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  mod = await import('./importar')
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ RecusaUsuario } = await import('@/lib/resultado-action'))
  ;({ ErroMercadoPago } = await import('./cliente'))
})
after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// A fixture aprova em 2026-11-10 (Brasília); a venda é do mesmo dia.
const NO_DIA = '2026-11-10 12:00:00-03'

async function semearConta(nome: string, { comCredencial = true } = {}) {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'MPIMP', nome: `${nome} ${suf}`, cnpj: cnpjDeTeste() })
  const usuarioId = await semearUsuario(db, base, { papel: 'aux_adm' })
  const modeloId = await semearModelo(db, 'MPIMP ' + suf)
  const token = `TEST-token-${suf}`
  if (comCredencial) {
    await db.execute(sql`insert into mercadopago_config (grupo_id, token, user_id) values (${base.grupoId}, ${cifrar(token)}, ${'mp-' + suf})`)
  }
  return { ...base, usuarioId, modeloId, token, em: NO_DIA }
}
type Conta = Awaited<ReturnType<typeof semearConta>>

const venda = (c: Conta, pagamentos: Pagamentos) => semearVendaMoto(db, c, pagamentos)
const CREDITO_DA_FIXTURE: Pagamentos = [{ tipo: 'cartao_credito', valor: 900, parcelas: 3 }]

// Ids únicos por cenário: os arquivos do test:db rodam em paralelo no mesmo banco.
const novoId = () => randomInt(2_000_000_000, 2 ** 47)
const pg = (f: unknown, o: Partial<PagamentoMp> = {}): PagamentoMp => ({ ...(f as PagamentoMp), ...o })
const aprovado = (f: unknown, id: number) =>
  pg(f, { id, status: 'approved', status_detail: 'accredited', transaction_amount_refunded: 0, transaction_details: { net_received_amount: 194 } })

const AGORA = new Date('2026-11-12T12:00:00.000Z')
const buscarFixo = (pagamentos: PagamentoMp[]) => async () => pagamentos
const importar = (c: Conta, pagamentos: PagamentoMp[]) =>
  mod.importarMercadoPagoDoGrupo(c.grupoId, { agora: AGORA, buscar: buscarFixo(pagamentos) })

const NADA = { conciliadas: 0, pendentes: 0, duplicadas: 0, estornos: 0, estornosSemLinha: 0, naoTratados: 0, ignorados: 0 }

async function linhasDoGrupo(grupoId: string) {
  return execRows(sql`select nsu, tipo, status, conciliado, venda_id, valor_bruto::float as bruto, valor_liquido::float as liquido
    from conciliacoes_cartao where grupo_id = ${grupoId} and operadora = 'mercadopago' order by nsu`)
}

test('grava o cartão e casa com a venda do grupo, com o token só deste grupo', async () => {
  const a = await semearConta('A')
  await semearConta('B')
  const vendaId = await venda(a, CREDITO_DA_FIXTURE)
  const id = novoId()
  let chamada: { token: string; inicio: Date; fim: Date } | undefined
  const r = await mod.importarMercadoPagoDoGrupo(a.grupoId, {
    agora: AGORA,
    buscar: async (token, p) => { chamada = { token, ...p }; return [pg(credito3x, { id })] },
  })
  assert.deepEqual(r, { ...NADA, conciliadas: 1 })
  assert.equal(chamada?.token, a.token)
  assert.equal(chamada?.fim.toISOString(), AGORA.toISOString())
  assert.equal(chamada?.inicio.toISOString(), '2026-11-05T12:00:00.000Z')
  assert.deepEqual(await linhasDoGrupo(a.grupoId), [
    { nsu: String(id), tipo: 'credito', status: 'aprovado', conciliado: true, venda_id: vendaId, bruto: 900, liquido: 868.5 },
  ])
  const [{ em }] = await execRows(sql`select conciliado_em as em from conciliacoes_cartao where grupo_id = ${a.grupoId}`)
  assert.equal(new Date(String(em)).toISOString(), AGORA.toISOString())
})

test('casa pela autorização quando o valor não bate; a Conta B não acha a venda de A pela mesma autorização', async () => {
  const a = await semearConta('A')
  const b = await semearConta('B')
  // R$ 905 fica fora da tolerância do valor (fixture 900): só a autorização da fixture (123456) liga.
  const vendaId = await venda(a, [{ tipo: 'cartao_credito', valor: 905, parcelas: 3, autorizacao: credito3x.authorization_code }])
  const id = novoId()
  assert.deepEqual(await importar(a, [pg(credito3x, { id })]), { ...NADA, conciliadas: 1 })
  assert.equal((await linhasDoGrupo(a.grupoId))[0].venda_id, vendaId)

  assert.deepEqual(await importar(b, [pg(credito3x, { id })]), { ...NADA, pendentes: 1 })
  assert.equal((await linhasDoGrupo(b.grupoId))[0].venda_id, null)
})

// Código de autorização de 6 caracteres se repete com o tempo: a importação só casa pela autorização na janela do
// valor (±1 dia). Aqui a venda antiga é de 40 dias antes; as bordas da janela são as do casamento por valor.
test('autorização igual numa venda antiga do grupo não casa; a venda do dia com a mesma autorização casa', async () => {
  const a = await semearConta('A')
  const autorizacao = credito3x.authorization_code
  const antiga = await semearVendaMoto(db, { ...a, em: '2026-10-01 12:00:00-03' }, [{ tipo: 'cartao_credito', valor: 905, parcelas: 3, autorizacao }])
  const id = novoId()
  assert.deepEqual(await importar(a, [pg(credito3x, { id })]), { ...NADA, pendentes: 1 })
  assert.equal((await linhasDoGrupo(a.grupoId))[0].venda_id, null)

  const doDia = await venda(a, [{ tipo: 'cartao_credito', valor: 905, parcelas: 3, autorizacao }])
  const outro = novoId()
  assert.deepEqual(await importar(a, [pg(credito3x, { id: outro })]), { ...NADA, conciliadas: 1 })
  const [linha] = await execRows(sql`select venda_id from conciliacoes_cartao where grupo_id = ${a.grupoId} and nsu = ${String(outro)}`)
  assert.equal(linha.venda_id, doDia)
  assert.notEqual(doDia, antiga)
})

test('Pix da maquininha vira linha pix com o valor líquido e casa com o pagamento Pix da venda', async () => {
  const a = await semearConta('A')
  const vendaId = await venda(a, [{ tipo: 'pix', valor: 80 }])
  const id = novoId()
  assert.deepEqual(await importar(a, [pg(pixFixture, { id })]), { ...NADA, conciliadas: 1 })
  assert.deepEqual(await linhasDoGrupo(a.grupoId), [
    { nsu: String(id), tipo: 'pix', status: 'aprovado', conciliado: true, venda_id: vendaId, bruto: 80, liquido: 79.5 },
  ])
})

test('débito às 23h30 de Brasília grava no dia de Brasília, 1 parcela, e casa com o débito da venda', async () => {
  const a = await semearConta('A')
  const vendaId = await venda(a, [{ tipo: 'cartao_debito', valor: 150 }])
  const id = novoId()
  // 02:30Z do dia 11 = 23:30 do dia 10 em Brasília.
  assert.deepEqual(await importar(a, [pg(debito, { id, date_approved: '2026-11-11T02:30:00.000Z' })]), { ...NADA, conciliadas: 1 })
  const [linha] = await execRows(sql`select data_transacao::text as dia, tipo, parcelas, venda_id from conciliacoes_cartao
    where grupo_id = ${a.grupoId} and nsu = ${String(id)}`)
  assert.deepEqual(linha, { dia: '2026-11-10', tipo: 'debito', parcelas: 1, venda_id: vendaId })
})

test('segunda rodada não duplica nem desfaz o vínculo', async () => {
  const a = await semearConta('A')
  await venda(a, CREDITO_DA_FIXTURE)
  const pagamentos = [pg(credito3x, { id: novoId() }), pg(pixFixture, { id: novoId() })]
  await importar(a, pagamentos)
  const antes = await linhasDoGrupo(a.grupoId)
  assert.deepEqual(await importar(a, pagamentos), { ...NADA, duplicadas: 2 })
  assert.deepEqual(await linhasDoGrupo(a.grupoId), antes)
})

test('estorno: a linha fica estornada, não conciliada e ligada à venda, e não conta de novo', async () => {
  const a = await semearConta('A')
  const vendaId = await venda(a, [{ tipo: 'cartao_credito', valor: 200, parcelas: 1 }])
  const id = novoId()
  await importar(a, [aprovado(creditoEstornado, id)])
  assert.equal((await linhasDoGrupo(a.grupoId))[0].conciliado, true)

  // O segundo estorno nunca foi aprovado aqui (aprovado e estornado antes da rodada): não há linha, mas aparece no resumo.
  const estornos = [pg(creditoEstornado, { id }), pg(creditoEstornado, { id: novoId() })]
  assert.deepEqual(await importar(a, estornos), { ...NADA, estornos: 1, estornosSemLinha: 1 })
  const [linha] = await linhasDoGrupo(a.grupoId)
  assert.deepEqual([linha.status, linha.conciliado, linha.venda_id], ['estornado', false, vendaId])
  // Como os outros caminhos que desconciliam (desvincular, apagar venda): sem data de conciliação.
  const [{ em }] = await execRows(sql`select conciliado_em as em from conciliacoes_cartao where grupo_id = ${a.grupoId} and nsu = ${String(id)}`)
  assert.equal(em, null)

  // A linha já estornada não conta de novo como estorno: já estava aqui.
  assert.deepEqual(await importar(a, estornos), { ...NADA, duplicadas: 1, estornosSemLinha: 1 })
})

test('estorno do Pix da maquininha marca a linha pix pela mesma chave', async () => {
  const a = await semearConta('A')
  const vendaId = await venda(a, [{ tipo: 'pix', valor: 80 }])
  const id = novoId()
  await importar(a, [pg(pixFixture, { id })])
  assert.deepEqual(await importar(a, [pg(pixFixture, { id, status: 'refunded', status_detail: 'refunded' })]), { ...NADA, estornos: 1 })
  const [linha] = await linhasDoGrupo(a.grupoId)
  assert.deepEqual([linha.tipo, linha.status, linha.conciliado, linha.venda_id], ['pix', 'estornado', false, vendaId])
})

test('isolamento: Conta B não casa com a venda de A, não estorna a linha de A e o mesmo nsu vira uma linha em cada', async () => {
  const a = await semearConta('A')
  const b = await semearConta('B')
  await venda(a, [{ tipo: 'cartao_credito', valor: 200, parcelas: 1 }])
  const id = novoId()
  await importar(a, [aprovado(creditoEstornado, id)])
  const deA = await linhasDoGrupo(a.grupoId)
  assert.equal(deA[0].conciliado, true)

  assert.deepEqual(await importar(b, [aprovado(creditoEstornado, id)]), { ...NADA, pendentes: 1 })
  const [deB] = await linhasDoGrupo(b.grupoId)
  assert.deepEqual([deB.nsu, deB.venda_id, deB.conciliado], [String(id), null, false])

  await importar(b, [pg(creditoEstornado, { id })])
  assert.deepEqual(await linhasDoGrupo(a.grupoId), deA)
  assert.equal((await linhasDoGrupo(b.grupoId))[0].status, 'estornado')
})

test('grupo sem credencial e grupo inexistente: a mesma frase, sem chamar o Mercado Pago', async () => {
  const semCredencial = await semearConta('A', { comCredencial: false })
  for (const grupoId of [semCredencial.grupoId, randomUUID()]) {
    let chamou = false
    await assert.rejects(
      mod.importarMercadoPagoDoGrupo(grupoId, { agora: AGORA, buscar: async () => { chamou = true; return [] } }),
      (e: unknown) => e instanceof RecusaUsuario && e.message === 'Este grupo não tem credencial do Mercado Pago.',
    )
    assert.equal(chamou, false)
  }
})

test('credencial recusada (401) não grava nada', async () => {
  const a = await semearConta('A')
  await venda(a, CREDITO_DA_FIXTURE)
  await assert.rejects(
    mod.importarMercadoPagoDoGrupo(a.grupoId, {
      agora: AGORA,
      buscar: async () => { throw new ErroMercadoPago('O Mercado Pago recusou a credencial deste grupo (HTTP 401). Peça ao administrador para cadastrá-la de novo em Grupos.', 401) },
    }),
    (e: unknown) => e instanceof ErroMercadoPago && e.status === 401,
  )
  assert.deepEqual(await linhasDoGrupo(a.grupoId), [])
})

test('pré-pago vira crédito e saldo Mercado Pago mantém tipo próprio; sem líquido não grava e link é ignorado', async () => {
  const a = await semearConta('A')
  const idPrePago = novoId()
  const idSaldo = novoId()
  const r = await importar(a, [
    pg(debito, { id: idPrePago, payment_type_id: 'prepaid_card' }),
    pg(debito, { id: idSaldo, payment_type_id: 'account_money', payment_method_id: 'account_money' }),
    pg(pixFixture, { id: novoId(), transaction_details: {} }),
    pg(credito3x, { id: novoId(), point_of_interaction: { type: 'CHECKOUT' } }),
  ])
  assert.deepEqual(r, { ...NADA, pendentes: 2, naoTratados: 1, ignorados: 1 })
  assert.deepEqual((await linhasDoGrupo(a.grupoId)).sort((x, y) => x.nsu.localeCompare(y.nsu)), [
    { nsu: String(idPrePago), tipo: 'credito', status: 'aprovado', conciliado: false, venda_id: null, bruto: 150, liquido: 147.75 },
    { nsu: String(idSaldo), tipo: 'saldo_mp', status: 'aprovado', conciliado: false, venda_id: null, bruto: 150, liquido: 147.75 },
  ].sort((x, y) => x.nsu.localeCompare(y.nsu)))
})

test('grupos da rodada: só os que têm credencial e estão ativos', async () => {
  const comCredencial = await semearConta('A')
  const semCredencial = await semearConta('B', { comCredencial: false })
  const inativo = await semearConta('C')
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  const ids = (await mod.gruposComMercadoPago()).map(g => g.id)
  assert.equal(ids.includes(comCredencial.grupoId), true)
  assert.equal(ids.includes(semCredencial.grupoId), false)
  assert.equal(ids.includes(inativo.grupoId), false)
})

// Faixa da /conciliacao (0197, decisão do Luis): a importação boa grava a hora, as contagens e o detalhe dos não
// tratados na linha da credencial e limpa a falha anterior; o log continua só com motivos e contagens (D2).
test('importação boa guarda hora, contagens e não tratados com motivo, valor e dia, e limpa a falha', async t => {
  const a = await semearConta('A')
  const b = await semearConta('B')
  // Falha de uma rodada que começou antes desta importação: a importação boa apaga.
  await db.execute(sql`update mercadopago_config set ultima_falha_em = '2026-11-11T12:00:00Z', ultima_falha_erro = 'falhou antes' where grupo_id in (${a.grupoId}, ${b.grupoId})`)
  const log = t.mock.method(console, 'info', () => {})
  const r = await importar(a, [
    pg(debito, { id: novoId(), payment_type_id: 'prepaid_card', transaction_amount: 89.9, transaction_details: { net_received_amount: 88.9 } }),
    pg(pixFixture, { id: novoId(), transaction_details: {} }),
  ])
  const [c] = await execRows(sql`select ultima_importacao_em as em, ultimo_resumo as resumo, ultima_falha_em, ultima_falha_erro
    from mercadopago_config where grupo_id = ${a.grupoId}`)
  assert.equal(new Date(String(c.em)).toISOString(), AGORA.toISOString())
  assert.deepEqual(c.resumo, {
    contagens: r,
    naoTratados: [{ motivo: 'sem_liquido', valor: 80, data: '2026-11-10' }],
  })
  assert.deepEqual([c.ultima_falha_em, c.ultima_falha_erro], [null, null])
  // A outra Conta não muda.
  const [deB] = await execRows(sql`select ultimo_resumo, ultima_falha_erro from mercadopago_config where grupo_id = ${b.grupoId}`)
  assert.deepEqual([deB.ultimo_resumo, deB.ultima_falha_erro], [null, 'falhou antes'])
  const escrito = log.mock.calls.map(x => x.arguments.map(String).join(' ')).join('\n')
  assert.equal(escrito.includes('89.9'), false)
  assert.equal(escrito.includes('2026-11-10'), false)
})

test('registrarFalhaMp: hora e frase na linha do grupo, sem mexer no resumo nem em outra Conta', async () => {
  const a = await semearConta('A')
  const b = await semearConta('B')
  await mod.importarMercadoPagoDoGrupo(a.grupoId, { agora: new Date('2026-11-12T11:00:00.000Z'), buscar: buscarFixo([]) })
  const antes = (await execRows(sql`select ultima_importacao_em, ultimo_resumo from mercadopago_config where grupo_id = ${a.grupoId}`))[0]
  await mod.registrarFalhaMp(a.grupoId, 'O Mercado Pago recusou a credencial deste grupo (HTTP 401). Peça ao administrador para cadastrá-la de novo em Grupos.', AGORA)
  const [c] = await execRows(sql`select ultima_importacao_em, ultimo_resumo, ultima_falha_em, ultima_falha_erro from mercadopago_config where grupo_id = ${a.grupoId}`)
  assert.deepEqual([c.ultima_importacao_em, c.ultimo_resumo], [antes.ultima_importacao_em, antes.ultimo_resumo])
  assert.equal(new Date(String(c.ultima_falha_em)).toISOString(), AGORA.toISOString())
  assert.equal(c.ultima_falha_erro, 'O Mercado Pago recusou a credencial deste grupo (HTTP 401). Peça ao administrador para cadastrá-la de novo em Grupos.')
  const [deB] = await execRows(sql`select ultima_falha_em from mercadopago_config where grupo_id = ${b.grupoId}`)
  assert.equal(deB.ultima_falha_em, null)
})

// A faixa lê da linha da credencial só o estado da importação: nunca o token, a conta nem o documento do titular.
test('estado da faixa: nulo sem credencial; com ela, só hora, resumo e falha (sem token nem conta)', async () => {
  const sem = await semearConta('A', { comCredencial: false })
  assert.equal(await mod.estadoDaFaixaMp(sem.grupoId), null)
  const a = await semearConta('B')
  assert.deepEqual(await mod.estadoDaFaixaMp(a.grupoId), { ultimaImportacaoEm: null, resumo: null, falha: null })
  await importar(a, [])
  const depois = new Date(AGORA.getTime() + 60_000)
  await mod.registrarFalhaMp(a.grupoId, 'falhou', depois)
  const estado = await mod.estadoDaFaixaMp(a.grupoId)
  assert.deepEqual(Object.keys(estado!).sort(), ['falha', 'resumo', 'ultimaImportacaoEm'])
  assert.equal(estado!.ultimaImportacaoEm, AGORA.toISOString())
  assert.deepEqual(estado!.falha, { em: depois.toISOString(), erro: 'falhou' })
  assert.equal(JSON.stringify(estado).includes(a.token), false)
})

test('isolamento: a Conta B lê o próprio estado da faixa, sem o resumo nem a falha da A', async () => {
  const a = await semearConta('A')
  const b = await semearConta('B')
  await importar(a, [pg(debito, { id: novoId(), payment_type_id: 'prepaid_card' })])
  await mod.registrarFalhaMp(a.grupoId, 'falha da A', new Date(AGORA.getTime() + 60_000))
  assert.deepEqual(await mod.estadoDaFaixaMp(b.grupoId), { ultimaImportacaoEm: null, resumo: null, falha: null })
  const deA = await mod.estadoDaFaixaMp(a.grupoId)
  assert.equal(deA!.falha?.erro, 'falha da A')
  assert.equal(deA!.resumo?.contagens.pendentes, 1)
  assert.equal(deA!.resumo?.contagens.naoTratados, 0)
})

// Cron lento começa, o botão importa bem e termina antes, o cron falha depois: a falha do cron é mais velha que a
// importação boa e não pode aparecer por cima do resumo mais novo. As duas horas são a do início de cada rodada.
test('falha de uma rodada que começou antes da última importação boa não é gravada; a que começou depois é', async () => {
  const a = await semearConta('A')
  const inicioDoCron = new Date('2026-11-12T11:00:00.000Z')
  await mod.importarMercadoPagoDoGrupo(a.grupoId, { agora: new Date('2026-11-12T11:00:30.000Z'), buscar: buscarFixo([]) })
  await mod.registrarFalhaMp(a.grupoId, 'falha velha', inicioDoCron)
  const falha = async () => (await execRows(sql`select ultima_falha_erro from mercadopago_config where grupo_id = ${a.grupoId}`))[0].ultima_falha_erro
  assert.equal(await falha(), null)
  await mod.registrarFalhaMp(a.grupoId, 'falha nova', new Date('2026-11-12T11:05:00.000Z'))
  assert.equal(await falha(), 'falha nova')
})

// A importação é uma transação só: se um pagamento quebra no meio, nenhuma linha fica, o resumo da última importação
// boa continua o mesmo e a falha é gravada fora da transação desfeita.
test('erro dentro da transação: nenhuma linha, resumo de antes intacto e a falha gravada', async t => {
  t.mock.method(console, 'error', () => {})
  const { resultadoDoGrupo } = await import('./rodada')
  const a = await semearConta('A')
  await mod.importarMercadoPagoDoGrupo(a.grupoId, { agora: new Date('2026-11-12T10:00:00.000Z'), buscar: buscarFixo([]) })
  const antes = (await execRows(sql`select ultima_importacao_em, ultimo_resumo from mercadopago_config where grupo_id = ${a.grupoId}`))[0]
  // O 2º pagamento não cabe em numeric(12,2): o insert dele lança depois de o 1º já ter entrado na transação.
  const pagamentos = [pg(credito3x, { id: novoId() }), pg(credito3x, { id: novoId(), transaction_amount: 1e11, transaction_details: { net_received_amount: 1e11 } })]
  const r = await resultadoDoGrupo({ id: a.grupoId, nome: 'A' }, {
    importar: id => mod.importarMercadoPagoDoGrupo(id, { agora: AGORA, buscar: buscarFixo(pagamentos) }),
  })
  assert.deepEqual(r, { grupo: 'A', ok: false, erro: 'erro interno', fraseNaTela: 'Não deu para importar. Tente de novo em alguns minutos.' })
  assert.deepEqual(await linhasDoGrupo(a.grupoId), [])
  const [depois] = await execRows(sql`select ultima_importacao_em, ultimo_resumo, ultima_falha_erro from mercadopago_config where grupo_id = ${a.grupoId}`)
  assert.deepEqual([depois.ultima_importacao_em, depois.ultimo_resumo], [antes.ultima_importacao_em, antes.ultimo_resumo])
  assert.equal(depois.ultima_falha_erro, 'Não deu para importar. Tente de novo em alguns minutos.')
})

// Mesma régua da falha (hora de início de cada rodada): o que começou antes não cobre o que começou depois.
test('importação boa mais velha não volta a hora e o resumo nem apaga falha mais nova; falha mais velha não cobre a nova', async () => {
  const a = await semearConta('A')
  const em = (min: number) => new Date(Date.UTC(2026, 10, 12, 11, min))
  const estado = async () => (await execRows(sql`select ultima_importacao_em as hora, ultimo_resumo->'contagens'->>'pendentes' as pendentes,
    ultima_falha_erro as falha from mercadopago_config where grupo_id = ${a.grupoId}`))[0]
  await mod.importarMercadoPagoDoGrupo(a.grupoId, { agora: em(10), buscar: buscarFixo([pg(credito3x, { id: novoId() })]) })
  // Rodada que começou às 11:05 e terminou bem depois: não volta a hora nem o resumo.
  await mod.importarMercadoPagoDoGrupo(a.grupoId, { agora: em(5), buscar: buscarFixo([]) })
  let e = await estado()
  assert.deepEqual([new Date(String(e.hora)).toISOString(), e.pendentes], [em(10).toISOString(), '1'])

  await mod.registrarFalhaMp(a.grupoId, 'falha das 11:20', em(20))
  await mod.registrarFalhaMp(a.grupoId, 'falha das 11:15', em(15))
  assert.equal((await estado()).falha, 'falha das 11:20')
  // Importação boa que começou às 11:12 não apaga a falha das 11:20.
  await mod.importarMercadoPagoDoGrupo(a.grupoId, { agora: em(12), buscar: buscarFixo([]) })
  e = await estado()
  assert.equal(e.falha, 'falha das 11:20')
  // A que começou às 11:30 apaga.
  await mod.importarMercadoPagoDoGrupo(a.grupoId, { agora: em(30), buscar: buscarFixo([]) })
  assert.equal((await estado()).falha, null)
})

// Grupo com 2 CNPJs (A é o do cadastro, B entra depois). O titular da credencial é o que o cenário pede: 'A', 'B', de fora ou nulo.
async function semearContaDoisCnpjs(nome: string, titular: 'A' | 'B' | 'fora' | null) {
  const suf = randomUUID()
  const base = await semearDoisCnpjs(db, { prefixo: 'MPIMP', nome: `${nome} ${suf}` })
  const usuarioId = await semearUsuario(db, base, { papel: 'aux_adm' })
  const modeloId = await semearModelo(db, 'MPIMP ' + suf)
  const token = `TEST-token-${suf}`
  const doTitular = titular === 'A' ? base.cnpjA : titular === 'B' ? base.cnpjB : titular === 'fora' ? cnpjDeTeste() : null
  await db.execute(sql`insert into mercadopago_config (grupo_id, token, user_id, titular_documento) values (${base.grupoId}, ${cifrar(token)}, ${'mp-' + suf}, ${doTitular})`)
  return { ...base, usuarioId, modeloId, token, em: NO_DIA }
}

// Venda com a autorização da fixture de crédito (a mesma em A e em B): o que liga a linha é a loja do CNPJ escolhido.
const comAutorizacaoDaFixture = [{ tipo: 'cartao_credito', valor: 900, parcelas: 3, autorizacao: credito3x.authorization_code }] as Pagamentos
const FRASE_NADA_IMPORTADO = 'Nada foi importado: o titular da conta do Mercado Pago não é nenhum dos CNPJs deste grupo.'

// Venda de moto de um CNPJ do grupo (com 2 CNPJs o banco exige o da moto), com a autorização da fixture.
async function vendaDoCnpj(c: { usuarioId: string }, lojaId: string, cnpjId: string) {
  const id = await semearVenda(db, lojaId, c.usuarioId, cnpjId)
  await db.execute(sql`update vendas set valor = 900, data_venda = ${NO_DIA}::timestamptz, pagamentos = ${JSON.stringify(comAutorizacaoDaFixture)}::jsonb where id = ${id}`)
  return id
}

// O titular da credencial (B) escolhe o CNPJ da linha; a venda de A, com a mesma autorização, fica de fora.
test('grupo de 2 CNPJs, titular B: a linha grava o CNPJ B e casa só com a venda da loja B', async () => {
  const c = await semearContaDoisCnpjs('TB', 'B')
  await vendaDoCnpj(c, c.lojaId, c.cnpjAId)
  const vendaB = await vendaDoCnpj(c, c.lojaBId, c.cnpjBId)
  const id = novoId()

  assert.deepEqual(await importar(c, [pg(credito3x, { id })]), { ...NADA, conciliadas: 1 })
  assert.deepEqual(await execRows(sql`select venda_id, cnpj_grupo_id from conciliacoes_cartao where grupo_id = ${c.grupoId} and nsu = ${String(id)}`),
    [{ venda_id: vendaB, cnpj_grupo_id: c.cnpjBId }])
})

// Titular de fora (ou nulo) com 2 CNPJs: nada é chamado na API nem gravado, e a frase diz por quê.
for (const [titular, rotulo] of [['fora', 'de fora'], [null, 'nulo']] as const) {
  test(`grupo de 2 CNPJs com titular ${rotulo}: recusa com a frase, sem chamar o Mercado Pago e sem gravar`, async () => {
    const c = await semearContaDoisCnpjs('TF', titular)
    await db.execute(sql`update mercadopago_config set ultima_importacao_em = ${NO_DIA}::timestamptz, ultimo_resumo = ${JSON.stringify({ contagens: { pendentes: 0 } })}::jsonb where grupo_id = ${c.grupoId}`)
    const [antes] = await execRows(sql`select ultima_importacao_em, ultimo_resumo from mercadopago_config where grupo_id = ${c.grupoId}`)
    let chamadas = 0
    await assert.rejects(
      mod.importarMercadoPagoDoGrupo(c.grupoId, { agora: AGORA, buscar: async () => { chamadas++; return [pg(credito3x, { id: novoId() })] } }),
      { message: FRASE_NADA_IMPORTADO },
    )
    assert.equal(chamadas, 0)
    assert.deepEqual(await linhasDoGrupo(c.grupoId), [])
    const [depois] = await execRows(sql`select ultima_importacao_em, ultimo_resumo from mercadopago_config where grupo_id = ${c.grupoId}`)
    assert.deepEqual(depois, antes)
  })
}

// Guarda: com 1 CNPJ, o titular de fora não muda nada; a linha vai para o único CNPJ do grupo.
test('grupo de 1 CNPJ com titular de fora: a linha grava o único CNPJ e casa com a venda da loja', async () => {
  const a = await semearConta('UM')
  await db.execute(sql`update mercadopago_config set titular_documento = ${cnpjDeTeste()} where grupo_id = ${a.grupoId}`)
  const vendaId = await venda(a, comAutorizacaoDaFixture)
  const id = novoId()

  assert.deepEqual(await importar(a, [pg(credito3x, { id })]), { ...NADA, conciliadas: 1 })
  assert.deepEqual(await execRows(sql`select venda_id, cnpj_grupo_id from conciliacoes_cartao where grupo_id = ${a.grupoId} and nsu = ${String(id)}`),
    [{ venda_id: vendaId, cnpj_grupo_id: await cnpjIdDoGrupo(db, a.grupoId) }])
})

// Troca de titular: o grupo importou com 1 CNPJ (A, titular de fora), ganha o 2º (B) e a credencial passa a ser dele.
// O id do pagamento já gravado em A segue sendo a mesma linha: volta como duplicada, sem linha nova em B, e o estorno marca a de A.
async function trocarTitularParaSegundoCnpj(c: Conta) {
  const cnpjAId = await cnpjIdDoGrupo(db, c.grupoId) // antes de semear o 2º: o helper só serve a grupo de 1 CNPJ
  const cnpjBId = await semearSegundoCnpj(db, c.grupoId)
  await db.execute(sql`update mercadopago_config set titular_documento = ${await cnpjDoId(db, cnpjBId)} where grupo_id = ${c.grupoId}`)
  return { cnpjAId }
}

test('troca de titular para o 2º CNPJ do grupo: o id já gravado no CNPJ A volta como duplicada, sem linha nova no CNPJ B', async () => {
  const c = await semearConta('TT')
  await db.execute(sql`update mercadopago_config set titular_documento = ${cnpjDeTeste()} where grupo_id = ${c.grupoId}`)
  const id = novoId()
  assert.deepEqual(await importar(c, [pg(credito3x, { id })]), { ...NADA, pendentes: 1 })
  const { cnpjAId } = await trocarTitularParaSegundoCnpj(c)

  assert.deepEqual(await importar(c, [pg(credito3x, { id })]), { ...NADA, duplicadas: 1 })
  assert.deepEqual(await execRows(sql`select cnpj_grupo_id from conciliacoes_cartao where grupo_id = ${c.grupoId} and nsu = ${String(id)}`),
    [{ cnpj_grupo_id: cnpjAId }])
})

test('troca de titular para o 2º CNPJ do grupo: o estorno do id gravado no CNPJ A marca a linha de A', async () => {
  const c = await semearConta('TE')
  await db.execute(sql`update mercadopago_config set titular_documento = ${cnpjDeTeste()} where grupo_id = ${c.grupoId}`)
  const vendaId = await venda(c, [{ tipo: 'cartao_credito', valor: 200, parcelas: 1 }])
  const id = novoId()
  assert.deepEqual(await importar(c, [aprovado(creditoEstornado, id)]), { ...NADA, conciliadas: 1 })
  const { cnpjAId } = await trocarTitularParaSegundoCnpj(c)

  assert.deepEqual(await importar(c, [pg(creditoEstornado, { id })]), { ...NADA, estornos: 1 })
  assert.deepEqual(await execRows(sql`select cnpj_grupo_id, status, conciliado, venda_id from conciliacoes_cartao where grupo_id = ${c.grupoId} and nsu = ${String(id)}`),
    [{ cnpj_grupo_id: cnpjAId, status: 'estornado', conciliado: false, venda_id: vendaId }])
})

// Teste de banco (#706): cancelar NF de venda com NF de devolução viva. Postgres descartável; mock só do login, do next/cache e da rede (Nota Gateway).
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, semearContaBase, semearSegundoCnpj, semearUsuario } from '@/test/semear-conta'
import { formatarCpfCnpj } from '@/lib/documento'
import { comDeployDeProducao } from '@/test/deploy-de-producao'
import { capturarErros } from '@/test/capturar-erros'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'a'.repeat(64)
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

const FRASE = 'Esta NF tem NF de devolução: não dá para cancelar'

type Db = typeof import('@/lib/db')
let db: Db['db']
let actions: typeof import('@/app/(dashboard)/vendas/nfe-propria-actions')
let vendasActions: typeof import('@/app/(dashboard)/vendas/actions')
let user: { id: string; papel: string; lojaId: string; contaId: string; gruposAcesso: string[] }
const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => user } })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })
before(async () => {
  ;({ db } = await import('@/lib/db'))
  actions = await import('@/app/(dashboard)/vendas/nfe-propria-actions')
  vendasActions = await import('@/app/(dashboard)/vendas/actions')
})
afterEach(() => mock.restoreAll())
after(async () => {
  authMock.restore()
  cacheMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows
}
const insertId = async (query: ReturnType<typeof sql>) => (await rows<{ id: string }>(query))[0].id

// Fora de transação, porque as actions usam o db: o sufixo aleatório isola as linhas de cada teste.
async function contaComOperador() {
  const suffix = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'CD706', nome: suffix, cnpj: cnpjDeTeste() })
  const id = await semearUsuario(db, base, { papel: 'aux_adm', comConta: true })
  return { ...base, suffix, user: { id, papel: 'aux_adm', lojaId: base.lojaId, contaId: base.contaId, gruposAcesso: [] } }
}

/** Uma venda com NF autorizada (no prazo ou há 3 dias) e, se `devolucoes` vier, as NF de devolução dela. */
async function notaComDevolucoes(
  conta: Awaited<ReturnType<typeof contaComOperador>>,
  ambiente: 'Homologacao' | 'Producao',
  autorizadaHaDias: number,
  devolucoes: string[] = [],
  payload: unknown = {},
) {
  const { cifrar } = await import('@/lib/cripto')
  const cnpjGrupoId = await cnpjIdDoGrupo(db, conta.grupoId)
  await db.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, token, empresa_id, ambiente)
    values (${conta.grupoId}, ${cnpjGrupoId}, ${cifrar('credencial-sintetica')}, ${`empresa-706-${conta.suffix}`}, ${ambiente})
    on conflict (cnpj_grupo_id) do nothing`)
  const sufixo = randomUUID()
  const modeloId = await insertId(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('Teste', ${sufixo}, 'ciclomotor', '1000W', 'Brushless', '45') returning id`)
  const motoId = await insertId(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status)
    values (${sufixo}, ${modeloId}, ${conta.lojaId}, 'PRETA', '1', 'vendida') returning id`)
  const pedidoId = await insertId(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${conta.lojaId}, ${conta.user.id}) returning id`)
  const [venda] = await rows<{ id: string; numero: number }>(sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento)
    values (${pedidoId}, ${motoId}, ${conta.lojaId}, ${conta.user.id}, ${conta.user.id}, 'Comprador sintético', '35281765043', 1000, 'dinheiro') returning id, numero`)
  const notaId = await insertId(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, serie, payload, data_autorizacao)
    values (${venda.id}, ${venda.numero}, ${conta.grupoId}, ${randomUUID()}, ${ambiente}, 'Autorizada', '1234', '1', ${JSON.stringify(payload)}::jsonb,
      now() - make_interval(days => ${autorizadaHaDias})) returning id`)
  for (const status of devolucoes) {
    await db.execute(sql`insert into notas_fiscais_devolucao (nota_original_id, grupo_id, venda_id, venda_numero, cliente_nome, id_externo, ambiente, status, motivo, payload)
      values (${notaId}, ${conta.grupoId}, ${venda.id}, ${venda.numero}, 'Comprador sintético', ${randomUUID()}, ${ambiente}, ${status}, 'devolução do cliente', '{}'::jsonb)`)
  }
  return { notaId, grupoId: conta.grupoId, vendaId: venda.id }
}

/**
 * Nota Gateway simulada. `apagar` é o status do DELETE (200 por padrão) e `consulta` o status que a consulta devolve, ou
 * 'erro' para um 500. Cada chamada entra em `chamadas`. `statusNoDelete` guarda o status da NF no banco no instante do DELETE:
 * é o que prova que a marca saiu antes da Nota Gateway. `deleteRejeita` e `consultaRejeita` simulam a queda de rede (fetch rejeita).
 */
function redeNg() {
  const ng = { chamadas: [] as string[], statusNoDelete: [] as string[], apagar: 200, consulta: 'Cancelada' as string, deleteRejeita: false, consultaRejeita: false }
  mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    ng.chamadas.push(`${init?.method ?? 'GET'} ${String(input)}`)
    if (init?.method === 'DELETE') {
      const idExterno = decodeURIComponent(new URL(String(input)).pathname.split('/').pop() ?? '')
      ng.statusNoDelete.push(...(await rows<{ status: string }>(sql`select status from notas_fiscais_saida where id_externo = ${idExterno}`)).map(l => l.status))
      if (ng.deleteRejeita) throw new TypeError('fetch failed')
      if (ng.apagar >= 400) return Response.json([{ codigo: 'NG0001', mensagem: 'resposta de teste' }], { status: ng.apagar })
      return new Response(null, { status: ng.apagar })
    }
    if (ng.consultaRejeita) throw new TypeError('fetch failed')
    if (ng.consulta === 'erro') return Response.json([{ codigo: 'NG0002', mensagem: 'erro de teste' }], { status: 500 })
    return Response.json({ status: ng.consulta, numero: '1234', serie: '1', dataAutorizacao: '2026-12-07T12:00:00Z' })
  })
  return ng
}

const motivoGravado = (notaId: string) => rows<{ cancelamento_motivo: string | null; status: string }>(
  sql`select cancelamento_motivo, status from notas_fiscais_saida where id = ${notaId}`)

test('NF autorizada no prazo com devolução Autorizada: cancelar recusa com a frase, sem chamar a NG e sem gravar nada (#706 C1)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0, ['Autorizada'])
  user = conta.user
  const ng = redeNg()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'devolvida')
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, FRASE])
  assert.deepEqual(ng.chamadas, [])
  // A recusa devolve a nota marcada, para o cartão trocar o botão pela frase sem recarregar.
  assert.equal(res.ok ? null : res.nota?.devolucaoViva, true)
  assert.deepEqual(await motivoGravado(f.notaId), [{ cancelamento_motivo: null, status: 'Autorizada' }])
})

test('cancelamento extemporâneo com devolução Enviando: a mesma frase, sem chamar a NG (#706 C2)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 3, ['Enviando'])
  user = conta.user
  const ng = redeNg()
  // No deploy de produção, o gate da NG deixa o pedido sair: se a trava falhasse, o DELETE apareceria em `chamadas`. Fora dele, o gate barra antes do fetch e a lista ficaria vazia mesmo sem a trava.
  const res = await comDeployDeProducao(() => actions.cancelarNfeExtemporaneaAction(f.notaId, 'devolvida', 'Contador sintético'))
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, FRASE])
  assert.deepEqual(ng.chamadas, [])
  assert.deepEqual(await motivoGravado(f.notaId), [{ cancelamento_motivo: null, status: 'Autorizada' }])
})

test('devolução viva em qualquer destes status trava o cancelamento da NF (#706 3a)', async () => {
  for (const status of ['Enviando', 'Autorizada', 'CancelamentoNegado']) {
    const conta = await contaComOperador()
    const f = await notaComDevolucoes(conta, 'Homologacao', 0, [status])
    user = conta.user
    const ng = redeNg()
    const res = await actions.cancelarNfePropriaAction(f.notaId, 'devolvida')
    assert.deepEqual([status, res.ok, res.ok ? '' : res.error], [status, false, FRASE])
    assert.deepEqual(ng.chamadas, [], status)
  }
})

test('devolução Negada, Denegada, Cancelada ou Descartada não trava: a NF cancela pela NG (#706 3b)', async () => {
  for (const status of ['Negada', 'Denegada', 'Cancelada', 'Descartada']) {
    const conta = await contaComOperador()
    const f = await notaComDevolucoes(conta, 'Homologacao', 0, [status])
    user = conta.user
    const ng = redeNg()
    const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
    assert.equal(res.ok, true, status)
    assert.ok(ng.chamadas.some(c => c.startsWith('DELETE ')), `${status}: o DELETE da NG sai`)
  }
})

test('cancelamento extemporâneo com devolução Negada cancela normal: a NG recebe o DELETE (#706 3b)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 3, ['Negada'])
  user = conta.user
  const ng = redeNg()
  const res = await comDeployDeProducao(() => actions.cancelarNfeExtemporaneaAction(f.notaId, 'venda desfeita', 'Contador sintético'))
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.ok(ng.chamadas.some(c => c.startsWith('DELETE ')), 'o DELETE da NG sai')
})

test('devolução viva com a NF sem data de autorização: a recusa sai antes de qualquer chamada à NG, nem a consulta (#706 D3)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0, ['Autorizada'])
  await db.execute(sql`update notas_fiscais_saida set data_autorizacao = null where id = ${f.notaId}`)
  user = conta.user
  const ng = redeNg()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'devolvida')
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, FRASE])
  assert.deepEqual(ng.chamadas, [])
})

test('devolução viva de outra Conta não trava a NF desta; a Conta B não cancela a nota da A, nem chama a NG nem grava (#706 C4)', async () => {
  const contaA = await contaComOperador()
  const contaB = await contaComOperador()
  const notaA = await notaComDevolucoes(contaA, 'Homologacao', 0)
  const notaB = await notaComDevolucoes(contaB, 'Homologacao', 0, ['Autorizada'])
  const ng = redeNg()

  user = contaB.user
  assert.deepEqual(await actions.cancelarNfePropriaAction(notaA.notaId, 'venda desfeita'), { ok: false, error: 'Nota não encontrada' })
  const recusaB = await actions.cancelarNfePropriaAction(notaB.notaId, 'venda desfeita')
  assert.deepEqual([recusaB.ok, recusaB.ok ? '' : recusaB.error], [false, FRASE])
  assert.equal(ng.chamadas.length, 0, 'a Conta B não chega à Nota Gateway')
  assert.deepEqual(await motivoGravado(notaA.notaId), [{ cancelamento_motivo: null, status: 'Autorizada' }])
  assert.deepEqual(await motivoGravado(notaB.notaId), [{ cancelamento_motivo: null, status: 'Autorizada' }])

  user = contaA.user
  const res = await actions.cancelarNfePropriaAction(notaA.notaId, 'venda desfeita')
  assert.equal(res.ok, true, 'a devolução da Conta B não trava a NF da Conta A')
  assert.ok(ng.chamadas.some(c => c.startsWith('DELETE ')))
})

test('vendedor não cancela com devolução viva: frase de permissão e nenhuma chamada à NG (#706 9)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0, ['Autorizada'])
  const vendedorId = await semearUsuario(db, conta, { papel: 'vendedor', rotulo: 'vend706' })
  user = { ...conta.user, id: vendedorId, papel: 'vendedor' }
  const ng = redeNg()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'devolvida')
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, 'Sem permissão para cancelar NF de saída'])
  assert.deepEqual(ng.chamadas, [])
})

// Payload mínimo que a devolução aceita (payloadDaVenda): o que a lista precisa saber, sem os dados de uma venda de verdade.
const PAYLOAD_DA_VENDA = { itens: [{ descricao: 'Moto sintética', ncm: '8711', valorUnitario: 1000, quantidade: 1, impostos: { icms: {}, pis: { situacaoTributaria: '49' }, cofins: { situacaoTributaria: '49' } } }], cliente: { nome: 'Comprador sintético' }, pedido: {} }

test('lista da venda: diz se a NF tem os dados da venda, sem mandar o payload à tela (#711 B1)', async () => {
  const conta = await contaComOperador()
  const semDados = await notaComDevolucoes(conta, 'Homologacao', 3, [])
  const comDados = await notaComDevolucoes(conta, 'Homologacao', 3, [], PAYLOAD_DA_VENDA)
  user = conta.user
  const sem = await actions.notasDaVendaAction(semDados.vendaId)
  const com = await actions.notasDaVendaAction(comDados.vendaId)
  assert.equal(sem.ok && sem.notas[0].temDadosDaVenda, false)
  assert.equal(com.ok && com.notas[0].temDadosDaVenda, true)
  assert.equal(com.ok && 'payload' in com.notas[0], false)
})

test('lista da venda: a NF com devolução viva vem marcada; com devolução Negada, não (#706 C5)', async () => {
  const conta = await contaComOperador()
  const comViva = await notaComDevolucoes(conta, 'Homologacao', 0, ['Enviando'])
  const comNegada = await notaComDevolucoes(conta, 'Homologacao', 0, ['Negada'])
  user = conta.user
  const viva = await actions.notasDaVendaAction(comViva.vendaId)
  const negada = await actions.notasDaVendaAction(comNegada.vendaId)
  assert.equal(viva.ok && viva.notas[0].devolucaoViva, true)
  assert.equal(negada.ok && negada.notas[0].devolucaoViva, false)
})

const statusDaNota = (notaId: string) => rows<{ status: string }>(sql`select status from notas_fiscais_saida where id = ${notaId}`).then(l => l[0].status)

test('cancelamento no prazo grava a marca antes do DELETE: a Nota Gateway vê SolicitandoCancelamento e a NF termina Cancelada (#720 C1)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.deepEqual(ng.statusNoDelete, ['SolicitandoCancelamento'])
  assert.equal(ng.chamadas.filter(c => c.startsWith('DELETE ')).length, 1)
  assert.deepEqual(await motivoGravado(f.notaId), [{ cancelamento_motivo: 'venda desfeita', status: 'Cancelada' }])
})

test('cancelamento extemporâneo: a NG vê a marca no DELETE e o contador fica gravado (#720 C1)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 3)
  user = conta.user
  const ng = redeNg()
  const res = await comDeployDeProducao(() => actions.cancelarNfeExtemporaneaAction(f.notaId, 'venda desfeita', 'Contador sintético'))
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.deepEqual(ng.statusNoDelete, ['SolicitandoCancelamento'])
  assert.deepEqual(await rows<{ cancelamento_contador: string | null }>(sql`select cancelamento_contador from notas_fiscais_saida where id = ${f.notaId}`),
    [{ cancelamento_contador: 'Contador sintético' }])
})

test('Nota Gateway recusa o pedido (4xx) e a consulta diz Autorizada: a NF volta a Autorizada e o erro traz o motivo (#720 C3)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  ng.apagar = 400
  ng.consulta = 'Autorizada'
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok, false)
  assert.match(res.ok ? '' : res.error, /^A Nota Gateway não aceitou o pedido/)
  assert.equal(await statusDaNota(f.notaId), 'Autorizada')
})

test('Nota Gateway recusa o pedido (4xx) e a consulta falha: a NF não fica presa em cancelamento (#720 C3)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  ng.apagar = 400
  ng.consulta = 'erro'
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok, false)
  assert.match(res.ok ? '' : res.error, /^A Nota Gateway não aceitou o pedido/)
  assert.equal(await statusDaNota(f.notaId), 'Autorizada')
})

test('Nota Gateway recusa o pedido (4xx) e a consulta mostra SolicitandoCancelamento: a NF fica com o status que a NG mostrou, sem desfazer a marca (#720 A)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  ng.apagar = 400
  ng.consulta = 'SolicitandoCancelamento'
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(await statusDaNota(f.notaId), 'SolicitandoCancelamento')
})

test('falha de rede (5xx) depois da marca e a consulta falha: a NF fica em cancelamento, e a consulta que mostra o cancelamento a resolve (#720 C3)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  ng.apagar = 500
  ng.consulta = 'erro'
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok, false)
  assert.equal(await statusDaNota(f.notaId), 'SolicitandoCancelamento')
  ng.consulta = 'Cancelada'
  const consultada = await actions.consultarNfePropriaAction(f.notaId)
  assert.equal(consultada.ok, true)
  assert.equal(await statusDaNota(f.notaId), 'Cancelada')
})

test('NG diz Autorizada depois de o DELETE falhar: a venda e a moto não são regravadas (#720 efeito na venda)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 0)
  user = conta.user
  const antes = await rows<{ nota: string | null; disp: string | null }>(sql`select v.nota_fiscal_saida as nota, m.disponibilidade as disp from vendas v join motos m on m.id = v.moto_id where v.id = ${f.vendaId}`)
  const ng = redeNg()
  ng.apagar = 500
  ng.consulta = 'Autorizada'
  const res = await comDeployDeProducao(() => actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita'))
  assert.equal(res.ok, false)
  assert.equal(await statusDaNota(f.notaId), 'SolicitandoCancelamento')
  assert.deepEqual(await rows<{ nota: string | null; disp: string | null }>(sql`select v.nota_fiscal_saida as nota, m.disponibilidade as disp from vendas v join motos m on m.id = v.moto_id where v.id = ${f.vendaId}`), antes)
})

test('cancelamento de produção confirmado pela NG desfaz o faturamento da venda, e a NG vê a marca no DELETE (#720 efeito na venda)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 0)
  await db.execute(sql`update vendas set nota_fiscal_saida = '1234' where id = ${f.vendaId}`)
  await db.execute(sql`update motos set disponibilidade = 'vendida' where id = (select moto_id from vendas where id = ${f.vendaId})`)
  user = conta.user
  const ng = redeNg()
  const res = await comDeployDeProducao(() => actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita'))
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.deepEqual(ng.statusNoDelete, ['SolicitandoCancelamento'])
  assert.deepEqual(await rows<{ nota: string | null; disp: string | null }>(sql`select v.nota_fiscal_saida as nota, m.disponibilidade as disp from vendas v join motos m on m.id = v.moto_id where v.id = ${f.vendaId}`),
    [{ nota: null, disp: null }])
})

test('vendedor não cancela no prazo: a frase de permissão, a NF segue Autorizada e nenhum DELETE sai (#720 C1 permissão)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  const vendedorId = await semearUsuario(db, conta, { papel: 'vendedor', rotulo: 'vend720' })
  user = { ...conta.user, id: vendedorId, papel: 'vendedor' }
  const ng = redeNg()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, 'Sem permissão para cancelar NF de saída'])
  assert.equal(await statusDaNota(f.notaId), 'Autorizada')
  assert.deepEqual(ng.chamadas, [])
})

test('cancelar a venda com a NF em cancelamento (marca) é recusado com a orientação, e a venda fica intacta (#720 cenário 13)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 0)
  await db.execute(sql`update notas_fiscais_saida set status = 'SolicitandoCancelamento' where id = ${f.notaId}`)
  user = conta.user
  const res = await vendasActions.cancelarVendaCompletaAction(f.vendaId, 'venda desfeita')
  assert.equal(res.ok, false)
  assert.equal(res.ok ? '' : res.error.startsWith('O cancelamento da NF 1234 está em andamento'), true)
  assert.deepEqual(await rows<{ id: string }>(sql`select id from vendas where id = ${f.vendaId}`), [{ id: f.vendaId }])
})

test('DELETE aceito e o acompanhar vê CancelamentoNegado sem data, sobre Autorizada: a NF sai da marca com o negado, sem o "pedido enviado" (#720 C)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  ng.consulta = 'CancelamentoNegado'
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.ok ? res.nota?.status : '', 'CancelamentoNegado')
  assert.equal(await statusDaNota(f.notaId), 'CancelamentoNegado')
})

test('DELETE aceito e a NG ainda Autorizada depois de acompanhar: a NF fica em cancelamento e a frase não pede "peça de novo" (#720 B2)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  ng.consulta = 'Autorizada'
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, 'Pedido de cancelamento enviado. A NF fica em cancelamento até a consulta confirmar.'])
  assert.equal(ng.chamadas.filter(c => c.startsWith('DELETE ')).length, 1)
  assert.equal(await statusDaNota(f.notaId), 'SolicitandoCancelamento')
})

test('extemporâneo com devolução viva e ambiente divergente: a frase da devolução vem antes da divergência, sem chamar a NG (#706)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 3, ['Autorizada'])
  await db.execute(sql`update notagateway_config set ambiente = 'Homologacao' where grupo_id = ${conta.grupoId}`)
  user = conta.user
  const ng = redeNg()
  const res = await actions.cancelarNfeExtemporaneaAction(f.notaId, 'venda desfeita', 'Contador sintético')
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, FRASE])
  assert.deepEqual(ng.chamadas, [])
})

test('segundo pedido extemporâneo com a NF já em cancelamento: recusa com a frase de em andamento, sem chamar a NG (#720 B)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 3)
  await db.execute(sql`update notas_fiscais_saida set status = 'SolicitandoCancelamento' where id = ${f.notaId}`)
  user = conta.user
  const ng = redeNg()
  // Como deploy de produção: fora dele o gate do ambiente recusa antes da checagem de "em andamento" (#715 item 2).
  const res = await comDeployDeProducao(() => actions.cancelarNfeExtemporaneaAction(f.notaId, 'venda desfeita', 'Contador sintético'))
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, 'O cancelamento desta nota já está em andamento — consulte em instantes'])
  assert.deepEqual(ng.chamadas, [])
})

test('id de nota que não é UUID (pedido forjado) recebe a frase de nota inexistente, sem o SQL do banco na tela (#715 D3)', async () => {
  const conta = await contaComOperador()
  user = conta.user
  const ng = redeNg()
  const res = await actions.cancelarNfePropriaAction('nao-e-um-uuid', 'venda desfeita')
  assert.deepEqual(res, { ok: false, error: 'Nota não encontrada' })
  assert.deepEqual(ng.chamadas, [])
})

const NAO_CONFIRMADO_COM_MARCA = 'Não deu para confirmar o pedido de cancelamento — a NF fica em cancelamento até a consulta confirmar'

test('queda de rede no DELETE (homologação): a tela recebe a orientação sem a causa, e a causa vai ao log (#715 C2)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  ng.deleteRejeita = true
  ng.consulta = 'Autorizada'
  const erros = capturarErros()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok ? '' : res.error, NAO_CONFIRMADO_COM_MARCA)
  assert.ok(erros.some(args => args.includes('fetch failed')), 'a causa da queda vai ao log')
})

const FRASE_FORA_DA_PRODUCAO_ADMIN = 'Fora da produção, a Nota Gateway só roda em homologação: troque o ambiente do grupo em Admin → Notas fiscais'

test('NF de produção fora do deploy de produção: aux_adm recebe a frase de administração, a NF segue Autorizada sem marca e a NG não recebe o DELETE (#715 item 2)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 0)
  user = conta.user
  const ng = redeNg()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, FRASE_FORA_DA_PRODUCAO_ADMIN])
  assert.deepEqual(await motivoGravado(f.notaId), [{ cancelamento_motivo: null, status: 'Autorizada' }])
  assert.equal(ng.chamadas.filter(c => c.startsWith('DELETE ')).length, 0)
})

test('cancelamento extemporâneo de NF de produção fora do deploy de produção: a mesma frase, sem marca e sem DELETE (#715 item 2)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 3)
  user = conta.user
  const ng = redeNg()
  const res = await actions.cancelarNfeExtemporaneaAction(f.notaId, 'venda desfeita', 'Contador sintético')
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, FRASE_FORA_DA_PRODUCAO_ADMIN])
  assert.deepEqual(await motivoGravado(f.notaId), [{ cancelamento_motivo: null, status: 'Autorizada' }])
  assert.equal(ng.chamadas.filter(c => c.startsWith('DELETE ')).length, 0)
})

test('queda de rede no DELETE (extemporâneo, produção): a mesma orientação, sem a causa na tela (#715 C2)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 3)
  user = conta.user
  const ng = redeNg()
  ng.deleteRejeita = true
  ng.consulta = 'Autorizada'
  const erros = capturarErros()
  const res = await comDeployDeProducao(() => actions.cancelarNfeExtemporaneaAction(f.notaId, 'venda desfeita', 'Contador sintético'))
  assert.equal(res.ok ? '' : res.error, NAO_CONFIRMADO_COM_MARCA)
  assert.ok(erros.some(args => args.includes('fetch failed')), 'a causa da queda vai ao log')
})

test('NG responde 500 ao pedido: a frase documentada aparece na tela e a NF fica em cancelamento até a consulta (#715 D1)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  ng.apagar = 500
  ng.consulta = 'erro'
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok, false)
  assert.ok((res.ok ? '' : res.error).startsWith('Não deu para confirmar o pedido de cancelamento (Nota Gateway com erro interno (500)'), JSON.stringify(res))
  assert.equal(await statusDaNota(f.notaId), 'SolicitandoCancelamento')
})

test('grupo sem configuração da NG: a frase de configuração aparece e a NG não é chamada (#715 recusas previstas)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  await db.execute(sql`delete from notagateway_config where grupo_id = ${conta.grupoId}`)
  user = conta.user
  const ng = redeNg()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok ? '' : res.error, `Esta NF é do CNPJ ${formatarCpfCnpj(await cnpjDoId(db, await cnpjIdDoGrupo(db, conta.grupoId)))}, que está sem empresa na Nota Gateway. Peça à administração.`)
  assert.deepEqual(ng.chamadas, [])
})

test('motivo em branco: a frase de motivo, sem chamar a NG (#715 recusas previstas)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  assert.deepEqual(await actions.cancelarNfePropriaAction(f.notaId, '   '), { ok: false, error: 'Informe o motivo do cancelamento' })
  assert.deepEqual(ng.chamadas, [])
})

test('Conta B com id da NF da Conta A e a rede falhando: a frase de nota inexistente, sem chamar a NG (#715 Conta B)', async () => {
  const contaA = await contaComOperador()
  const contaB = await contaComOperador()
  const notaA = await notaComDevolucoes(contaA, 'Homologacao', 0)
  user = contaB.user
  const ng = redeNg()
  ng.deleteRejeita = true
  ng.consultaRejeita = true
  assert.deepEqual(await actions.cancelarNfePropriaAction(notaA.notaId, 'venda desfeita'), { ok: false, error: 'Nota não encontrada' })
  assert.deepEqual(ng.chamadas, [])
})

test('queda de rede na consulta antes do pedido: a tela recebe a frase genérica, a causa vai ao log e a NG não recebe o DELETE (#715 C2)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  await db.execute(sql`update notas_fiscais_saida set data_autorizacao = null where id = ${f.notaId}`)
  user = conta.user
  const ng = redeNg()
  ng.consultaRejeita = true
  const erros = capturarErros()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.deepEqual(res, { ok: false, error: 'Não foi possível concluir. Tente de novo.' })
  assert.equal(ng.chamadas.some(c => c.startsWith('DELETE ')), false)
  assert.ok(erros.some(args => args.includes('fetch failed')), 'a causa da queda vai ao log')
})

test('contador com byte nulo (pedido forjado) no extemporâneo: o banco recusa a gravação, a tela recebe a frase genérica, a causa vai ao log e a NG não recebe o DELETE (#715 C2)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Producao', 3)
  user = conta.user
  const ng = redeNg()
  const erros = capturarErros()
  const res = await comDeployDeProducao(() => actions.cancelarNfeExtemporaneaAction(f.notaId, 'venda desfeita', 'Contador\u0000sintético'))
  assert.deepEqual(res, { ok: false, error: 'Não foi possível concluir. Tente de novo.' })
  assert.equal(ng.chamadas.some(c => c.startsWith('DELETE ')), false)
  assert.ok(erros.some(args => args[0] === '[nf-cancelar]' && String(args[1]).includes('0x00')), JSON.stringify(erros))
})

test('DELETE aceito e a consulta cai na rede: a tela recebe o pedido enviado, a NF fica com a marca e a causa vai ao log (#715 item 1)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  user = conta.user
  const ng = redeNg()
  ng.consultaRejeita = true
  const erros = capturarErros()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.deepEqual([res.ok, res.ok ? '' : res.error], [false, 'Pedido de cancelamento enviado. A NF fica em cancelamento até a consulta confirmar.'])
  assert.equal(ng.chamadas.filter(c => c.startsWith('DELETE ')).length, 1)
  assert.equal(await statusDaNota(f.notaId), 'SolicitandoCancelamento')
  assert.ok(erros.some(args => args.includes('fetch failed')), 'a causa da queda vai ao log')
})

// Preserva a credencial de A para que cada cenário decida se B também terá credencial.
async function notaNoSegundoCnpj(conta: Awaited<ReturnType<typeof contaComOperador>>, notaId: string): Promise<string> {
  const cnpjB = await semearSegundoCnpj(db, conta.grupoId)
  await db.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = ${cnpjB} where id = ${notaId}`)
  return cnpjB
}

test('NF de B com a config de A na linha: cancelar recusa com a frase de configuração, sem gravar a marca e sem chamar a NG (#628 S34, S35)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  const cnpjB = await notaNoSegundoCnpj(conta, f.notaId)
  user = conta.user
  const ng = redeNg()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok ? '' : res.error, `Esta NF é do CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjB))}, que está sem empresa na Nota Gateway. Peça à administração.`)
  assert.deepEqual(await motivoGravado(f.notaId), [{ cancelamento_motivo: null, status: 'Autorizada' }])
  assert.deepEqual(ng.chamadas, [])
})

test('NF de B com os dois CNPJs configurados: o DELETE sai para a empresa de B (#628 S34)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  const cnpjB = await notaNoSegundoCnpj(conta, f.notaId)
  const empresaB = `empresa-706-B-${conta.suffix}`
  await db.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente)
    values (${conta.grupoId}, ${cnpjB}, ${empresaB}, 'Homologacao')`)
  user = conta.user
  const ng = redeNg()
  const res = await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita')
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.deepEqual(ng.chamadas.filter(c => c.startsWith('DELETE ')).map(c => c.includes(`/empresas/${empresaB}/`)), [true])
})

test('NF sem CNPJ gravado num grupo de 2 CNPJs: cancelar recusa com a frase de NF sem CNPJ, sem gravar a marca e sem chamar a NG (#628 item 2)', async () => {
  const conta = await contaComOperador()
  const f = await notaComDevolucoes(conta, 'Homologacao', 0)
  await semearSegundoCnpj(db, conta.grupoId)
  await db.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = null where id = ${f.notaId}`)
  user = conta.user
  const ng = redeNg()
  assert.deepEqual(await actions.cancelarNfePropriaAction(f.notaId, 'venda desfeita'), { ok: false, error: 'Esta nota está sem o CNPJ gravado. Avise a equipe do MOVA.' })
  assert.deepEqual(await motivoGravado(f.notaId), [{ cancelamento_motivo: null, status: 'Autorizada' }])
  assert.deepEqual(ng.chamadas, [])
})

test('Conta B pedindo a consulta da NF da Conta A: "Nota não encontrada", sem chamar a NG (#628 S30)', async () => {
  const contaA = await contaComOperador()
  const contaB = await contaComOperador()
  const notaA = await notaComDevolucoes(contaA, 'Homologacao', 0)
  user = contaB.user
  const ng = redeNg()
  assert.deepEqual(await actions.consultarNfePropriaAction(notaA.notaId), { ok: false, error: 'Nota não encontrada' })
  assert.deepEqual(ng.chamadas, [])
})

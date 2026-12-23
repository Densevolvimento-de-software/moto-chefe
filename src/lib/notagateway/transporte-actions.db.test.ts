import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, nomeDeTeste, semearContaBase, semearGrupo, semearLoja, semearUsuario } from '@/test/semear-conta'
import { RENAVE_COMPLETO_FATURAMENTO_DIRETO } from '@/test/renave-completo'
import { desligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { CHAVE_NF_TRIBUTACAO_EDITAVEL } from '@/lib/liberacao-gradual-lista'
import type { DadosTransporte } from './transporte'
import type { montarNfeVendaMoto } from './payload'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'a'.repeat(64)
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

type Db = typeof import('@/lib/db')
type Payload = ReturnType<typeof montarNfeVendaMoto>
let db: Db['db']
let actions: typeof import('@/app/(dashboard)/vendas/nfe-propria-actions')
let soltarTrava: () => Promise<void>
let user: { id: string; papel: string; lojaId: string; contaId: string; gruposAcesso: string[] }
const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => user } })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })
// Sem cookie de grupo: o sócio com a Conta lê o grupo ativo do cookie, e o teste roda fora de requisição.
const cookiesMock = mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })
before(async () => {
  ;({ db } = await import('@/lib/db'))
  actions = await import('@/app/(dashboard)/vendas/nfe-propria-actions')
  // A emissão lê as chaves nf_ano_revisao e nf_tributacao_editavel, que outros arquivos do test:db gravam: segura a trava e parte de desligadas.
  soltarTrava = await travarChaveDeTeste()
  await desligarLiberacao(db, 'nf_ano_revisao', CHAVE_NF_TRIBUTACAO_EDITAVEL)
})
afterEach(() => mock.restoreAll())
after(async () => {
  authMock.restore()
  cacheMock.restore()
  cookiesMock.restore()
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const renave = RENAVE_COMPLETO_FATURAMENTO_DIRETO
const transport: DadosTransporte = {
  modalidade: 'TransporteProprioPorContaDoDestinatario',
  enderecoEntrega: { tipoPessoaDestinatario: 'F', cpfCnpjDestinatario: '35281765043',
    logradouro: 'Rua Entrega', numero: '20', bairro: 'Centro', cidade: '4106902', uf: 'PR' },
}
const expectedTransport = {
  frete: { modalidade: 'TransporteProprioPorContaDoDestinatario' },
  enderecoEntrega: { tipoPessoaDestinatario: 'F', cpfCnpjDestinatario: '35281765043', pais: null,
    logradouro: 'Rua Entrega', numero: '20', bairro: 'Centro', cidade: '4106902', uf: 'PR' },
}

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows
}
const insertId = async (query: ReturnType<typeof sql>) => (await rows<{ id: string }>(query))[0].id

type OpcoesFixture = { uf?: string; aliquotaInterestadual?: string | null }

async function fixture(rejected = false, rejectedPayload: unknown = {}, categoria = 'ciclomotor', opcoes: OpcoesFixture = {}) {
  const suffix = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'TR650', nome: suffix, cnpj: cnpjDeTeste() })
  const id = await semearUsuario(db, base, { papel: 'aux_adm', comConta: true })
  const accountUser = { id, papel: 'aux_adm', lojaId: base.lojaId, contaId: base.contaId, gruposAcesso: [] }
  const { cifrar } = await import('@/lib/cripto')
  await db.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente)
    values (${base.grupoId}, ${cifrar('credencial-sintetica')}, 'empresa-sintetica-650', 'Homologacao')`)
  // Grupo pronto para emitir: sem o A1 a checagem de faltas (#535, critério 8) recusa antes do que este teste quer provar.
  await db.execute(sql`insert into certificados_digitais (grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
    values (${base.grupoId}, 'x', 'x', '0', 'T', 'MG', now() + interval '30 days')`)
  await db.execute(sql`insert into regras_fiscais_saida (grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
    cfop_interestadual, cst_icms_interestadual, aliquota_icms_interestadual, cst_pis, cst_cofins, class_trib_ibscbs)
    values (${base.grupoId}, 'Venda', '5102', '00', '6102', '00', ${opcoes.aliquotaInterestadual ?? null}, '49', '49', '000001')`)
  const modelId = await insertId(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('Teste', ${suffix}, ${categoria}, '1000W', 'Brushless', '45') returning id`)
  const motoId = await insertId(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status)
    values (${suffix}, ${modelId}, ${base.lojaId}, 'PRETA', '1', 'vendida') returning id`)
  await db.execute(sql`insert into motos_fiscal (moto_id, emitente_cnpj, ncm, x_prod, origem)
    values (${motoId}, '00000000000000', '87116000', 'DESCRICAO LITERAL TESTE', '0')`)
  const orderId = await insertId(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${base.lojaId}, ${id}) returning id`)
  const [sale] = await rows<{ id: string; numero: number }>(sql`insert into vendas
    (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf,
      cliente_logradouro, cliente_numero, cliente_bairro, cliente_cidade, cliente_estado, cliente_cep,
      valor, forma_pagamento, pagamentos, nf_liberada_em)
    values (${orderId}, ${motoId}, ${base.lojaId}, ${id}, ${id}, 'Comprador sintético', '35281765043',
      'Rua Comprador', '10', 'Centro', 'Varginha', ${opcoes.uf ?? 'MG'}, '37000000', 1000, 'dinheiro',
      '[{"tipo":"dinheiro","valor":1000}]'::jsonb, now()) returning id, numero`)
  const externalId = `mova-homolog-${sale.numero}-1`
  const noteId = rejected ? await insertId(sql`insert into notas_fiscais_saida
    (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, serie, motivo_status, payload)
    values (${sale.id}, ${sale.numero}, ${base.grupoId}, ${externalId}, 'Homologacao', 'Negada', '650', '1',
      '478 - UF de entrega ausente', ${JSON.stringify(rejectedPayload)}::jsonb) returning id`) : null
  return { ...base, user: accountUser, motoId, saleId: sale.id, externalId, noteId }
}

function network(f: Awaited<ReturnType<typeof fixture>>) {
  const requests: { method: string; path: string }[] = []
  const payloads: Payload[] = []
  mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://api.notagateway.com.br')
    const path = url.pathname
    const method = init?.method ?? 'GET'
    requests.push({ method, path })
    if (method === 'POST' && path === '/v2/empresas/empresa-sintetica-650/nf-e') {
      payloads.push(JSON.parse(String(init?.body)))
      return new Response(null, { status: 202 })
    }
    if (method === 'GET' && path === '/v2/empresas/empresa-sintetica-650') return Response.json({ endereco: { uf: 'MG' } })
    if (method === 'GET' && path === `/v2/empresas/empresa-sintetica-650/nf-e/${f.externalId}`) {
      if (!payloads.length && !f.noteId) return Response.json([{ codigo: 'NFe0001' }], { status: 400 })
      return Response.json({ status: payloads.length ? 'Autorizada' : 'Negada', numero: '650', serie: '1',
        motivoStatus: payloads.length ? null : '478 - UF de entrega ausente', dataAutorizacao: payloads.length ? '2026-11-04T12:00:00Z' : null })
    }
    throw new Error('Requisição externa não prevista no teste')
  })
  return { requests, payloads }
}

async function snapshot(f: Awaited<ReturnType<typeof fixture>>) {
  return {
    notes: await rows(sql`select id, id_externo, numero, status, payload from notas_fiscais_saida where venda_id = ${f.saleId}`),
    sales: await rows(sql`select cliente_nome, cliente_logradouro, nota_fiscal_saida from vendas where id = ${f.saleId}`),
    renave: await rows(sql`select * from motos_renave where moto_id = ${f.motoId}`),
    fiscal: await rows(sql`select * from motos_fiscal where moto_id = ${f.motoId}`),
  }
}

test('action inicial persiste e serializa modalidade 4 e entrega; homologação não fatura', async () => {
  const f = await fixture()
  user = f.user
  const net = network(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, renave, transport)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(net.payloads.length, 1)
  assert.deepEqual(net.payloads[0].transporte, expectedTransport)
  assert.equal(net.payloads[0].itens[0].veiculoNovo?.tipoOperacao, 'FaturamentoDiretoConsumidorFinal')
  assert.equal(net.payloads[0].cliente.endereco.logradouro, 'Rua Comprador')
  const notes = await rows<{ payload: Payload }>(sql`select payload from notas_fiscais_saida where venda_id = ${f.saleId}`)
  assert.equal(notes.length, 1)
  assert.deepEqual(notes[0].payload, net.payloads[0])
  assert.deepEqual((await snapshot(f)).sales, [{ cliente_nome: 'Comprador sintético', cliente_logradouro: 'Rua Comprador', nota_fiscal_saida: null }])
})

const semUf: DadosTransporte = { ...transport, enderecoEntrega: { ...transport.enderecoEntrega!, uf: '' } }
const numeroDeNotas = async (f: Awaited<ReturnType<typeof fixture>>) => (await snapshot(f)).notes.length

test('transmitir com entrega sem UF: recusa antes de gravar a RENAVE, de criar a nota e de chamar a NG', async () => {
  const f = await fixture()
  user = f.user
  const net = network(f)
  const antes = await snapshot(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, renave, semUf)
  assert.equal(result.ok, false)
  assert.match(result.ok ? '' : result.error, /UF/)
  assert.deepEqual(net.requests, [])
  assert.deepEqual(await snapshot(f), antes)
})

test('transmitir ciclomotor sem nenhum transporte também não chega à NG', async () => {
  const f = await fixture()
  user = f.user
  const net = network(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, renave)
  assert.deepEqual(result, { ok: false, error: 'Selecione a modalidade do frete.' })
  assert.deepEqual(net.requests, [])
  assert.equal(await numeroDeNotas(f), 0)
})

test('salvar e reenviar leva o transporte no mesmo id, na mesma linha e com o mesmo número', async () => {
  const f = await fixture(true)
  user = f.user
  const net = network(f)
  const result = await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '87116000', cest: '' } }, renave, transport)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(net.payloads.map(p => p.transporte), [expectedTransport])
  assert.equal(net.payloads[0].id, f.externalId)
  const notes = (await snapshot(f)).notes as { id: string; id_externo: string; numero: string; payload: Payload }[]
  assert.equal(notes.length, 1)
  assert.equal(notes[0].id, f.noteId)
  assert.equal(notes[0].id_externo, f.externalId)
  assert.equal(notes[0].numero, '650')
  assert.deepEqual(notes[0].payload.transporte, expectedTransport)
})

for (const papel of ['admin_socio', 'aux_adm']) {
  test(`${papel} com loja no cadastro corrige e reenvia a NF recusada de outra loja do grupo (#17)`, async () => {
    const f = await fixture(true)
    const outraLoja = await semearLoja(db, f.grupoId, nomeDeTeste(f.prefixo, f.nome, 'Loja 2'))
    const id = await semearUsuario(db, { ...f, lojaId: outraLoja }, { papel, rotulo: `${papel}-outra-loja`, comConta: true })
    user = { id, papel, lojaId: outraLoja, contaId: f.contaId, gruposAcesso: [] }
    const net = network(f)
    const result = await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '87116000', cest: '0107700' } }, renave, transport)
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(net.payloads.map(p => [p.id, p.itens[0].cest]), [[f.externalId, '0107700']])
  })
}

test('recusa 841: reenviar com o RENAVE editado leva o veículo novo no mesmo id, linha e número (#673)', async () => {
  const f = await fixture(true)
  user = f.user
  const net = network(f)
  const { gravarRenaveDaMoto } = await import('@/lib/renave-da-moto')
  const antigo = { ...renave, tipoCombustivel: '06' }
  assert.deepEqual(await gravarRenaveDaMoto(f.user, f.motoId, antigo, f.user.id), { ok: true })

  const result = await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '87116000', cest: '' } }, { ...renave, tipoCombustivel: '07' }, transport)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(net.payloads.length, 1)
  assert.equal(net.payloads[0].id, f.externalId)
  assert.equal(net.payloads[0].itens[0].veiculoNovo?.tipoCombustivel, '7')
  const notas = (await snapshot(f)).notes as { id: string; id_externo: string; numero: string; payload: Payload }[]
  assert.equal(notas.length, 1)
  assert.equal(notas[0].id, f.noteId)
  assert.equal(notas[0].numero, '650')
  assert.equal(notas[0].payload.itens[0].veiculoNovo?.tipoCombustivel, '7')
  assert.deepEqual(await rows(sql`select tipo_combustivel from motos_renave where moto_id = ${f.motoId}`), [{ tipo_combustivel: '07' }])
})

test('recusa 841: a Conta B reenviando com RENAVE próprio recebe a resposta de moto inexistente e nada muda na Conta A (#673)', async () => {
  const a = await fixture(true)
  const b = await fixture()
  const { gravarRenaveDaMoto } = await import('@/lib/renave-da-moto')
  await gravarRenaveDaMoto(a.user, a.motoId, { ...renave, tipoCombustivel: '06' }, a.user.id)
  user = b.user
  const net = network(a)
  const antes = await snapshot(a)
  const editado = { ...renave, tipoCombustivel: '07', codigoMarcaModelo: '000009' }
  const correcao = { moto: { ncm: '87116000', cest: '' } }
  const daB = await actions.corrigirEReenviarNfAction(a.motoId, correcao, editado, transport)
  assert.deepEqual(daB, await actions.corrigirEReenviarNfAction(randomUUID(), correcao, editado, transport))
  assert.equal(daB.ok, false)
  assert.deepEqual(net.requests, [])
  assert.deepEqual(await snapshot(a), antes)
})

test('salvar e reenviar com entrega sem UF não grava a correção nem muda a nota recusada', async () => {
  const f = await fixture(true)
  user = f.user
  const net = network(f)
  await db.execute(sql`insert into motos_fiscal (moto_id, emitente_cnpj, ncm, x_prod, origem) values (${f.motoId}, 'X', '87116000', 'X', '0') on conflict (moto_id) do update set ncm = '87116000'`)
  const antes = await snapshot(f)
  const result = await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '87119000', cest: '' } }, renave, semUf)
  assert.equal(result.ok, false)
  assert.deepEqual(net.requests, [])
  assert.deepEqual(await snapshot(f), antes)
})

test('Conta B recebe a mesma resposta de moto inexistente e nada é gravado nem enviado para a Conta A', async () => {
  const a = await fixture(true)
  const b = await fixture()
  user = b.user
  const net = network(a)
  const inexistente = randomUUID()
  const antes = await snapshot(a)
  const transmitir = await actions.transmitirNfePropriaAction(a.motoId, renave, transport)
  const corrigir = await actions.corrigirEReenviarNfAction(a.motoId, { moto: { ncm: '87119000', cest: '' } }, renave, transport)
  const previa = await actions.previsualizarNfePropriaAction(a.motoId)
  assert.deepEqual(transmitir, await actions.transmitirNfePropriaAction(inexistente, renave, transport))
  assert.deepEqual(corrigir, await actions.corrigirEReenviarNfAction(inexistente, { moto: { ncm: '87119000', cest: '' } }, renave, transport))
  assert.deepEqual(previa, await actions.previsualizarNfePropriaAction(inexistente))
  assert.equal(transmitir.ok, false)
  assert.deepEqual(net.requests, [])
  assert.deepEqual(await snapshot(a), antes)
})

test('reabrir a recusa devolve o transporte enviado; recusa antiga sem transporte não ganha padrão', async () => {
  const comTransporte = await fixture(true, { transporte: expectedTransport })
  user = comTransporte.user
  network(comTransporte)
  const previa = await actions.previsualizarNfePropriaAction(comTransporte.motoId)
  assert.equal(previa.ok, true, JSON.stringify(previa))
  assert.deepEqual(previa.ok ? previa.transporteAnterior : 'falhou', transport)

  const antiga = await fixture(true)
  user = antiga.user
  network(antiga)
  const antigaPrevia = await actions.previsualizarNfePropriaAction(antiga.motoId)
  assert.equal(antigaPrevia.ok ? antigaPrevia.transporteAnterior : 'falhou', null)
})

test('tpOp diferente de 2 segue emitindo como antes: sem exigir frete e sem transporte no payload', async () => {
  const f = await fixture()
  user = f.user
  const net = network(f)
  const revenda = { ...renave, tipoOperacao: 'VendaConcessionaria' }
  const result = await actions.transmitirNfePropriaAction(f.motoId, revenda)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(net.payloads.length, 1)
  assert.equal('transporte' in net.payloads[0], false)
  assert.equal(net.payloads[0].itens[0].veiculoNovo?.tipoOperacao, 'VendaConcessionaria')
})

test('tpOp diferente de 2 ignora transporte que a tela mande por engano', async () => {
  const f = await fixture()
  user = f.user
  const net = network(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, { ...renave, tipoOperacao: 'VendaConcessionaria' }, transport)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal('transporte' in net.payloads[0], false)
})

async function inserirNota(f: Awaited<ReturnType<typeof fixture>>, o: { idExterno: string; status: string; ambiente?: string; motivo?: string | null; depoisDeSegundos?: number }) {
  const [venda] = await rows<{ numero: number }>(sql`select numero from vendas where id = ${f.saleId}`)
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, motivo_status, payload, criado_em)
    values (${f.saleId}, ${venda.numero}, ${f.grupoId}, ${o.idExterno}, ${o.ambiente ?? 'Homologacao'}, ${o.status}, ${o.motivo ?? null},
      ${JSON.stringify({ transporte: expectedTransport })}::jsonb, now() + make_interval(secs => ${o.depoisDeSegundos ?? 10}))`)
}
const transporteRecuperado = async (f: Awaited<ReturnType<typeof fixture>>) => {
  user = f.user
  network(f)
  const previa = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.equal(previa.ok, true, JSON.stringify(previa))
  return previa.ok ? previa.transporteAnterior : 'falhou'
}

test('recuperar o transporte ignora recusa de outro ambiente', async () => {
  const f = await fixture()
  await inserirNota(f, { idExterno: `mova-prod-${randomUUID()}`, status: 'Negada', ambiente: 'Producao', motivo: '478 - x' })
  assert.equal(await transporteRecuperado(f), null)
})

test('recuperar o transporte ignora recusa antiga quando a última tentativa foi autorizada', async () => {
  const f = await fixture(true, { transporte: expectedTransport })
  await inserirNota(f, { idExterno: `${f.externalId}-b`, status: 'Autorizada' })
  assert.equal(await transporteRecuperado(f), null)
})

test('recuperar o transporte também vale para nota denegada, que abre a mesma tela de recusa', async () => {
  const f = await fixture()
  await inserirNota(f, { idExterno: `mova-homolog-den-1-${randomUUID()}`, status: 'Denegada', motivo: '302 - destinatário irregular' })
  assert.deepEqual(await transporteRecuperado(f), transport)
})

test('código IBGE com 6 dígitos ou com letra bloqueia na action, sem NG e sem gravar', async () => {
  for (const cidade of ['410690', '41069O2']) {
    const f = await fixture()
    user = f.user
    const net = network(f)
    const antes = await snapshot(f)
    const result = await actions.transmitirNfePropriaAction(f.motoId, renave, { ...transport, enderecoEntrega: { ...transport.enderecoEntrega!, cidade } })
    assert.deepEqual(result, { ok: false, error: 'Código IBGE do município deve ter 7 dígitos.' })
    assert.deepEqual(net.requests, [])
    assert.deepEqual(await snapshot(f), antes)
  }
})

test('tipo de pessoa incoerente vindo da tela é corrigido pelo documento antes de ir à NG', async () => {
  const f = await fixture()
  user = f.user
  const net = network(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, renave, { ...transport, enderecoEntrega: { ...transport.enderecoEntrega!, tipoPessoaDestinatario: 'J' } })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(net.payloads[0].transporte?.enderecoEntrega.tipoPessoaDestinatario, 'F')
})

// #849: observação editada na prévia. Autopropelido: a regra vale também sem RENAVE.
const EDITADA = 'GARANTIA DE 6 MESES PELA LOJA\nChassi conferido na entrega'
const previaOk = async (motoId: string) => {
  const p = await actions.previsualizarNfePropriaAction(motoId)
  assert.equal(p.ok, true, JSON.stringify(p))
  return p as Extract<typeof p, { ok: true }>
}

test('observação editada vai aparada no payload enviado e gravado; o padrão das próximas notas não muda (#849)', async () => {
  const f = await fixture(false, {}, 'autopropelido')
  user = f.user
  const net = network(f)
  const padrao = (await previaOk(f.motoId)).resumo!.observacao
  const result = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, `  ${EDITADA}  `)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(net.payloads[0].informacoesAdicionais, EDITADA)
  const notes = (await snapshot(f)).notes as { payload: Payload }[]
  assert.equal(notes[0].payload.informacoesAdicionais, EDITADA)
  assert.equal((await previaOk(f.motoId)).resumo!.observacao, padrao)
})

test('observação vazia sai com o texto padrão (#849)', async () => {
  const f = await fixture(false, {}, 'autopropelido')
  user = f.user
  const net = network(f)
  const padrao = (await previaOk(f.motoId)).resumo!.observacao
  const result = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, '   ')
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(net.payloads[0].informacoesAdicionais, padrao)
})

test('observação acima de 4.500 caracteres: recusa sem gravar RENAVE, sem criar nota e sem chamar a NG (#849)', async () => {
  const f = await fixture()
  user = f.user
  const net = network(f)
  const antes = await snapshot(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, renave, transport, 'x'.repeat(4501))
  assert.equal(result.ok, false)
  assert.match(result.ok ? '' : result.error, /4\.500 caracteres/)
  assert.deepEqual(net.requests, [])
  assert.deepEqual(await snapshot(f), antes)
})

test('salvar e reenviar com observação acima do limite não grava a correção nem muda a nota recusada (#849)', async () => {
  const f = await fixture(true, {}, 'autopropelido')
  user = f.user
  const net = network(f)
  const antes = await snapshot(f)
  const result = await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '87119000', cest: '' } }, null, undefined, 'x'.repeat(4501))
  assert.equal(result.ok, false)
  assert.deepEqual(net.requests, [])
  assert.deepEqual(await snapshot(f), antes)
})

test('recusa com observação editada: a prévia devolve o texto e o reenvio o leva no mesmo id e linha (#849)', async () => {
  const f = await fixture(true, { informacoesAdicionais: EDITADA }, 'autopropelido')
  user = f.user
  const net = network(f)
  const previa = await previaOk(f.motoId)
  assert.equal(previa.observacaoAnterior, EDITADA)
  assert.equal(previa.transporteAnterior, null)
  const result = await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '87116000', cest: '' } }, null, undefined, previa.observacaoAnterior)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(net.payloads[0].id, f.externalId)
  assert.equal(net.payloads[0].informacoesAdicionais, EDITADA)
  const notes = (await snapshot(f)).notes as { id: string; payload: Payload }[]
  assert.deepEqual(notes.map(n => [n.id, n.payload.informacoesAdicionais]), [[f.noteId, EDITADA]])
})

test('prévia com recusa em outro grupo da mesma Conta: devolve a observação editada dela (#628)', async () => {
  const f = await fixture(false, {}, 'autopropelido')
  const outro = await semearGrupo(db, f.contaId, { prefixo: 'TR650', nome: randomUUID(), cnpj: cnpjDeTeste() })
  const [venda] = await rows<{ numero: number }>(sql`select numero from vendas where id = ${f.saleId}`)
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, motivo_status, payload)
    values (${f.saleId}, ${venda.numero}, ${outro.grupoId}, ${f.externalId}, 'Homologacao', 'Negada', '478 - UF de entrega ausente',
      ${JSON.stringify({ informacoesAdicionais: EDITADA })}::jsonb)`)
  user = f.user
  network(f)
  assert.equal((await previaOk(f.motoId)).observacaoAnterior, EDITADA)
})

test('prévia da Conta A devolve a observação da própria recusa, não a de outra Conta mais nova (#536)', async () => {
  const a = await fixture(true, { informacoesAdicionais: EDITADA }, 'autopropelido')
  const b = await semearContaBase(db, { prefixo: 'TR650', nome: randomUUID(), cnpj: cnpjDeTeste() })
  const [venda] = await rows<{ numero: number }>(sql`select numero from vendas where id = ${a.saleId}`)
  // A recusa da Conta B é a mais nova: se a leitura não a deixasse de fora, ela viraria a observação da prévia da Conta A.
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, motivo_status, payload, criado_em)
    values (${a.saleId}, ${venda.numero}, ${b.grupoId}, ${`${a.externalId}-b`}, 'Homologacao', 'Negada', '478 - UF de entrega ausente',
      ${JSON.stringify({ informacoesAdicionais: 'TEXTO DA CONTA B' })}::jsonb, now() + make_interval(secs => 10))`)
  user = a.user
  network(a)
  assert.equal((await previaOk(a.motoId)).observacaoAnterior, EDITADA)
})

test('recusa que levou o texto padrão não aparece como observação editada (#849)', async () => {
  const f = await fixture(true, {}, 'autopropelido')
  user = f.user
  network(f)
  const padrao = (await previaOk(f.motoId)).resumo!.observacao
  await db.execute(sql`update notas_fiscais_saida set payload = ${JSON.stringify({ informacoesAdicionais: padrao })}::jsonb where id = ${f.noteId}`)
  assert.equal((await previaOk(f.motoId)).observacaoAnterior, null)
})

test('observação da recusa não volta quando a última tentativa foi autorizada (#849)', async () => {
  const f = await fixture(true, { informacoesAdicionais: EDITADA }, 'autopropelido')
  await inserirNota(f, { idExterno: `${f.externalId}-b`, status: 'Autorizada' })
  user = f.user
  network(f)
  assert.equal((await previaOk(f.motoId)).observacaoAnterior, null)
})

test('Conta B com observação editada na moto da Conta A recebe a resposta de moto inexistente e nada muda (#849)', async () => {
  const a = await fixture(true, { informacoesAdicionais: EDITADA }, 'autopropelido')
  const b = await fixture()
  user = b.user
  const net = network(a)
  const inexistente = randomUUID()
  const antes = await snapshot(a)
  const transmitir = await actions.transmitirNfePropriaAction(a.motoId, null, undefined, 'TEXTO DA CONTA B')
  const corrigir = await actions.corrigirEReenviarNfAction(a.motoId, { moto: { ncm: '87119000', cest: '' } }, null, undefined, 'TEXTO DA CONTA B')
  assert.equal(transmitir.ok, false)
  assert.deepEqual(transmitir, await actions.transmitirNfePropriaAction(inexistente, null, undefined, 'TEXTO DA CONTA B'))
  assert.deepEqual(corrigir, await actions.corrigirEReenviarNfAction(inexistente, { moto: { ncm: '87119000', cest: '' } }, null, undefined, 'TEXTO DA CONTA B'))
  assert.deepEqual(net.requests, [])
  assert.deepEqual(await snapshot(a), antes)
})

test('recusa com o padrão antigo e a cor da moto mudada depois: a prévia mostra o texto da recusa como editado e o reenvio o leva (#849, aceito)', async () => {
  const f = await fixture(true, {}, 'autopropelido')
  user = f.user
  const net = network(f)
  const padraoAntigo = (await previaOk(f.motoId)).resumo!.observacao
  await db.execute(sql`update notas_fiscais_saida set payload = ${JSON.stringify({ informacoesAdicionais: padraoAntigo })}::jsonb where id = ${f.noteId}`)
  await db.execute(sql`update motos set cor = 'AZUL' where id = ${f.motoId}`)
  const previa = await previaOk(f.motoId)
  assert.match(previa.resumo!.observacao, /Cor: AZUL/)
  assert.equal(previa.observacaoAnterior, padraoAntigo)
  const result = await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '87116000', cest: '' } }, null, undefined, previa.observacaoAnterior)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.match(net.payloads[0].informacoesAdicionais ?? '', /Cor: PRETA/)
})

// #247: DIFAL da venda interestadual a não contribuinte. Valor da venda 1000, interestadual 4%, interna 12%.
const PARA_SP = { uf: 'SP', aliquotaInterestadual: '4.00' }
const FRASE_SEM_ALIQUOTA = 'Venda para outro estado, para quem não contribui com ICMS: informe a alíquota interna do estado do comprador (e o FCP, se houver).'
const chavesDeDifal = (p: Payload) => Object.keys(p.itens[0].impostos.icms).filter(k => /Difal$/.test(k))
const posts = (net: ReturnType<typeof network>) => net.requests.filter(r => r.method === 'POST')

test('interestadual a não contribuinte sem a alíquota interna: recusa com a frase, antes de gravar RENAVE ou nota e sem POST à NG (#247)', async () => {
  const f = await fixture(false, {}, 'ciclomotor', PARA_SP)
  user = f.user
  const net = network(f)
  const antes = await snapshot(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, renave, transport, null, undefined)
  assert.deepEqual(result, { ok: false, error: FRASE_SEM_ALIQUOTA })
  assert.deepEqual(posts(net), [])
  assert.deepEqual(await snapshot(f), antes)
  const vazio = await actions.transmitirNfePropriaAction(f.motoId, renave, transport, null, { aliquotaInterna: '  ', fcp: '' })
  assert.equal(vazio.ok ? '' : vazio.error, FRASE_SEM_ALIQUOTA)
  assert.deepEqual(await snapshot(f), antes)
})

test('com a alíquota interna o DIFAL vai calculado no servidor; campos a mais do pedido forjado não chegam à nota (#247)', async () => {
  const f = await fixture(false, {}, 'autopropelido', PARA_SP)
  user = f.user
  const net = network(f)
  const forjado = { aliquotaInterna: '12', fcp: '', valorUFDestinoDifal: 1, baseCalculoUFDestinoDifal: 1, aliquotaInterestadualDifal: 12, grupoId: randomUUID() }
  const result = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, forjado as never)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(net.payloads[0].itens[0].impostos.icms, {
    situacaoTributaria: '00', origem: 0, aliquota: 4, baseCalculo: 1000,
    baseCalculoUFDestinoDifal: 1000, aliquotaUFDestinoDifal: 12, valorUFDestinoDifal: 80, valorUFOrigemDifal: 0,
    aliquotaInterestadualDifal: 4, percentualPartilhaInterestadualDifal: 100,
    baseCalculoFundoCombatePobrezaDifal: 1000, percentualFCPDifal: 0, valorFCPDifal: 0,
  })
  const notes = (await snapshot(f)).notes as { payload: Payload }[]
  assert.deepEqual(notes[0].payload, net.payloads[0])
})

test('FCP digitado com vírgula entra no icms (#247)', async () => {
  const f = await fixture(false, {}, 'autopropelido', PARA_SP)
  user = f.user
  const net = network(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, { aliquotaInterna: '12,5', fcp: '2' })
  assert.equal(result.ok, true, JSON.stringify(result))
  const icms = net.payloads[0].itens[0].impostos.icms
  assert.deepEqual([icms.aliquotaUFDestinoDifal, icms.valorUFDestinoDifal, icms.percentualFCPDifal, icms.valorFCPDifal], [12.5, 85, 2, 20])
})

test('venda dentro do estado ignora o DIFAL mandado pelo navegador (#247)', async () => {
  const f = await fixture(false, {}, 'autopropelido', { aliquotaInterestadual: '4.00' })
  user = f.user
  const net = network(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, { aliquotaInterna: '12', fcp: '' })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(chavesDeDifal(net.payloads[0]), [])
})

test('a prévia diz que pede o DIFAL só na venda interestadual a não contribuinte (#247)', async () => {
  const sp = await fixture(false, {}, 'autopropelido', PARA_SP)
  user = sp.user
  network(sp)
  const daSp = await previaOk(sp.motoId)
  assert.equal(daSp.exigeDifal, true)
  // A tela da recusa recalcula a exigência com o comprador corrigido: precisa da UF do emitente.
  assert.equal(daSp.ufEmitente, 'MG')
  const mg = await fixture(false, {}, 'autopropelido', { aliquotaInterestadual: '4.00' })
  user = mg.user
  network(mg)
  assert.equal((await previaOk(mg.motoId)).exigeDifal, false)
})

test('salvar e reenviar leva o DIFAL ao mesmo id e à mesma linha; sem ele recusa com a frase (#247)', async () => {
  const f = await fixture(true, {}, 'autopropelido', PARA_SP)
  user = f.user
  const net = network(f)
  // NCM diferente do da ficha: se a correção fosse gravada antes da recusa, o snapshot mudaria.
  const correcao = { moto: { ncm: '87119000', cest: '' } }
  const antes = await snapshot(f)
  const sem = await actions.corrigirEReenviarNfAction(f.motoId, correcao, null, undefined, null, undefined)
  assert.equal(sem.ok ? '' : sem.error, FRASE_SEM_ALIQUOTA)
  assert.deepEqual(posts(net), [])
  assert.deepEqual(await snapshot(f), antes)
  const com = await actions.corrigirEReenviarNfAction(f.motoId, correcao, null, undefined, null, { aliquotaInterna: '12', fcp: '' })
  assert.equal(com.ok, true, JSON.stringify(com))
  assert.equal(net.payloads[0].itens[0].impostos.icms.valorUFDestinoDifal, 80)
  assert.equal(((await snapshot(f)).notes as unknown[]).length, 1)
})

test('Conta B com DIFAL na moto da Conta A recebe a resposta de moto inexistente e nada muda (#247)', async () => {
  const a = await fixture(true, {}, 'autopropelido', PARA_SP)
  const b = await fixture()
  user = b.user
  const net = network(a)
  const inexistente = randomUUID()
  const difal = { aliquotaInterna: '12', fcp: '' }
  const antes = await snapshot(a)
  const transmitir = await actions.transmitirNfePropriaAction(a.motoId, null, undefined, null, difal)
  const corrigir = await actions.corrigirEReenviarNfAction(a.motoId, { moto: { ncm: '87119000', cest: '' } }, null, undefined, null, difal)
  assert.equal(transmitir.ok, false)
  assert.deepEqual(transmitir, await actions.transmitirNfePropriaAction(inexistente, null, undefined, null, difal))
  assert.deepEqual(corrigir, await actions.corrigirEReenviarNfAction(inexistente, { moto: { ncm: '87119000', cest: '' } }, null, undefined, null, difal))
  assert.deepEqual(net.requests, [])
  assert.deepEqual(await snapshot(a), antes)
})

const CORRIGIDO_PARA = (uf: string) => ({
  comprador: {
    clienteNome: 'Comprador sintético', clienteCpf: '35281765043', clienteCep: '37000000', clienteLogradouro: 'Rua Comprador',
    clienteNumero: '10', clienteComplemento: null, clienteBairro: 'Centro', clienteCidade: 'Varginha', clienteEstado: uf,
    clienteInscricaoEstadual: null,
  },
})
const estadoDaVenda = async (f: Awaited<ReturnType<typeof fixture>>) =>
  (await rows<{ cliente_estado: string }>(sql`select cliente_estado from vendas where id = ${f.saleId}`))[0].cliente_estado

test('salvar e reenviar que passa a venda para outro estado sem a alíquota: recusa e a UF corrigida não fica gravada (#247)', async () => {
  const f = await fixture(true, {}, 'autopropelido', { aliquotaInterestadual: '4.00' })
  user = f.user
  const net = network(f)
  const antes = await snapshot(f)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, CORRIGIDO_PARA('SP'), null, undefined, null, undefined)
  assert.equal(r.ok ? '' : r.error, FRASE_SEM_ALIQUOTA)
  assert.equal(await estadoDaVenda(f), 'MG')
  assert.deepEqual(posts(net), [])
  assert.deepEqual(await snapshot(f), antes)
})

test('salvar e reenviar que traz a venda para dentro do estado não exige o DIFAL que a tela pedia (#247)', async () => {
  const f = await fixture(true, {}, 'autopropelido', PARA_SP)
  user = f.user
  const net = network(f)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, CORRIGIDO_PARA('MG'), null, undefined, null, undefined)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(await estadoDaVenda(f), 'MG')
  assert.deepEqual(chavesDeDifal(net.payloads[0]), [])
})

// #841: retrato da nota inteira, escrito à mão antes de a tributação sair da montagem. A nota que a NG recebe e a
// que fica gravada têm o mesmo conteúdo, e ele precisa continuar chave a chave igual ao literal. Venda de 1000, moto sem RENAVE.
const OBSERVACAO_DO_RETRATO = 'OBSERVACAO DO RETRATO'
type Fixture = Awaited<ReturnType<typeof fixture>>

/** Regra com tudo o que a nota pode levar: PIS e COFINS com alíquota, IPI, IBS/CBS e IBPT. Origem pela ficha. */
async function regraCompletaEFichaOrigem1(f: Fixture) {
  await db.execute(sql`update regras_fiscais_saida set natureza_operacao = 'Venda de mercadoria',
    cst_pis = '01', aliquota_pis = 0.65, cst_cofins = '01', aliquota_cofins = 3, cst_ipi = '99',
    cst_ibscbs = '000', class_trib_ibscbs = '000001', origem_fixa = null, ibpt_federal = 13.45, ibpt_estadual = 18
    where grupo_id = ${f.grupoId}`)
  await db.execute(sql`update motos_fiscal set origem = '1', cest = '2600100' where moto_id = ${f.motoId}`)
}

const COMPRADOR_PF = (uf: string) => ({
  tipoPessoa: 'F', indicadorContribuinteICMS: 'NaoContribuinte', nome: 'COMPRADOR SINTÉTICO', cpfCnpj: '35281765043',
  endereco: { uf, cidade: 'Varginha', logradouro: 'Rua Comprador', numero: '10', bairro: 'Centro', cep: '37000000' },
})

const NOTA_INTERNA = (id: string) => ({
  id,
  ambienteEmissao: 'Homologacao',
  naturezaOperacao: 'Venda de mercadoria',
  tipoOperacao: 'Saida',
  finalidade: 'Normal',
  consumidorFinal: true,
  enviarPorEmail: false,
  pedido: { presencaConsumidor: 'OperacaoPresencial', pagamento: { formas: [{ tipo: 'Dinheiro', valor: 1000 }] } },
  cliente: COMPRADOR_PF('MG'),
  itens: [{
    cfop: '5102',
    codigo: 'DESCRICAO LITERAL TESTE',
    descricao: 'DESCRICAO LITERAL TESTE',
    ncm: '87116000',
    cest: '2600100',
    quantidade: 1,
    unidadeMedida: 'UN',
    valorUnitario: 1000,
    impostos: {
      icms: { situacaoTributaria: '00', origem: 2 },
      pis: { situacaoTributaria: '01', porAliquota: { aliquota: 0.65 } },
      cofins: { situacaoTributaria: '01', porAliquota: { aliquota: 3 } },
      ipi: { situacaoTributaria: '99', porAliquota: { aliquota: 0 } },
      percentualAproximadoTributos: {
        detalhado: {
          percentualFederal: 13.45, valorFederal: 134.5, percentualEstadual: 18, valorEstadual: 180,
          percentualMunicipal: 0, valorMunicipal: 0, valorTotal: 314.5,
        },
        fonte: 'IBPT',
      },
      ibsCbs: { situacaoTributaria: '000', classificacaoTributaria: '000001' },
    },
  }],
  informacoesAdicionais: OBSERVACAO_DO_RETRATO,
})

const NOTA_INTERESTADUAL_A_CONTRIBUINTE = (id: string) => ({
  id,
  ambienteEmissao: 'Homologacao',
  naturezaOperacao: 'Venda de mercadoria',
  tipoOperacao: 'Saida',
  finalidade: 'Normal',
  consumidorFinal: true,
  enviarPorEmail: false,
  pedido: { presencaConsumidor: 'OperacaoPresencial', pagamento: { formas: [{ tipo: 'Dinheiro', valor: 1000 }] } },
  cliente: {
    tipoPessoa: 'J', indicadorContribuinteICMS: 'Contribuinte', nome: 'COMPRADOR SINTÉTICO', cpfCnpj: '11222333000181',
    inscricaoEstadual: '0623079040081',
    endereco: { uf: 'SP', cidade: 'Varginha', logradouro: 'Rua Comprador', numero: '10', bairro: 'Centro', cep: '37000000' },
  },
  itens: [{
    cfop: '6102',
    codigo: 'DESCRICAO LITERAL TESTE',
    descricao: 'DESCRICAO LITERAL TESTE',
    ncm: '87116000',
    quantidade: 1,
    unidadeMedida: 'UN',
    valorUnitario: 1000,
    impostos: {
      icms: { situacaoTributaria: '00', origem: 0, aliquota: 12, baseCalculo: 1000 },
      pis: { situacaoTributaria: '01', porAliquota: { aliquota: 0.65 } },
      cofins: { situacaoTributaria: '01', porAliquota: { aliquota: 3 } },
      percentualAproximadoTributos: {
        detalhado: {
          percentualFederal: 13.45, valorFederal: 134.5, percentualEstadual: 0, valorEstadual: 0,
          percentualMunicipal: 0, valorMunicipal: 0, valorTotal: 134.5,
        },
        fonte: 'IBPT',
      },
      ibsCbs: { classificacaoTributaria: '000001' },
    },
  }],
  informacoesAdicionais: OBSERVACAO_DO_RETRATO,
})

const NOTA_INTERESTADUAL_COM_DIFAL = (id: string) => ({
  id,
  ambienteEmissao: 'Homologacao',
  naturezaOperacao: 'Venda de mercadoria',
  tipoOperacao: 'Saida',
  finalidade: 'Normal',
  consumidorFinal: true,
  enviarPorEmail: false,
  pedido: { presencaConsumidor: 'OperacaoPresencial', pagamento: { formas: [{ tipo: 'Dinheiro', valor: 1000 }] } },
  cliente: COMPRADOR_PF('SP'),
  itens: [{
    cfop: '6102',
    codigo: 'DESCRICAO LITERAL TESTE',
    descricao: 'DESCRICAO LITERAL TESTE',
    ncm: '87116000',
    cest: '2600100',
    quantidade: 1,
    unidadeMedida: 'UN',
    valorUnitario: 1000,
    impostos: {
      icms: {
        situacaoTributaria: '00', origem: 2, aliquota: 4, baseCalculo: 1000,
        baseCalculoUFDestinoDifal: 1000, aliquotaUFDestinoDifal: 18, valorUFDestinoDifal: 140, valorUFOrigemDifal: 0,
        aliquotaInterestadualDifal: 4, percentualPartilhaInterestadualDifal: 100,
        baseCalculoFundoCombatePobrezaDifal: 1000, percentualFCPDifal: 2, valorFCPDifal: 20,
      },
      pis: { situacaoTributaria: '01', porAliquota: { aliquota: 0.65 } },
      cofins: { situacaoTributaria: '01', porAliquota: { aliquota: 3 } },
      ipi: { situacaoTributaria: '99', porAliquota: { aliquota: 0 } },
      percentualAproximadoTributos: {
        detalhado: {
          percentualFederal: 13.45, valorFederal: 134.5, percentualEstadual: 18, valorEstadual: 180,
          percentualMunicipal: 0, valorMunicipal: 0, valorTotal: 314.5,
        },
        fonte: 'IBPT',
      },
      ibsCbs: { situacaoTributaria: '000', classificacaoTributaria: '000001' },
    },
  }],
  informacoesAdicionais: OBSERVACAO_DO_RETRATO,
})

const DIFAL_DO_RETRATO = { aliquotaInterna: '18', fcp: '2' }

/** O que a NG recebeu e o que ficou gravado na nota da venda: cada um é igual ao retrato (mesmo conteúdo). */
async function conferirRetrato(f: Fixture, net: ReturnType<typeof network>, esperado: unknown) {
  assert.equal(net.payloads.length, 1)
  assert.deepEqual(net.payloads[0], esperado)
  const gravadas = await rows<{ payload: Payload }>(sql`select payload from notas_fiscais_saida where venda_id = ${f.saleId}`)
  assert.equal(gravadas.length, 1)
  assert.deepEqual(gravadas[0].payload, esperado)
}

test('retrato: transmitir venda interna com a regra completa grava e envia a nota inteira do retrato (#841)', async () => {
  const f = await fixture(false, {}, 'autopropelido')
  await regraCompletaEFichaOrigem1(f)
  user = f.user
  const net = network(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, OBSERVACAO_DO_RETRATO)
  assert.equal(result.ok, true, JSON.stringify(result))
  await conferirRetrato(f, net, NOTA_INTERNA(f.externalId))
})

test('retrato: transmitir interestadual a contribuinte, origem fixa, sem IPI, grava e envia a nota inteira do retrato (#841)', async () => {
  const f = await fixture(false, {}, 'autopropelido', { aliquotaInterestadual: '12.00' })
  await db.execute(sql`update regras_fiscais_saida set natureza_operacao = 'Venda de mercadoria', cst_pis = '01', aliquota_pis = 0.65,
    cst_cofins = '01', aliquota_cofins = 3, class_trib_ibscbs = '000001', origem_fixa = '0', ibpt_federal = 13.45 where grupo_id = ${f.grupoId}`)
  await db.execute(sql`update motos_fiscal set origem = '4' where moto_id = ${f.motoId}`)
  await db.execute(sql`update vendas set cliente_estado = 'SP', cliente_cpf = '11222333000181', cliente_indicador_ie = 'contribuinte',
    cliente_inscricao_estadual = '0623079040081' where id = ${f.saleId}`)
  user = f.user
  const net = network(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, OBSERVACAO_DO_RETRATO)
  assert.equal(result.ok, true, JSON.stringify(result))
  await conferirRetrato(f, net, NOTA_INTERESTADUAL_A_CONTRIBUINTE(f.externalId))
})

test('retrato: transmitir interestadual a não contribuinte com DIFAL e FCP grava e envia a nota inteira do retrato (#841)', async () => {
  const f = await fixture(false, {}, 'autopropelido', PARA_SP)
  await regraCompletaEFichaOrigem1(f)
  user = f.user
  const net = network(f)
  const result = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, OBSERVACAO_DO_RETRATO, DIFAL_DO_RETRATO)
  assert.equal(result.ok, true, JSON.stringify(result))
  await conferirRetrato(f, net, NOTA_INTERESTADUAL_COM_DIFAL(f.externalId))
})

test('retrato: reenviar a nota recusada, interestadual com DIFAL, leva o mesmo id, a mesma linha e a nota inteira do retrato (#841)', async () => {
  const f = await fixture(true, {}, 'autopropelido', PARA_SP)
  await regraCompletaEFichaOrigem1(f)
  user = f.user
  const net = network(f)
  const result = await actions.corrigirEReenviarNfAction(
    f.motoId, { moto: { ncm: '87116000', cest: '2600100' } }, null, undefined, OBSERVACAO_DO_RETRATO, DIFAL_DO_RETRATO,
  )
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(net.payloads[0].id, f.externalId)
  await conferirRetrato(f, net, NOTA_INTERESTADUAL_COM_DIFAL(f.externalId))
  const notas = (await snapshot(f)).notes as { id: string }[]
  assert.equal(notas[0].id, f.noteId)
})

// #841: a prévia diz "venda para outro estado" pela UF do comprador, não pela comparação dos CFOPs da regra.
async function previaComCfopsIguais(uf: string) {
  const f = await fixture(false, {}, 'autopropelido', { uf, aliquotaInterestadual: '4.00' })
  await db.execute(sql`update regras_fiscais_saida set cfop_interestadual = cfop_interno where grupo_id = ${f.grupoId}`)
  user = f.user
  network(f)
  const resumo = (await previaOk(f.motoId)).resumo
  assert.ok(resumo)
  assert.equal(resumo.produto.cfop, '5102')
  return resumo
}

test('prévia com os dois CFOPs da regra iguais e comprador de outro estado: diz que a venda é para fora do estado (#841)', async () => {
  assert.equal((await previaComCfopsIguais('SP')).interestadual, true)
})

test('prévia com os dois CFOPs da regra iguais e comprador do mesmo estado: não diz que a venda é para fora do estado (#841)', async () => {
  assert.equal((await previaComCfopsIguais('MG')).interestadual, false)
})

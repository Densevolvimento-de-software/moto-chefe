import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearGrupo, semearUsuario } from '@/test/semear-conta'
import { RENAVE_COMPLETO_FATURAMENTO_DIRETO } from '@/test/renave-completo'
import type { DadosTransporte } from './transporte'
import { observacoesVendaMoto } from '@/lib/nfe-observacoes'
import { idExternoNfe } from '@/lib/notagateway/venda'
import { montarVeiculoNovo } from '@/lib/notagateway/veiculo'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'a'.repeat(64)

type Db = typeof import('@/lib/db')
type Payload = { id: string; informacoesAdicionais: string; itens: { veiculoNovo?: unknown }[] }
let db: Db['db']
let actions: typeof import('@/app/(dashboard)/vendas/nfe-propria-actions')
let adminActions: typeof import('@/app/(dashboard)/admin/notas-fiscais/actions')
let soltarTrava: () => Promise<void>
let user: { id: string; papel: string; lojaId: string; contaId: string; gruposAcesso: string[] }
const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => user } })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })
before(async () => {
  ;({ db } = await import('@/lib/db'))
  actions = await import('@/app/(dashboard)/vendas/nfe-propria-actions')
  adminActions = await import('@/app/(dashboard)/admin/notas-fiscais/actions')
  // A chave nf_ano_revisao é gravada nos cenários de guarda: segura a trava dos testes da Liberação gradual.
  soltarTrava = await travarChaveDeTeste()
})
afterEach(() => mock.restoreAll())

beforeEach(async () => {
  gruposComChave.clear()
  await desligarLiberacao(db, CHAVE)
})
after(async () => {
  await desligarLiberacao(db, 'nf_ano_revisao')
  await soltarTrava()
  authMock.restore()
  cacheMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const TRECHO_NOVO = 'O QUE ACONTECER PRIMEIRO'
const LINHA_ANO = 'Ano fabricação/modelo: 2026/2027'
const ANOS = { anoFabricacao: '2026', anoModelo: '2027' }

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows
}
const insertId = async (query: ReturnType<typeof sql>) => (await rows<{ id: string }>(query))[0].id

const CHAVE = 'nf_ano_revisao'
/** Grupos com a chave ligada nesta test: `ligarLiberacao` troca a lista inteira, então ela acumula aqui. */
const gruposComChave = new Set<string>()
async function ligarChave(grupoId: string) {
  gruposComChave.add(grupoId)
  await ligarLiberacao(db, CHAVE, 'escolhidos', [...gruposComChave])
}

/**
 * Grupo que emite: credencial, empresa, A1 válido e a regra fiscal. A opção vale pela chave `nf_ano_revisao` do grupo;
 * `colunaLegada` grava a coluna antiga da regra, que a #498 deixa de ler.
 */
async function prontoParaEmitir(grupoId: string, empresa: string, opcao: { chaveLigada: boolean; colunaLegada?: boolean }) {
  const { cifrar } = await import('@/lib/cripto')
  await db.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente)
    values (${grupoId}, ${cifrar('credencial-sintetica')}, ${empresa}, 'Homologacao')`)
  await db.execute(sql`insert into certificados_digitais (grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
    values (${grupoId}, 'x', 'x', '0', 'T', 'MG', now() + interval '30 days')`)
  await db.execute(sql`insert into regras_fiscais_saida (grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
    cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, nf_ano_revisao)
    values (${grupoId}, 'Venda', '5102', '00', '6102', '00', '49', '49', ${opcao.colunaLegada ?? false})`)
  if (opcao.chaveLigada) await ligarChave(grupoId)
}

/** Outro grupo da mesma Conta (o que comprou a moto, #552), com a chave do grupo ligada ou não. */
async function outroGrupo(contaId: string, chaveLigada: boolean) {
  const empresa = `empresa-sintetica-${randomUUID()}`
  const cnpj = randomUUID().replace(/\D/g, '').padEnd(14, '0').slice(0, 14)
  const { grupoId, lojaId } = await semearGrupo(db, contaId, { prefixo: 'AR439', nome: randomUUID(), cnpj })
  await prontoParaEmitir(grupoId, empresa, { chaveLigada })
  return { grupoId, lojaId, empresa }
}

/** Uma Conta com uma moto vendida pronta para a NF; `chaveLigada` é a chave `nf_ano_revisao` do grupo que emite. */
async function fixture(opcoes: { chaveLigada: boolean; colunaLegada?: boolean; categoria?: string }) {
  const suffix = randomUUID()
  const empresa = `empresa-sintetica-${suffix}`
  const base = await semearContaBase(db, { prefixo: 'AR439', nome: suffix, cnpj: suffix })
  const id = await semearUsuario(db, base, { papel: 'aux_adm', comConta: true })
  await prontoParaEmitir(base.grupoId, empresa, { chaveLigada: opcoes.chaveLigada, colunaLegada: opcoes.colunaLegada })
  const categoria = opcoes.categoria ?? 'autopropelido'
  const modelId = await insertId(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('Teste', ${suffix}, ${categoria}, '1000W', 'Brushless', '45') returning id`)
  const motoId = await insertId(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status)
    values (${suffix}, ${modelId}, ${base.lojaId}, 'PRETA', '1', 'vendida') returning id`)
  await db.execute(sql`insert into motos_fiscal (moto_id, emitente_cnpj, ncm, x_prod, origem)
    values (${motoId}, '00000000000000', '87116000', 'DESCRICAO LITERAL TESTE', '0')`)
  const orderId = await insertId(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${base.lojaId}, ${id}) returning id`)
  const [sale] = await rows<{ id: string }>(sql`insert into vendas
    (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf,
      cliente_logradouro, cliente_numero, cliente_bairro, cliente_cidade, cliente_estado, cliente_cep,
      valor, forma_pagamento, pagamentos, nf_liberada_em)
    values (${orderId}, ${motoId}, ${base.lojaId}, ${id}, ${id}, 'Comprador sintético', '35281765043',
      'Rua Comprador', '10', 'Centro', 'Varginha', 'MG', '37000000', 1000, 'dinheiro',
      '[{"tipo":"dinheiro","valor":1000}]'::jsonb, now()) returning id`)
  const accountUser = { id, papel: 'aux_adm', lojaId: base.lojaId, contaId: base.contaId, gruposAcesso: [] }
  return { ...base, suffix, empresa, user: accountUser, motoId, saleId: sale.id }
}

const transporte: DadosTransporte = {
  modalidade: 'TransporteProprioPorContaDoDestinatario',
  enderecoEntrega: { tipoPessoaDestinatario: 'F', cpfCnpjDestinatario: '35281765043',
    logradouro: 'Rua Entrega', numero: '20', bairro: 'Centro', cidade: '4106902', uf: 'PR' },
}

/** NG mockada na fronteira: registra o que o MOVA enviaria; a consulta só acha o id já enviado. */
function network() {
  const payloads: Payload[] = []
  const empresas: string[] = []
  const enviados = new Set<string>()
  mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const endereco = new URL(String(input))
    assert.equal(endereco.origin, 'https://api.notagateway.com.br')
    const method = init?.method ?? 'GET'
    if (method === 'POST' && /^\/v2\/empresas\/[^/]+\/nf-e$/.test(endereco.pathname)) {
      const corpo = JSON.parse(String(init?.body))
      enviados.add(corpo.id)
      payloads.push(corpo)
      empresas.push(endereco.pathname.split('/')[3])
      return new Response(null, { status: 202 })
    }
    const consulta = /^\/v2\/empresas\/[^/]+\/nf-e\/([^/]+)$/.exec(endereco.pathname)
    if (method === 'GET' && consulta) {
      if (!enviados.has(decodeURIComponent(consulta[1]))) return Response.json([{ codigo: 'NFe0001' }], { status: 400 })
      return Response.json({ status: 'Autorizada', numero: '439', serie: '1', motivoStatus: null, dataAutorizacao: '2026-12-02T12:00:00Z' })
    }
    if (method === 'GET' && /^\/v2\/empresas\/[^/]+$/.test(endereco.pathname)) return Response.json({ endereco: { uf: 'MG' } })
    throw new Error('Requisição externa não prevista no teste')
  })
  return { payloads, empresas }
}

test('grupo com a opção: a nota leva a revisão "o que acontecer primeiro" e o ano digitado', async () => {
  const f = await fixture({ chaveLigada: true })
  user = f.user
  const { payloads } = network()
  const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, ANOS)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads.length, 1)
  assert.match(payloads[0].informacoesAdicionais, new RegExp(TRECHO_NOVO))
  assert.match(payloads[0].informacoesAdicionais, new RegExp(LINHA_ANO))
  assert.equal(payloads[0].itens[0].veiculoNovo, undefined)
})

test('C1: chave ligada no grupo que emite: a prévia já mostra o campo do ano', async () => {
  const f = await fixture({ chaveLigada: true })
  user = f.user
  network()
  const previa = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(previa.ok, JSON.stringify(previa))
  assert.equal(previa.nfAnoRevisao, true)
})

test('isolamento: a opção de uma Conta não chega à outra; a outra segue com o texto de hoje', async () => {
  const a = await fixture({ chaveLigada: true })
  const b = await fixture({ chaveLigada: false })
  const { payloads } = network()
  user = a.user
  assert.equal((await actions.transmitirNfePropriaAction(a.motoId, null, undefined, null, null, ANOS)).ok, true)
  user = b.user
  assert.equal((await actions.transmitirNfePropriaAction(b.motoId, null, undefined, null, null, ANOS)).ok, true)
  assert.equal(payloads.length, 2)
  assert.match(payloads[0].informacoesAdicionais, new RegExp(TRECHO_NOVO))
  assert.doesNotMatch(payloads[1].informacoesAdicionais, new RegExp(TRECHO_NOVO))
  assert.doesNotMatch(payloads[1].informacoesAdicionais, /Ano fabricação/)
  assert.match(payloads[1].informacoesAdicionais, /2000KM RODADOS\. OS DEMAIS COMPONENTES/)
})

test('pedido forjado com ano fora da faixa é recusado pelo servidor, sem nota gravada', async () => {
  const f = await fixture({ chaveLigada: true })
  user = f.user
  const { payloads } = network()
  const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, { anoFabricacao: '9999', anoModelo: '9999' })
  assert.equal(r.ok, false)
  assert.equal(payloads.length, 0)
  assert.equal((await rows(sql`select id from notas_fiscais_saida where venda_id = ${f.saleId}`)).length, 0)
})

test('grupo com a opção e sem ano digitado: a nota não sai e pede o ano', async () => {
  const f = await fixture({ chaveLigada: true })
  user = f.user
  const { payloads } = network()
  const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, null)
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.error, /ano de fabricação/i)
  assert.equal(payloads.length, 0)
})

test('ciclomotor com a opção: o ano é o que já está no bloco RENAVE, digitado uma vez', async () => {
  const f = await fixture({ chaveLigada: true, categoria: 'ciclomotor' })
  user = f.user
  const { payloads } = network()
  const r = await actions.transmitirNfePropriaAction(f.motoId, RENAVE_COMPLETO_FATURAMENTO_DIRETO, transporte, null, null)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.match(payloads[0].informacoesAdicionais, new RegExp(LINHA_ANO))
  // O ano não entra no veicProd: ele é o que sai do RENAVE, como sem a opção.
  assert.deepEqual(payloads[0].itens[0].veiculoNovo, JSON.parse(JSON.stringify(montarVeiculoNovo(RENAVE_COMPLETO_FATURAMENTO_DIRETO))))
})

test('salvar a regra fiscal de novo não tira o grupo da chave', async () => {
  const f = await fixture({ chaveLigada: true })
  user = { ...f.user, papel: 'admin_geral' }
  await adminActions.salvarRegraAction({
    grupoId: f.grupoId, naturezaOperacao: 'Venda', cfopInterno: '5102', cstIcmsInterno: '00',
    cfopInterestadual: '6102', cstIcmsInterestadual: '00', aliquotaIcmsInterestadual: '', cstPis: '49',
    aliquotaPis: '', cstCofins: '49', aliquotaCofins: '', cstIpi: '', cstIbsCbs: '', classTribIbsCbs: '',
    crt: 3, origemFixa: '', ibptFederal: '', ibptEstadual: '',
  })
  const marcados = await rows<{ grupo_id: string }>(sql`select grupo_id from liberacoes_gradual_grupos where chave = ${CHAVE}`)
  assert.ok(marcados.some(l => l.grupo_id === f.grupoId))

})

/** Tentativa recusada gravada, como a que o reenvio reaproveita. */
async function recusaGravada(f: { grupoId: string; saleId: string; motoId: string }, payload: unknown) {
  const [venda] = await rows<{ numero: number }>(sql`select numero from vendas where id = ${f.saleId}`)
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, motivo_status, payload)
    values (${f.saleId}, ${venda.numero}, ${f.grupoId}, ${idExternoNfe(venda.numero, 1, 'Homologacao')}, 'Homologacao', 'Negada', '539: Duplicidade de NF-e', ${JSON.stringify(payload)}::jsonb)`)
}

test('reenvio de recusa: a linha do ano antiga não vira texto editado, e o ano corrigido sai na nota (#439)', async () => {
  const f = await fixture({ chaveLigada: true })
  user = f.user
  const { payloads } = network()
  const antes = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(antes.ok, JSON.stringify(antes))
  await recusaGravada(f, { informacoesAdicionais: observacoesVendaMoto(antes.observacaoDados, { anoRevisao: true, anos: ANOS }) })
  const depois = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(depois.ok, JSON.stringify(depois))
  assert.equal(depois.observacaoAnterior, null)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, depois.observacaoAnterior, null, { anoFabricacao: '2025', anoModelo: '2026' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.match(payloads[0].informacoesAdicionais, /Ano fabricação\/modelo: 2025\/2026/)
  assert.doesNotMatch(payloads[0].informacoesAdicionais, /2026\/2027/)
})

test('C7b: chave desligada entre a recusa e o reenvio: sai o texto de hoje, sem a linha do ano (decisão P1, a)', async () => {
  const f = await fixture({ chaveLigada: true, colunaLegada: true })
  user = f.user
  const { payloads } = network()
  const antes = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(antes.ok, JSON.stringify(antes))
  await recusaGravada(f, { informacoesAdicionais: observacoesVendaMoto(antes.observacaoDados, { anoRevisao: true, anos: ANOS }) })
  await desligarLiberacao(db, CHAVE)
  const depois = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(depois.ok, JSON.stringify(depois))
  const r = await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, depois.observacaoAnterior, null, ANOS)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads[0].informacoesAdicionais, observacoesVendaMoto(antes.observacaoDados))
  assert.doesNotMatch(payloads[0].informacoesAdicionais, new RegExp(LINHA_ANO))
})

test('#552, moto comprada pelo grupo com a opção e vendida por loja de outro grupo: a nota sai pelo grupo que comprou, com a opção dele', async () => {
  const f = await fixture({ chaveLigada: false })
  const entrada = await outroGrupo(f.contaId, true)
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update motos set grupo_entrada_id = ${entrada.grupoId} where id = ${f.motoId}`)
  user = f.user
  const { payloads, empresas } = network()
  const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, ANOS)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(empresas, [entrada.empresa])
  assert.match(payloads[0].informacoesAdicionais, new RegExp(LINHA_ANO))
})

test('#552, o inverso: moto comprada sem a opção e vendida pela loja do grupo com a opção: sai o texto de hoje, pelo grupo que comprou', async () => {
  const f = await fixture({ chaveLigada: false })
  const outra = await outroGrupo(f.contaId, true)
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update vendas set loja_id = ${outra.lojaId} where id = ${f.saleId}`)
  await db.execute(sql`update pedidos_venda set loja_id = ${outra.lojaId} where moto_id = ${f.motoId}`)
  await db.execute(sql`update motos set loja_id = ${outra.lojaId} where id = ${f.motoId}`)
  user = { ...f.user, lojaId: outra.lojaId }
  const { payloads, empresas } = network()
  const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, null)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(empresas, [f.empresa])
  assert.doesNotMatch(payloads[0].informacoesAdicionais, /Ano fabricação/)
  assert.doesNotMatch(payloads[0].informacoesAdicionais, new RegExp(TRECHO_NOVO))
})

test('ano inválido junto com texto pronto: a nota não sai, nem com o texto editado', async () => {
  const f = await fixture({ chaveLigada: true })
  user = f.user
  const { payloads } = network()
  const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, 'GARANTIA DA LOJA', null, { anoFabricacao: '2026', anoModelo: '2099' })
  assert.equal(r.ok, false)
  assert.equal(payloads.length, 0)
  assert.equal((await rows(sql`select id from notas_fiscais_saida where venda_id = ${f.saleId}`)).length, 0)
})

test('ano que não é texto (pedido forjado) recusa com a frase da tela, sem erro de código', async () => {
  const f = await fixture({ chaveLigada: true })
  user = f.user
  const { payloads } = network()
  const forjado = { anoFabricacao: 2026, anoModelo: null } as unknown as { anoFabricacao: string; anoModelo: string }
  const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, forjado)
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.error, /Informe o ano de fabricação e o ano do modelo/)
  assert.equal(payloads.length, 0)
})

// C3: a coluna antiga da regra não manda mais na nota. Com a chave desligada, o texto é o de hoje, mesmo com a coluna ligada.
test('C3: coluna antiga ligada e chave desligada: a nota sai com o texto de hoje, sem revisão nova nem ano', async () => {
  const f = await fixture({ chaveLigada: false, colunaLegada: true })
  user = f.user
  const { payloads } = network()
  const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, ANOS)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.doesNotMatch(payloads[0].informacoesAdicionais, new RegExp(TRECHO_NOVO))
  assert.doesNotMatch(payloads[0].informacoesAdicionais, new RegExp(LINHA_ANO))
})

// C4 (golden): chave e coluna desligadas. Texto de hoje, byte a byte. O literal sai da função de hoje
// (src/lib/nfe-observacoes.ts, sem mudança nesta PR) com SUFIXO no lugar do chassi e do modelo da fixture.
const TEXTO_DE_HOJE = 'GARANTIA DE 90 DIAS CONFORME CDC + 9 MESES PARA MOTOR, BATERIA E MODULO (TOTALIZANDO 1 ANO) MANTENDO AS REVISÕES EM DIA. AS REVISÕES DEVERÃO SER REALIZADAS NO PERÍODO DE 3 MESES OU 2000KM RODADOS. OS DEMAIS COMPONENTES A GARANTIA É DE 90 DIAS CONFORME CDC. Garantia não cobre danos causados por mau uso da parte do cliente.\n\nMarca: Teste\nModelo: SUFIXO\nChassi: SUFIXO\nMotor: Brushless\nCategoria: autopropelido\nPotência: 1000W\nCor: PRETA'
test('C4: chave e coluna desligadas: a nota sai com o texto de hoje, byte a byte', async () => {
  const f = await fixture({ chaveLigada: false })
  user = f.user
  const { payloads } = network()
  const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, null)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads[0].informacoesAdicionais, TEXTO_DE_HOJE.split('SUFIXO').join(f.suffix))
})

// C8: a chave ligada na Conta B não chega à NF da Conta A.
test('C8: a chave ligada na Conta B não muda o texto da NF da Conta A', async () => {
  const a = await fixture({ chaveLigada: false })
  await fixture({ chaveLigada: true })
  const { payloads } = network()
  user = a.user
  const r = await actions.transmitirNfePropriaAction(a.motoId, null, undefined, null, null, ANOS)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.doesNotMatch(payloads[0].informacoesAdicionais, new RegExp(TRECHO_NOVO))
  assert.doesNotMatch(payloads[0].informacoesAdicionais, new RegExp(LINHA_ANO))
})

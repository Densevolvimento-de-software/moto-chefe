// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Só o fetch (Nota Gateway) é simulado; as actions rodam no banco de verdade, com a sessão lida do banco.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjDoId, semearContaBase, semearSegundoCnpj, semearUsuario, type Base } from '@/test/semear-conta'
import { formatarCpfCnpj } from '@/lib/documento'
import { lerLinhaDoUsuario } from '@/test/sessao'
import { erroDe } from '@/test/nota-gateway-rede'
import type { DadosVendaMoto, RegraSaida } from '@/lib/notagateway/payload'
import { montarNotaComRegra } from '@/test/montar-nota-com-regra'
import { VENDA_SEM_CLASSIFICACAO_IBSCBS } from '@/lib/notagateway/devolucao'
import { novoEsperando, sessaoQueSegura } from '@/test/corrida'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
// Pool do app com teto de espera por trava: a espera vira falha (lock_timeout), não teste pendurado (#720). A sessão que segura a trava usa a URL pura.
process.env.DATABASE_URL = `${url}?options=-c%20lock_timeout%3D3000`
process.env.CERT_MASTER_KEY = 'a'.repeat(64)
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let actions: typeof import('./devolucao-actions')
let cancelar: typeof import('./nfe-propria-actions')
let idDaSessao = ''
let redeNaSessao = false
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
const logado = (id: string, admRede = false) => { idDaSessao = id; redeNaSessao = admRede }
// A sessão lê a linha do usuário a cada ação, como o servidor; o admin_rede passa por usuarioDaRede, como em auth.ts.
const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => {
  const u = await lerLinhaDoUsuario(execRows, idDaSessao)
  return redeNaSessao ? usuarioDaRede({ ...u, gruposAprovacao: [] }, [], null) : u
} } })

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('./devolucao-actions')
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  cancelar = await import('./nfe-propria-actions')
})
afterEach(() => mock.restoreAll())
after(async () => {
  authMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const REGRA: RegraSaida = {
  naturezaOperacao: 'Venda de mercadoria', cfopInterno: '5102', cstIcmsInterno: '00', cfopInterestadual: '6102', cstIcmsInterestadual: '00',
  aliquotaIcmsInterestadual: '12.00', cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '3.0000',
  cstIpi: '99', cstIbsCbs: '000', classTribIbsCbs: '000001', crt: 3, origemFixa: '0',
}
const VALOR = 1000
const dadosDaVenda = (idExterno: string): DadosVendaMoto => ({
  idExterno, ambiente: 'Homologacao', ufEmitente: 'MG',
  cliente: {
    tipoPessoa: 'F', nome: 'COMPRADOR SINTETICO', cpfCnpj: '35281765043',
    endereco: { uf: 'MG', cidade: 'Varginha', logradouro: 'Rua Comprador', numero: '10', bairro: 'Centro', cep: '37000000' },
  },
  moto: { xProd: 'MOTO SINTETICA', codigo: 'MS1', ncm: '87116000', cest: '2600100', unidade: 'UN', origem: '0' },
  valor: VALOR, pagamentos: [{ tipo: 'PagamentoInstantaneoPix', valor: VALOR }], informacoesAdicionais: 'Marca: X\nChassi: Y',
})

const insertId = async (q: ReturnType<typeof sql>) => (await execRows(q))[0].id as string

type Cenario = Base & {
  suffix: string; notaId: string; notaIdExterno: string; chave: string; vendaId: string; vendaNumero: number; motoId: string
  admId: string; vendedorId: string
}

/** Uma Conta com credencial da NG em homologação, uma venda e a NF de saída autorizada há 3 dias. `payload` troca o da nota. */
async function cenario(payload?: unknown, ambienteDaNota: 'Homologacao' | 'Producao' = 'Homologacao'): Promise<Cenario> {
  const suffix = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'NFDEVACAO', nome: suffix, cnpj: cnpjDeTeste() })
  const admId = await semearUsuario(db, base, { papel: 'aux_adm', comConta: true })
  const vendedorId = await semearUsuario(db, base, { papel: 'vendedor', comConta: true })
  const { cifrar } = await import('@/lib/cripto')
  await db.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente)
    values (${base.grupoId}, ${cifrar('credencial-sintetica')}, ${`empresa-sintetica-${suffix}`}, 'Homologacao')`)
  const modeloId = await insertId(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('Teste', ${suffix}, 'autopropelido', '1000W', 'Brushless', '45') returning id`)
  const motoId = await insertId(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${suffix}, ${modeloId}, ${base.lojaId}, 'PRETA', '1', 'vendida', 'vendida') returning id`)
  const pedidoId = await insertId(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${base.lojaId}, ${admId}) returning id`)
  const [venda] = await execRows(sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento, nota_fiscal_saida)
    values (${pedidoId}, ${motoId}, ${base.lojaId}, ${admId}, ${admId}, 'Comprador sintético', '35281765043', ${VALOR}, 'pix', '1234') returning id, numero`)
  const notaIdExterno = `mova-orig-${suffix}`
  const chave = '3'.repeat(44)
  const corpo = payload ?? montarNotaComRegra(dadosDaVenda(notaIdExterno), REGRA)
  const notaId = await insertId(sql`insert into notas_fiscais_saida
      (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, serie, chave, data_autorizacao, payload)
    values (${venda.id}, ${venda.numero}, ${base.grupoId}, ${notaIdExterno}, ${ambienteDaNota}, 'Autorizada', '1234', '1', ${chave},
      now() - interval '3 days', ${JSON.stringify(corpo)}::jsonb) returning id`)
  return { ...base, suffix, notaId, notaIdExterno, chave, vendaId: venda.id, vendaNumero: venda.numero, motoId, admId, vendedorId }
}

type Rede = {
  posts: { id: string; [k: string]: any }[]; gets: string[]; enviados: Set<string>; opcoes: Opcoes
  /** Os DELETEs de cancelamento que chegaram à NG, e o status que a NF tinha no banco nesse instante. */
  deletes: string[]; statusNoDelete: string[]
  /** A empresa de cada POST, na ordem: a que a config do CNPJ da nota devolveu. */
  empresas: string[]
}
type Opcoes = { original: string; post: number; devolucao: string; postRejeita?: boolean; originalRejeita?: boolean; postCorpo?: string }

/** Nota Gateway simulada no fetch: o POST guarda o corpo; a consulta da original e da devolução respondem o que `opcoes` disser. */
function rede(c: Cenario, inicial: Partial<Opcoes> = {}): Rede {
  const r: Rede = { posts: [], gets: [], enviados: new Set(), opcoes: { original: 'Autorizada', post: 200, devolucao: 'Autorizada', ...inicial }, deletes: [], statusNoDelete: [], empresas: [] }
  mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const endereco = new URL(String(input))
    assert.equal(endereco.origin, 'https://api.notagateway.com.br')
    const method = init?.method ?? 'GET'
    if (method === 'POST' && /^\/v2\/empresas\/[^/]+\/nf-e$/.test(endereco.pathname)) {
      r.empresas.push(decodeURIComponent(endereco.pathname.split('/')[3]))
      const corpo = JSON.parse(String(init?.body))
      r.posts.push(corpo)
      if (r.opcoes.postRejeita) throw new TypeError('fetch failed')
      if (r.opcoes.post >= 400 && r.opcoes.postCorpo !== undefined) return new Response(r.opcoes.postCorpo, { status: r.opcoes.post })
      if (r.opcoes.post >= 400) return Response.json([{ codigo: 'GW1', mensagem: 'recusada no teste' }], { status: r.opcoes.post })
      r.enviados.add(corpo.id)
      return new Response(null, { status: r.opcoes.post })
    }
    const caminhoDaNota = /^\/v2\/empresas\/[^/]+\/nf-e\/([^/]+)$/.exec(endereco.pathname)
    if (method === 'DELETE' && caminhoDaNota) {
      const id = decodeURIComponent(caminhoDaNota[1])
      r.deletes.push(id)
      r.statusNoDelete.push(...(await execRows(sql`select status from notas_fiscais_saida where id_externo = ${id}`)).map(l => String(l.status)))
      // Depois do pedido, a consulta da original já diz Cancelada: o acompanhamento para na primeira volta.
      r.opcoes.original = 'Cancelada'
      return new Response(null, { status: 200 })
    }
    if (method === 'GET' && caminhoDaNota) {
      const id = decodeURIComponent(caminhoDaNota[1])
      r.gets.push(id)
      if (id === c.notaIdExterno && r.opcoes.originalRejeita) throw new TypeError('fetch failed')
      if (id === c.notaIdExterno) return Response.json({ status: r.opcoes.original, numero: '1234', serie: '1', chaveAcesso: c.chave, dataAutorizacao: '2026-12-01T12:00:00Z' })
      if (r.enviados.has(id)) {
        return Response.json({ status: r.opcoes.devolucao, numero: '9001', serie: '1', chaveAcesso: '4'.repeat(44), dataAutorizacao: '2026-12-10T12:00:00Z', linkDanfe: 'https://exemplo.invalid/danfe.pdf', linkDownloadXml: 'https://exemplo.invalid/xml' })
      }
      return Response.json([{ codigo: 'NFe0001' }], { status: 400 })
    }
    throw new Error('Requisição externa não prevista no teste')
  })
  return r
}

/** O que a tela manda: os campos fiscais como texto. */
const camposDaTela = (extra: Record<string, unknown> = {}) => ({
  natureza: 'Devolução de venda', cfop: '1411', cstIcms: '60', aliquotaIcms: '', baseIcms: '',
  cstPis: '01', aliquotaPis: '0,65', cstCofins: '01', aliquotaCofins: '3', cstIpi: '', aliquotaIpi: '',
  cstIbsCbs: '000', classTribIbsCbs: '000001', difal: {}, levarVeiculo: false, ...extra,
}) as unknown as import('@/lib/notagateway/devolucao').CamposFiscaisTela

const devolver = (notaId: string, motivo = 'Cliente devolveu a moto') => actions.transmitirDevolucaoAction(notaId, motivo, camposDaTela())
const linhasDaNota = (notaId: string) => execRows(sql`select * from notas_fiscais_devolucao where nota_original_id = ${notaId} order by criado_em`)
const logs = (grupoId: string) => execRows(sql`select detalhe from log_acoes where tipo = 'nf_devolucao' and grupo_id = ${grupoId}`)
const naoExiste = randomUUID()

test('vendedor não emite: frase de permissão e nenhuma chamada à Nota Gateway', async () => {
  const f = await cenario()
  logado(f.vendedorId)
  const r = rede(f)
  const res = await devolver(f.notaId)
  assert.deepEqual([res.ok, erroDe(res)], [false, 'Sem permissão para emitir NF de devolução'])
  assert.equal(r.gets.length + r.posts.length, 0)
  assert.equal((await linhasDaNota(f.notaId)).length, 0)
  for (const p of [await actions.previsualizarDevolucaoAction(f.notaId), await actions.consultarDevolucaoAction(naoExiste), await actions.descartarDevolucaoAction(naoExiste)]) {
    assert.equal(p.ok, false)
    assert.match(erroDe(p), /^Sem permissão para (emitir|consultar|descartar) NF de devolução$/)
  }
})

test('mecânico não prevê, não emite, não consulta nem descarta: frase de permissão e nenhuma chamada à Nota Gateway', async () => {
  const f = await cenario()
  logado(await semearUsuario(db, f, { papel: 'mecanico', comConta: true }))
  const r = rede(f)
  const res = await devolver(f.notaId)
  assert.deepEqual([res.ok, erroDe(res)], [false, 'Sem permissão para emitir NF de devolução'])
  for (const p of [await actions.previsualizarDevolucaoAction(f.notaId), await actions.consultarDevolucaoAction(naoExiste), await actions.descartarDevolucaoAction(naoExiste)]) {
    assert.equal(p.ok, false)
    assert.match(erroDe(p), /^Sem permissão para (emitir|consultar|descartar) NF de devolução$/)
  }
  assert.equal(r.gets.length + r.posts.length, 0)
  assert.equal((await linhasDaNota(f.notaId)).length, 0)
})

test('admin_rede (persona real, por usuarioDaRede) transmite na própria Conta; nota da Conta B recebe a frase de inexistente', async () => {
  const f = await cenario()
  const outra = await cenario()
  logado(await semearUsuario(db, f, { papel: 'admin_rede', rotulo: 'rede', comConta: true }), true)
  const r = rede(f)
  const res = await devolver(f.notaId)
  assert.equal(res.ok, true, erroDe(res))
  assert.equal(r.posts.length, 1)
  const deOutra = await devolver(outra.notaId)
  assert.deepEqual([deOutra.ok, erroDe(deOutra)], [false, 'Nota não encontrada'])
  assert.equal((await linhasDaNota(outra.notaId)).length, 0)
})

test('nota da Conta B, id inexistente e id que não é uuid recebem a mesma frase, sem linha gravada', async () => {
  const a = await cenario()
  const b = await cenario()
  logado(b.admId)
  const r = rede(b)
  const deOutra = await devolver(a.notaId)
  const inexistente = await devolver(naoExiste)
  const invalido = await devolver('não é uuid')
  const naoTexto = await actions.transmitirDevolucaoAction({ x: 1 } as unknown as string, 'm', camposDaTela())
  for (const res of [deOutra, inexistente, invalido, naoTexto]) assert.deepEqual([res.ok, erroDe(res)], [false, 'Nota não encontrada'])
  const previa = await actions.previsualizarDevolucaoAction(a.notaId)
  assert.deepEqual([previa.ok, erroDe(previa)], [false, 'Nota não encontrada'])
  assert.equal(r.gets.length + r.posts.length, 0)
  assert.equal((await linhasDaNota(a.notaId)).length, 0)

  // Devolução da A: a B recebe a mesma frase de um id inexistente, na consulta e no descarte.
  logado(a.admId)
  rede(a)
  assert.equal((await devolver(a.notaId)).ok, true)
  const [d] = await linhasDaNota(a.notaId)
  logado(b.admId)
  for (const id of [d.id, naoExiste, 'x', 42 as unknown as string]) {
    for (const acao of [actions.consultarDevolucaoAction, actions.descartarDevolucaoAction]) {
      const res = await acao(id)
      assert.deepEqual([res.ok, erroDe(res)], [false, 'Devolução não encontrada'])
    }
  }
  assert.equal((await linhasDaNota(a.notaId))[0].status, 'Autorizada', 'a Conta B não mexeu na linha da A')
})

test('pedido forjado: chave, valor, cliente e grupo vêm do banco, não dos campos', async () => {
  const f = await cenario()
  const outra = await cenario()
  logado(f.admId)
  const r = rede(f)
  const forjado = camposDaTela({
    chave: '9'.repeat(44), valor: 1, grupoId: outra.grupoId, notaOriginalId: outra.notaId, idExterno: 'forjado', ambiente: 'Producao',
    cliente: { nome: 'OUTRO' }, itens: [{ valorUnitario: 1 }], nfeReferenciada: [{ chaveAcesso: '9'.repeat(44) }],
  })
  const res = await actions.transmitirDevolucaoAction(f.notaId, 'motivo qualquer', forjado)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(r.posts.length, 1)
  const corpo = r.posts[0]
  assert.deepEqual(corpo.nfeReferenciada, [{ chaveAcesso: f.chave }])
  assert.equal(corpo.itens[0].valorUnitario, VALOR)
  assert.equal(corpo.cliente.nome, 'COMPRADOR SINTETICO')
  assert.equal(corpo.ambienteEmissao, 'Homologacao')
  assert.match(corpo.id, /^mova-homolog-dev-/)
  assert.equal(corpo.enviarPorEmail, false)
  const linhas = await linhasDaNota(f.notaId)
  assert.equal(linhas.length, 1)
  assert.deepEqual([linhas[0].grupo_id, linhas[0].ambiente, linhas[0].emitida_por], [f.grupoId, 'Homologacao', f.admId])
  assert.equal((await linhasDaNota(outra.notaId)).length, 0)
})

test('GET da original responde Cancelada: recusa, sem POST nem linha', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f, { original: 'Cancelada' })
  const res = await devolver(f.notaId)
  assert.equal(res.ok, false)
  assert.match(erroDe(res), /cancelada/)
  assert.equal(r.posts.length, 0)
  assert.equal((await linhasDaNota(f.notaId)).length, 0)
})

test('POST 400 vira Negada com o motivo; o reenvio usa o mesmo id e a recusa anterior fica no log', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f, { post: 400 })
  const res = await devolver(f.notaId)
  assert.equal(res.ok, false)
  assert.match(erroDe(res), /recusada no teste/)
  const [negada] = await linhasDaNota(f.notaId)
  assert.equal(negada.status, 'Negada')
  assert.match(negada.motivo_status, /recusada no teste/)
  assert.equal((await logs(f.grupoId)).length, 1, 'o envio recusado é registrado')

  r.opcoes.post = 200
  const de = await devolver(f.notaId)
  assert.equal(de.ok, true, JSON.stringify(de))
  const linhas = await linhasDaNota(f.notaId)
  assert.equal(linhas.length, 1, 'reenvio na mesma linha')
  assert.equal(r.posts[1].id, r.posts[0].id)
  const reenvio = (await logs(f.grupoId)).map(l => l.detalhe).find(d => d.etapa === 'reenvio')
  assert.ok(reenvio, 'o motivo da recusa que o reenvio apagou fica no log')
  assert.equal(reenvio.statusAnterior, 'Negada')
  assert.match(reenvio.motivoAnterior, /recusada no teste/)
})

test('4xx da Nota Gateway com corpo fora da lista documentada: o texto ecoado não vai à tela, à linha nem ao log', async () => {
  const f = await cenario()
  logado(f.admId)
  const eco = `ECO-${randomUUID()}`
  rede(f, { post: 404, postCorpo: JSON.stringify({ erro: `empresa ${eco} não encontrada em /v2/empresas/${eco}/nf-e` }) })
  const res = await devolver(f.notaId)
  assert.equal(res.ok, false)
  assert.equal(erroDe(res), 'Nota Gateway recusou a nota: HTTP 404')
  const [negada] = await linhasDaNota(f.notaId)
  assert.equal(negada.status, 'Negada')
  assert.equal(negada.motivo_status, 'Nota Gateway recusou a nota: HTTP 404')
  assert.equal(JSON.stringify(await logs(f.grupoId)).includes(eco), false)
})

test('envio aceito e a NG devolve Negada depois: a frase diz que a devolução não foi autorizada, sem atribuir à SEFAZ (#711 D2)', async () => {
  const f = await cenario()
  logado(f.admId)
  rede(f, { devolucao: 'Negada' })
  const res = await devolver(f.notaId)
  assert.equal(res.ok, false)
  assert.match(erroDe(res), /^A devolução não foi autorizada: /)
  assert.doesNotMatch(erroDe(res), /SEFAZ/)
})

test('POST 500 deixa Enviando, e nova transmissão consulta sem fazer outro POST', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f, { post: 500 })
  const res = await devolver(f.notaId)
  assert.equal(res.ok, false)
  assert.equal(res.ok === false && res.devolucao?.status, 'Enviando')
  assert.equal(r.posts.length, 1)
  assert.equal((await linhasDaNota(f.notaId))[0].status, 'Enviando')

  const de = await devolver(f.notaId)
  assert.equal(r.posts.length, 1, 'sem segundo POST')
  assert.equal(de.ok, true)
  assert.equal(de.ok && de.devolucao.status, 'Enviando')
  assert.equal((await linhasDaNota(f.notaId)).length, 1)

  // A NG recebeu a nota depois: a consulta traz o status dela.
  r.enviados.add((await linhasDaNota(f.notaId))[0].id_externo)
  const ultima = await devolver(f.notaId)
  assert.equal(ultima.ok && ultima.devolucao.status, 'Autorizada')
  assert.equal(r.posts.length, 1)
})

test('POST 200 e GET Autorizada: devolução autorizada, log nf_devolucao e a venda não muda', async () => {
  const f = await cenario()
  logado(f.admId)
  const estado = async () => (await execRows(sql`select v.nota_fiscal_saida, m.disponibilidade, m.status, p.status as pedido, n.status as nota
    from vendas v join motos m on m.id = v.moto_id join pedidos_venda p on p.id = v.pedido_venda_id
    join notas_fiscais_saida n on n.venda_id = v.id where v.id = ${f.vendaId}`))[0]
  const antes = await estado()
  const r = rede(f)
  const res = await devolver(f.notaId)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.ok && res.devolucao.status, 'Autorizada')
  assert.equal(res.ok && res.devolucao.numero, '9001')
  assert.equal(r.posts.length, 1)
  const [l] = await linhasDaNota(f.notaId)
  assert.deepEqual([l.status, l.numero, l.chave], ['Autorizada', '9001', '4'.repeat(44)])
  const log = await logs(f.grupoId)
  assert.equal(log.length, 1)
  assert.deepEqual([log[0].detalhe.status, log[0].detalhe.numeroNf, log[0].detalhe.notaOriginalNumero], ['Autorizada', '9001', '1234'])
  assert.deepEqual(await estado(), antes)

  // Autorizada é final: outra devolução da mesma nota é recusada, sem POST.
  const outra = await devolver(f.notaId)
  assert.deepEqual([outra.ok, erroDe(outra)], [false, 'Já existe uma devolução desta nota'])
  assert.equal(r.posts.length, 1)
})

test('devolução autorizada: a data de autorização vai à Conta A; a Conta B não acha a devolução pelo id', async () => {
  const a = await cenario()
  logado(a.admId)
  rede(a)
  const res = await devolver(a.notaId)
  assert.equal(res.ok && res.devolucao.dataAutorizacao, '2026-12-10T12:00:00.000Z')

  const b = await cenario()
  logado(b.admId)
  rede(b)
  const [d] = await linhasDaNota(a.notaId)
  const deOutra = await actions.consultarDevolucaoAction(d.id)
  assert.deepEqual([deOutra.ok, erroDe(deOutra)], [false, 'Devolução não encontrada'])
  assert.equal(deOutra.ok === false && deOutra.devolucao, undefined)
})

test('prévia: a Conta B pede a nota da A e recebe a frase de inexistente, sem a devolução nem a data de autorização dela', async () => {
  const a = await cenario()
  logado(a.admId)
  rede(a)
  assert.equal((await devolver(a.notaId)).ok, true)

  const b = await cenario()
  logado(b.admId)
  rede(b)
  const previa = await actions.previsualizarDevolucaoAction(a.notaId)
  assert.deepEqual([previa.ok, erroDe(previa)], [false, 'Nota não encontrada'])
  assert.doesNotMatch(JSON.stringify(previa), /devolucoes|dataAutorizacao|2026-12-10/)
})

test('ambiente da credencial diferente do da nota: recusa sem POST nem linha', async () => {
  const f = await cenario(undefined, 'Producao')
  logado(f.admId)
  const r = rede(f)
  const res = await devolver(f.notaId)
  assert.equal(res.ok, false)
  assert.match(erroDe(res), /Esta nota é de produção e o grupo está em homologação/)
  assert.equal(r.posts.length, 0)
  assert.equal((await linhasDaNota(f.notaId)).length, 0)
})

test('motivo e campos inválidos recusam antes de qualquer chamada', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f)
  assert.match(erroDe(await devolver(f.notaId, '   ')), /motivo/)
  assert.match(erroDe(await actions.transmitirDevolucaoAction(f.notaId, 'm', camposDaTela({ cfop: '' }))), /CFOP/)
  assert.match(erroDe(await actions.transmitirDevolucaoAction(f.notaId, 'm', camposDaTela({ cfop: '5101' }))), /entrada/)
  assert.equal(r.gets.length + r.posts.length, 0)
})

test('nota sem os dados da venda no payload: prévia e envio respondem com erro claro, sem lançar', async () => {
  const f = await cenario({})
  logado(f.admId)
  const r = rede(f)
  const previa = await actions.previsualizarDevolucaoAction(f.notaId)
  assert.equal(previa.ok, false)
  assert.match(erroDe(previa), /não tem os dados da venda/)
  const res = await devolver(f.notaId)
  assert.match(erroDe(res), /não tem os dados da venda/)
  assert.equal(r.posts.length, 0)
  assert.equal((await linhasDaNota(f.notaId)).length, 0)
})

test('prévia: dados da original, campos iniciais com CFOP vazio e podeEmitir fechado com devolução viva', async () => {
  const f = await cenario()
  logado(f.admId)
  rede(f)
  const previa = await actions.previsualizarDevolucaoAction(f.notaId)
  assert.equal(previa.ok, true, JSON.stringify(previa))
  if (!previa.ok) return
  assert.deepEqual([previa.original.numero, previa.original.serie, previa.original.cliente, previa.original.valor], ['1234', '1', 'COMPRADOR SINTETICO', VALOR])
  assert.equal(previa.original.chassi, f.suffix, 'o chassi sai da moto da venda')
  assert.equal(previa.campos.cfop, '')
  assert.deepEqual([previa.interestadual, previa.ciclomotor, previa.podeEmitir, previa.devolucoes.length], [false, false, null, 0])

  // Enviando fica viva: a tela não oferece a segunda.
  rede(f, { post: 500 })
  await devolver(f.notaId)
  const depois = await actions.previsualizarDevolucaoAction(f.notaId)
  assert.equal(depois.ok && depois.podeEmitir, 'Já existe uma devolução desta nota')
  assert.equal(depois.ok && depois.devolucoes.length, 1)
})

test('NF de venda sem a classificação do IBS/CBS: a prévia já fecha o botão, e transmitir recusa sem gravar nem chamar a NG', async () => {
  const f = await cenario(montarNotaComRegra(dadosDaVenda('mova-orig-sem-classificacao'), { ...REGRA, cstIbsCbs: null, classTribIbsCbs: null }))
  logado(f.admId)
  const r = rede(f)
  const previa = await actions.previsualizarDevolucaoAction(f.notaId)
  assert.equal(previa.ok && previa.podeEmitir, VENDA_SEM_CLASSIFICACAO_IBSCBS)
  assert.equal(previa.ok && previa.campos.classTribIbsCbs, '')

  // A tela não tem o campo: o pedido leva o que a prévia trouxe, vazio.
  const res = await actions.transmitirDevolucaoAction(f.notaId, 'Cliente devolveu a moto', camposDaTela({ cstIbsCbs: '', classTribIbsCbs: '' }))
  assert.deepEqual([res.ok, erroDe(res)], [false, VENDA_SEM_CLASSIFICACAO_IBSCBS])
  assert.equal((await linhasDaNota(f.notaId)).length, 0)
  assert.deepEqual([r.posts.length, r.gets.length], [0, 0])
})

// A tela não tem o campo da classificação: uma chamada direta à action com outro valor não pode furar a trava nem trocar o da venda.
test('pedido forjado com classificação do IBS/CBS numa venda que saiu sem ela: recusa, sem linha nem chamada à NG', async () => {
  const f = await cenario(montarNotaComRegra(dadosDaVenda('mova-orig-forjada-sem'), { ...REGRA, cstIbsCbs: null, classTribIbsCbs: null }))
  logado(f.admId)
  const r = rede(f)
  const res = await actions.transmitirDevolucaoAction(f.notaId, 'Cliente devolveu a moto', camposDaTela({ classTribIbsCbs: '999999' }))
  assert.deepEqual([res.ok, erroDe(res)], [false, VENDA_SEM_CLASSIFICACAO_IBSCBS])
  assert.equal((await linhasDaNota(f.notaId)).length, 0)
  assert.deepEqual([r.posts.length, r.gets.length], [0, 0])
})

test('pedido forjado com outra classificação do IBS/CBS: a nota sai com a da venda', async () => {
  const f = await cenario(montarNotaComRegra(dadosDaVenda('mova-orig-forjada-com'), { ...REGRA, classTribIbsCbs: '011003' }))
  logado(f.admId)
  const r = rede(f)
  const res = await actions.transmitirDevolucaoAction(f.notaId, 'Cliente devolveu a moto', camposDaTela({ classTribIbsCbs: '999999' }))
  assert.equal(res.ok, true, erroDe(res))
  assert.equal(r.posts.length, 1)
  assert.equal(r.posts[0].itens[0].impostos.ibsCbs.classificacaoTributaria, '011003')
})

// A tela também não tem o campo do CST do IBS/CBS: ele sai só da NF de venda, como a classificação.
test('pedido forjado com outro CST do IBS/CBS: a nota sai com o CST da venda', async () => {
  const f = await cenario(montarNotaComRegra(dadosDaVenda('mova-orig-forjada-cst-com'), { ...REGRA, cstIbsCbs: '200' }))
  logado(f.admId)
  const r = rede(f)
  const res = await actions.transmitirDevolucaoAction(f.notaId, 'Cliente devolveu a moto', camposDaTela({ cstIbsCbs: '410' }))
  assert.equal(res.ok, true, erroDe(res))
  assert.equal(r.posts.length, 1)
  assert.equal(r.posts[0].itens[0].impostos.ibsCbs.situacaoTributaria, '200')
})

test('venda sem CST do IBS/CBS: o CST do pedido forjado não vai na nota', async () => {
  const f = await cenario(montarNotaComRegra(dadosDaVenda('mova-orig-forjada-cst-sem'), { ...REGRA, cstIbsCbs: null }))
  logado(f.admId)
  const r = rede(f)
  const res = await actions.transmitirDevolucaoAction(f.notaId, 'Cliente devolveu a moto', camposDaTela({ cstIbsCbs: '410' }))
  assert.equal(res.ok, true, erroDe(res))
  assert.equal(r.posts.length, 1)
  assert.equal(r.posts[0].itens[0].impostos.ibsCbs.situacaoTributaria, undefined)
  assert.equal(r.posts[0].itens[0].impostos.ibsCbs.classificacaoTributaria, '000001')
})

test('descartar: só Enviando há 15 minutos e com a NG sem conhecer o id; se ela conhece, atualiza e não descarta', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f, { post: 500 })
  await devolver(f.notaId)
  const [d] = await linhasDaNota(f.notaId)

  const cedo = await actions.descartarDevolucaoAction(d.id)
  assert.equal(cedo.ok, false)
  assert.match(erroDe(cedo), /15 minutos/)

  await db.execute(sql`update notas_fiscais_devolucao set atualizado_em = now() - interval '20 minutes' where id = ${d.id}`)
  r.enviados.add(d.id_externo)
  const conhecida = await actions.descartarDevolucaoAction(d.id)
  assert.equal(conhecida.ok, false)
  assert.match(erroDe(conhecida), /tem esta devolução/)
  assert.equal((await linhasDaNota(f.notaId))[0].status, 'Autorizada', 'o status da NG foi gravado')

  // A consulta que achou a nota renovou atualizado_em: volta a ficar velha para o descarte valer.
  await db.execute(sql`update notas_fiscais_devolucao set status = 'Enviando', atualizado_em = now() - interval '20 minutes' where id = ${d.id}`)
  r.enviados.delete(d.id_externo)
  const ok = await actions.descartarDevolucaoAction(d.id)
  assert.equal(ok.ok && ok.devolucao.status, 'Descartada')

  // A vez liberou: nova devolução, com id novo.
  r.opcoes.post = 200
  const nova = await devolver(f.notaId)
  assert.equal(nova.ok, true, JSON.stringify(nova))
  assert.equal((await linhasDaNota(f.notaId)).length, 2)
  assert.notEqual(r.posts[r.posts.length - 1].id, d.id_externo)
})

test('descartar conta a idade do último envio, não da criação: reenvio de linha velha não se descarta', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f, { post: 400 })
  await devolver(f.notaId)
  const [d] = await linhasDaNota(f.notaId)
  assert.equal(d.status, 'Negada')
  // A linha nasceu e foi recusada há um dia; o reenvio de agora volta a Enviando só renovando atualizado_em.
  await db.execute(sql`update notas_fiscais_devolucao set criado_em = now() - interval '1 day', atualizado_em = now() - interval '1 day' where id = ${d.id}`)
  r.opcoes.post = 500
  const reenvio = await devolver(f.notaId)
  assert.equal(reenvio.ok === false && reenvio.devolucao?.status, 'Enviando')
  assert.equal(r.posts[1].id, r.posts[0].id, 'reenvio na mesma linha')

  const gets = r.gets.length
  const cedo = await actions.descartarDevolucaoAction(d.id)
  assert.equal(cedo.ok, false)
  assert.match(erroDe(cedo), /15 minutos/)
  assert.equal(r.gets.length, gets, 'recusou antes de consultar a NG')
  const [l] = await linhasDaNota(f.notaId)
  assert.equal(l.status, 'Enviando')
  assert.ok(new Date(cedo.ok === false && cedo.devolucao ? cedo.devolucao.enviandoDesde : 0).getTime() > Date.now() - 60_000, 'enviandoDesde é o do reenvio')
})

test('podeDescartar da devolução na prévia: falso com Enviando recente, verdadeiro com Enviando há 20 minutos', async () => {
  const f = await cenario()
  logado(f.admId)
  rede(f, { post: 500 })
  await devolver(f.notaId)
  const [d] = await linhasDaNota(f.notaId)

  const recente = await actions.previsualizarDevolucaoAction(f.notaId)
  assert.ok(recente.ok && recente.devolucoes.length === 1, JSON.stringify(recente))
  assert.equal(recente.ok && recente.devolucoes[0].podeDescartar, false)

  await db.execute(sql`update notas_fiscais_devolucao set atualizado_em = now() - interval '20 minutes' where id = ${d.id}`)
  const presa = await actions.previsualizarDevolucaoAction(f.notaId)
  assert.ok(presa.ok && presa.devolucoes.length === 1, JSON.stringify(presa))
  assert.equal(presa.ok && presa.devolucoes[0].podeDescartar, true)
})

test('erro de rede no POST: a linha fica Enviando e a tela recebe a frase genérica, sem o erro cru', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f, { postRejeita: true })
  const res = await devolver(f.notaId)
  assert.equal(res.ok, false)
  assert.equal(erroDe(res), 'Não foi possível concluir. Tente de novo.')
  assert.equal(res.ok === false && res.devolucao?.status, 'Enviando')
  assert.equal(r.posts.length, 1)
  assert.equal((await linhasDaNota(f.notaId))[0].status, 'Enviando')
})

test('rede cai na consulta da original: sem linha e sem POST', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f, { originalRejeita: true })
  const res = await devolver(f.notaId)
  assert.deepEqual([res.ok, erroDe(res)], [false, 'Não foi possível concluir. Tente de novo.'])
  assert.equal(r.posts.length, 0)
  assert.equal((await linhasDaNota(f.notaId)).length, 0)
})

test('reenvio que a Nota Gateway já tem autorizado: grava o que ela diz e não faz outro POST', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f, { post: 400 })
  await devolver(f.notaId)
  const [d] = await linhasDaNota(f.notaId)
  assert.equal(d.status, 'Negada')
  // Lá o POST de verdade foi autorizado, e o Negada local é velho.
  r.opcoes.post = 200
  r.enviados.add(d.id_externo)
  const res = await devolver(f.notaId)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.ok && res.devolucao.status, 'Autorizada')
  assert.equal(r.posts.length, 1, 'sem novo POST')
  const linhas = await linhasDaNota(f.notaId)
  assert.equal(linhas.length, 1)
  assert.deepEqual([linhas[0].status, linhas[0].numero], ['Autorizada', '9001'])
})

test('id novo que a Nota Gateway já conhece não se reusa: o POST sai com o próximo sufixo', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f)
  r.enviados.add(`mova-homolog-dev-${f.vendaNumero}-1`)
  const res = await devolver(f.notaId)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(r.posts.length, 1)
  assert.equal(r.posts[0].id, `mova-homolog-dev-${f.vendaNumero}-2`)
  assert.equal((await linhasDaNota(f.notaId))[0].id_externo, `mova-homolog-dev-${f.vendaNumero}-2`)
})

test('log: o descarte e a primeira consulta que acha Autorizada ganham linha; consultar de novo não repete', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f, { post: 500 })
  await devolver(f.notaId)
  const [d] = await linhasDaNota(f.notaId)
  const etapas = async () => (await logs(f.grupoId)).map(l => l.detalhe.etapa ?? 'envio').sort()
  assert.deepEqual(await etapas(), [], 'o 500 não registra: a linha só ficou Enviando')

  r.enviados.add(d.id_externo)
  assert.equal((await actions.consultarDevolucaoAction(d.id)).ok, true)
  assert.deepEqual(await etapas(), ['consulta'])
  const consulta = (await logs(f.grupoId))[0].detalhe
  assert.deepEqual([consulta.status, consulta.numeroNf, consulta.notaOriginalNumero, consulta.origem], ['Autorizada', '9001', '1234', 'mova'])
  await actions.consultarDevolucaoAction(d.id)
  assert.deepEqual(await etapas(), ['consulta'], 'sem troca de status, sem nova linha')

  // Descarte: de outra devolução (outra venda), com o autor no log.
  const g = await cenario()
  logado(g.admId)
  const rg = rede(g, { post: 500 })
  await devolver(g.notaId)
  const [dg] = await linhasDaNota(g.notaId)
  await db.execute(sql`update notas_fiscais_devolucao set atualizado_em = now() - interval '20 minutes' where id = ${dg.id}`)
  assert.equal((await actions.descartarDevolucaoAction(dg.id)).ok, true)
  const log = (await execRows(sql`select usuario_id, detalhe from log_acoes where tipo = 'nf_devolucao' and grupo_id = ${g.grupoId}`))
  assert.equal(log.length, 1)
  assert.deepEqual([log[0].usuario_id, log[0].detalhe.etapa, log[0].detalhe.status], [g.admId, 'descarte', 'Descartada'])
  assert.equal(rg.posts.length, 1)
})

test('devolução que fica Enviando e é autorizada depois pela consulta: o PDF e o XML (linkDownloadXml da NG) voltam e ficam gravados (#706 C9)', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f, { post: 500 })
  await devolver(f.notaId)
  const [d] = await linhasDaNota(f.notaId)
  assert.deepEqual([d.status, d.link_danfe, d.link_xml], ['Enviando', null, null])
  r.enviados.add(d.id_externo)
  const consultada = await actions.consultarDevolucaoAction(d.id)
  assert.deepEqual(consultada.ok ? [consultada.devolucao.linkDanfe, consultada.devolucao.linkXml] : [], ['https://exemplo.invalid/danfe.pdf', 'https://exemplo.invalid/xml'])
  const [linha] = await linhasDaNota(f.notaId)
  assert.deepEqual([linha.status, linha.link_danfe, linha.link_xml], ['Autorizada', 'https://exemplo.invalid/danfe.pdf', 'https://exemplo.invalid/xml'])
})

test('devolução autorizada pelo acompanhamento do envio: o PDF e o XML (linkDownloadXml da NG) saem gravados, sem consultar (#706 C9)', async () => {
  const f = await cenario()
  logado(f.admId)
  rede(f)
  const enviada = await devolver(f.notaId)
  assert.equal(enviada.ok, true, JSON.stringify(enviada))
  assert.deepEqual(enviada.ok ? [enviada.devolucao.linkDanfe, enviada.devolucao.linkXml] : [], ['https://exemplo.invalid/danfe.pdf', 'https://exemplo.invalid/xml'])
  const [linha] = await linhasDaNota(f.notaId)
  assert.deepEqual([linha.status, linha.link_danfe, linha.link_xml], ['Autorizada', 'https://exemplo.invalid/danfe.pdf', 'https://exemplo.invalid/xml'])
})


// Cancelamento x devolução na mesma NF (#720): a fila da linha da NF decide quem chega à Nota Gateway.
const comPrazoAberto = (notaId: string) => db.execute(sql`update notas_fiscais_saida set data_autorizacao = now() where id = ${notaId}`)
const linhasDeDevolucao = (notaId: string) => execRows(sql`select id from notas_fiscais_devolucao where nota_original_id = ${notaId}`)
const FRASE_CANCELAMENTO_COM_DEVOLUCAO = 'Esta NF tem NF de devolução: não dá para cancelar'
const FRASE_DEVOLUCAO_COM_CANCELAMENTO = 'Esta NF tem um cancelamento em andamento. Consulte o resultado antes de emitir a devolução.'

test('devolução gravada primeiro: o cancelamento espera a trava, recusa com a frase e não chama a NG (#720 C1, C4)', async () => {
  const c = await cenario()
  await comPrazoAberto(c.notaId)
  logado(c.admId)
  const ng = rede(c)
  const s = await sessaoQueSegura(url!)
  const pendentes: Promise<unknown>[] = []
  try {
    await s.travar('select id from notas_fiscais_saida where id = $1 for update', [c.notaId])
    const devolve = devolver(c.notaId)
    pendentes.push(devolve)
    const devolvendo = await novoEsperando(s, [s.pid])
    const cancela = cancelar.cancelarNfePropriaAction(c.notaId, 'venda desfeita')
    pendentes.push(cancela)
    await novoEsperando(s, [devolvendo])
    await s.soltar()
    const [rd, rc] = await Promise.all([devolve, cancela])
    assert.equal(rd.ok, true, erroDe(rd))
    assert.deepEqual([rc.ok, rc.ok ? '' : rc.error], [false, FRASE_CANCELAMENTO_COM_DEVOLUCAO])
    assert.deepEqual(ng.deletes, [])
    assert.equal(ng.posts.length, 1)
    assert.equal((await linhasDeDevolucao(c.notaId)).length, 1)
  } finally {
    await s.fim()
    await Promise.allSettled(pendentes)
  }
})

test('cancelamento gravado primeiro: a devolução espera a trava, recusa com a frase e não faz POST (#720 C2, C4)', async () => {
  const c = await cenario()
  await comPrazoAberto(c.notaId)
  logado(c.admId)
  const ng = rede(c)
  const s = await sessaoQueSegura(url!)
  const pendentes: Promise<unknown>[] = []
  try {
    await s.travar('select id from notas_fiscais_saida where id = $1 for update', [c.notaId])
    const cancela = cancelar.cancelarNfePropriaAction(c.notaId, 'venda desfeita')
    pendentes.push(cancela)
    const cancelando = await novoEsperando(s, [s.pid])
    const devolve = devolver(c.notaId)
    pendentes.push(devolve)
    await novoEsperando(s, [cancelando])
    await s.soltar()
    const [rc, rd] = await Promise.all([cancela, devolve])
    assert.equal(rc.ok, true, erroDe(rc))
    assert.deepEqual([rd.ok, rd.ok ? '' : rd.error], [false, FRASE_DEVOLUCAO_COM_CANCELAMENTO])
    assert.equal(ng.deletes.length, 1)
    assert.deepEqual(ng.statusNoDelete, ['SolicitandoCancelamento'], 'a marca já estava gravada quando o DELETE saiu')
    assert.deepEqual(ng.posts, [])
    assert.deepEqual(await linhasDeDevolucao(c.notaId), [])
  } finally {
    await s.fim()
    await Promise.allSettled(pendentes)
  }
})

test('Conta B: a NF da Conta A responde "Nota não encontrada" sem entrar na trava dela, porque a Conta barra antes do lock; id inexistente recebe a mesma frase (#720 C5)', async () => {
  const a = await cenario()
  const b = await cenario()
  await comPrazoAberto(a.notaId)
  const ng = rede(a)
  const s = await sessaoQueSegura(url!)
  try {
    await s.travar('select id from notas_fiscais_saida where id = $1 for update', [a.notaId])
    logado(b.admId)
    const cancelou = await cancelar.cancelarNfePropriaAction(a.notaId, 'venda desfeita')
    const devolveu = await devolver(a.notaId)
    const inexistente = await cancelar.cancelarNfePropriaAction(randomUUID(), 'venda desfeita')
    assert.deepEqual(cancelou, { ok: false, error: 'Nota não encontrada' })
    assert.deepEqual(devolveu, { ok: false, error: 'Nota não encontrada' })
    assert.deepEqual(inexistente, cancelou)
    assert.deepEqual([ng.deletes, ng.posts], [[], []])
  } finally {
    await s.fim()
  }
})

test('NF já marcada com cancelamento em andamento: a devolução recusa antes de qualquer chamada à NG (#720 C2, 6a)', async () => {
  const c = await cenario()
  await comPrazoAberto(c.notaId)
  await db.execute(sql`update notas_fiscais_saida set status = 'SolicitandoCancelamento' where id = ${c.notaId}`)
  logado(c.admId)
  const ng = rede(c)
  assert.deepEqual(await devolver(c.notaId), { ok: false, error: 'Esta NF está com cancelamento em andamento: aguarde o resultado' })
  assert.deepEqual([ng.posts, ng.gets], [[], []])
  assert.deepEqual(await linhasDeDevolucao(c.notaId), [])
})

test('marca gravada enquanto a devolução espera a trava: ela recusa com a frase de cancelamento em andamento, sem POST (#720 C2, 6b)', async () => {
  const c = await cenario()
  await comPrazoAberto(c.notaId)
  logado(c.admId)
  const ng = rede(c)
  const s = await sessaoQueSegura(url!)
  const pendentes: Promise<unknown>[] = []
  try {
    await s.travar('select id from notas_fiscais_saida where id = $1 for update', [c.notaId])
    const devolve = devolver(c.notaId)
    pendentes.push(devolve)
    await novoEsperando(s, [s.pid])
    // A pré-checagem da devolução já passou: a marca entra agora, pela outra sessão, e a trava da devolução é que tem de recusar.
    await s.travar("update notas_fiscais_saida set status = 'SolicitandoCancelamento' where id = $1", [c.notaId])
    await s.soltar()
    const rd = await devolve
    assert.deepEqual([rd.ok, rd.ok ? '' : rd.error], [false, FRASE_DEVOLUCAO_COM_CANCELAMENTO])
    assert.deepEqual([ng.posts, ng.deletes], [[], []])
    assert.deepEqual(await linhasDeDevolucao(c.notaId), [])
  } finally {
    await s.fim()
    await Promise.allSettled(pendentes)
  }
})

test('CancelamentoNegado não trava a devolução: a NF que a NG recusou o cancelamento ainda devolve (#720 C2, 7)', async () => {
  const c = await cenario()
  await db.execute(sql`update notas_fiscais_saida set status = 'CancelamentoNegado' where id = ${c.notaId}`)
  logado(c.admId)
  const ng = rede(c, { original: 'CancelamentoNegado' })
  const rd = await devolver(c.notaId)
  assert.equal(rd.ok, true, erroDe(rd))
  assert.equal(ng.posts.length, 1)
})

const statusDaNota = (notaId: string) => execRows(sql`select status from notas_fiscais_saida where id = ${notaId}`).then(l => String(l[0].status))
/** A marca como o commit de `marcarCancelamento` a deixa: `minutos` atrás. */
const marcarComo = (notaId: string, minutos: number) => db.execute(sql`update notas_fiscais_saida
  set status = 'SolicitandoCancelamento', cancelamento_em = now() - make_interval(mins => ${minutos}) where id = ${notaId}`)

test('B1: a consulta com a NF marcada e a NG ainda Autorizada não apaga a marca, e a devolução segue recusada (#720 B1)', async () => {
  const c = await cenario()
  await comPrazoAberto(c.notaId)
  await marcarComo(c.notaId, 0)
  logado(c.admId)
  const ng = rede(c)
  assert.equal((await cancelar.consultarNfePropriaAction(c.notaId)).ok, true)
  assert.equal(ng.gets.length, 1, 'a consulta chegou à NG')
  assert.equal(await statusDaNota(c.notaId), 'SolicitandoCancelamento')
  assert.deepEqual(await devolver(c.notaId), { ok: false, error: 'Esta NF está com cancelamento em andamento: aguarde o resultado' })
  assert.deepEqual(ng.posts, [])
})

test('consulta com a marca na trava: espera a outra sessão, e depois do commit a marca não é apagada (#720 B1, D1)', async () => {
  const c = await cenario()
  await comPrazoAberto(c.notaId)
  logado(c.admId)
  const ng = rede(c)
  const s = await sessaoQueSegura(url!)
  const pendentes: Promise<unknown>[] = []
  try {
    await s.travar("update notas_fiscais_saida set status = 'SolicitandoCancelamento', cancelamento_em = now() where id = $1", [c.notaId])
    const consulta = cancelar.consultarNfePropriaAction(c.notaId)
    pendentes.push(consulta)
    await novoEsperando(s, [s.pid])
    await s.soltar()
    assert.equal((await consulta).ok, true)
    assert.equal(await statusDaNota(c.notaId), 'SolicitandoCancelamento')
    assert.equal(ng.gets.length, 1, 'a consulta chegou à NG antes de esperar a trava')
  } finally {
    await s.fim()
    await Promise.allSettled(pendentes)
  }
})

test('marca de 14 minutos: a consulta que diz Autorizada ainda segura a NF em cancelamento (#720)', async () => {
  const c = await cenario()
  await comPrazoAberto(c.notaId)
  await marcarComo(c.notaId, 14)
  logado(c.admId)
  rede(c)
  assert.equal((await cancelar.consultarNfePropriaAction(c.notaId)).ok, true)
  assert.equal(await statusDaNota(c.notaId), 'SolicitandoCancelamento')
})

test('marca de 15 minutos: a consulta que diz Autorizada devolve a NF, e a devolução passa (#720)', async () => {
  const c = await cenario()
  await comPrazoAberto(c.notaId)
  await marcarComo(c.notaId, 15)
  logado(c.admId)
  const ng = rede(c)
  assert.equal((await cancelar.consultarNfePropriaAction(c.notaId)).ok, true)
  assert.equal(await statusDaNota(c.notaId), 'Autorizada')
  const rd = await devolver(c.notaId)
  assert.equal(rd.ok, true, erroDe(rd))
  assert.equal(ng.posts.length, 1)
})

// Põe a nota original no CNPJ B para exercitar a seleção pelo emissor, ainda que o grupo tenha a configuração de A.
async function originalNoSegundoCnpj(f: Cenario): Promise<string> {
  const cnpjB = await semearSegundoCnpj(db, f.grupoId)
  await execRows(sql`update notas_fiscais_saida set cnpj_grupo_id = ${cnpjB} where id = ${f.notaId}`)
  return cnpjB
}

async function configDoSegundoCnpj(f: Cenario, cnpjB: string): Promise<string> {
  const empresaB = `empresa-sintetica-B-${f.suffix}`
  await execRows(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente)
    values (${f.grupoId}, ${cnpjB}, ${empresaB}, 'Homologacao')`)
  return empresaB
}

test('NF de B com a config só do 1º CNPJ (A): a devolução recusa com a frase de configuração, sem POST nem linha (#628 S41)', async () => {
  const f = await cenario()
  const cnpjB = await originalNoSegundoCnpj(f)
  logado(f.admId)
  const r = rede(f)
  assert.equal(erroDe(await devolver(f.notaId)), `Esta NF é do CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjB))}, que está sem empresa na Nota Gateway. Peça à administração.`)
  assert.equal(r.posts.length, 0)
  assert.equal((await linhasDaNota(f.notaId)).length, 0)
})

test('NF de B com os dois CNPJs configurados: o POST sai para a empresa de B (#628 S41)', async () => {
  const f = await cenario()
  const empresaB = await configDoSegundoCnpj(f, await originalNoSegundoCnpj(f))
  logado(f.admId)
  const r = rede(f)
  const res = await devolver(f.notaId)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.deepEqual(r.empresas, [empresaB])
})

test('devolução da NF de B grava o CNPJ B, o da original (#628 D5)', async () => {
  const f = await cenario()
  const cnpjB = await originalNoSegundoCnpj(f)
  await configDoSegundoCnpj(f, cnpjB)
  logado(f.admId)
  rede(f)
  const res = await devolver(f.notaId)
  assert.equal(res.ok, true, JSON.stringify(res))
  const [l] = await linhasDaNota(f.notaId)
  assert.equal(l.cnpj_grupo_id, cnpjB)
})

// Simula a perda da credencial de B depois do envio, mantendo a credencial de A.
async function devolucaoDeBComConfigSoDeA(f: Cenario): Promise<{ id: string; r: Rede; cnpjB: string }> {
  const cnpjB = await originalNoSegundoCnpj(f)
  await configDoSegundoCnpj(f, cnpjB)
  logado(f.admId)
  const r = rede(f, { post: 500 })
  await devolver(f.notaId)
  await execRows(sql`delete from notagateway_config where cnpj_grupo_id = ${cnpjB}`)
  const [d] = await linhasDaNota(f.notaId)
  return { id: d.id, r, cnpjB }
}

test('consultar devolução de B com a config só de A: recusa com a frase de configuração, sem chamada à NG (#628)', async () => {
  const f = await cenario()
  const { id, r, cnpjB } = await devolucaoDeBComConfigSoDeA(f)
  const gets = r.gets.length
  assert.equal(erroDe(await actions.consultarDevolucaoAction(id)), `Esta NF é do CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjB))}, que está sem empresa na Nota Gateway. Peça à administração.`)
  assert.equal(r.gets.length, gets, 'nenhuma consulta saiu para a Nota Gateway')
})

test('descartar devolução de B com a config só de A: recusa com a frase de configuração, sem chamada à NG e sem descartar (#628)', async () => {
  const f = await cenario()
  const { id, r, cnpjB } = await devolucaoDeBComConfigSoDeA(f)
  await db.execute(sql`update notas_fiscais_devolucao set atualizado_em = now() - interval '20 minutes' where id = ${id}`)
  const gets = r.gets.length
  assert.equal(erroDe(await actions.descartarDevolucaoAction(id)), `Esta NF é do CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjB))}, que está sem empresa na Nota Gateway. Peça à administração.`)
  assert.equal(r.gets.length, gets, 'nenhuma consulta saiu para a Nota Gateway')
  assert.equal((await linhasDaNota(f.notaId))[0].status, 'Enviando', 'a linha não foi descartada')
})

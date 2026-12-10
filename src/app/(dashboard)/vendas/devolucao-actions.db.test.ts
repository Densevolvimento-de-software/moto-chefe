// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Só o fetch (Nota Gateway) é simulado; as actions rodam no banco de verdade, com a sessão lida do banco.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { lerLinhaDoUsuario } from '@/test/sessao'
import { montarNfeVendaMoto, type DadosVendaMoto, type RegraSaida } from '@/lib/notagateway/payload'
import { idExternoDevolucao } from '@/lib/notagateway/devolucao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'a'.repeat(64)

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let actions: typeof import('./devolucao-actions')
let idDaSessao = ''
const logado = (id: string) => { idDaSessao = id }
// A sessão lê a linha do usuário a cada ação, como o servidor.
const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => lerLinhaDoUsuario(execRows, idDaSessao) } })

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('./devolucao-actions')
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
  const corpo = payload ?? montarNfeVendaMoto(dadosDaVenda(notaIdExterno), REGRA)
  const notaId = await insertId(sql`insert into notas_fiscais_saida
      (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, serie, chave, data_autorizacao, payload)
    values (${venda.id}, ${venda.numero}, ${base.grupoId}, ${notaIdExterno}, ${ambienteDaNota}, 'Autorizada', '1234', '1', ${chave},
      now() - interval '3 days', ${JSON.stringify(corpo)}::jsonb) returning id`)
  return { ...base, suffix, notaId, notaIdExterno, chave, vendaId: venda.id, vendaNumero: venda.numero, motoId, admId, vendedorId }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rede = { posts: { id: string; [k: string]: any }[]; gets: string[]; enviados: Set<string>; opcoes: Opcoes }
type Opcoes = { original: string; post: number; devolucao: string; postRejeita?: boolean; originalRejeita?: boolean }

/** Nota Gateway simulada no fetch: o POST guarda o corpo; a consulta da original e da devolução respondem o que `opcoes` disser. */
function rede(c: Cenario, inicial: Partial<Opcoes> = {}): Rede {
  const r: Rede = { posts: [], gets: [], enviados: new Set(), opcoes: { original: 'Autorizada', post: 200, devolucao: 'Autorizada', ...inicial } }
  mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const endereco = new URL(String(input))
    assert.equal(endereco.origin, 'https://api.notagateway.com.br')
    const method = init?.method ?? 'GET'
    if (method === 'POST' && /^\/v2\/empresas\/[^/]+\/nf-e$/.test(endereco.pathname)) {
      const corpo = JSON.parse(String(init?.body))
      r.posts.push(corpo)
      if (r.opcoes.postRejeita) throw new TypeError('fetch failed')
      if (r.opcoes.post >= 400) return Response.json([{ codigo: 'GW1', mensagem: 'recusada no teste' }], { status: r.opcoes.post })
      r.enviados.add(corpo.id)
      return new Response(null, { status: r.opcoes.post })
    }
    const consulta = /^\/v2\/empresas\/[^/]+\/nf-e\/([^/]+)$/.exec(endereco.pathname)
    if (method === 'GET' && consulta) {
      const id = decodeURIComponent(consulta[1])
      r.gets.push(id)
      if (id === c.notaIdExterno && r.opcoes.originalRejeita) throw new TypeError('fetch failed')
      if (id === c.notaIdExterno) return Response.json({ status: r.opcoes.original, numero: '1234', serie: '1', chaveAcesso: c.chave, dataAutorizacao: '2026-12-01T12:00:00Z' })
      if (r.enviados.has(id)) {
        return Response.json({ status: r.opcoes.devolucao, numero: '9001', serie: '1', chaveAcesso: '4'.repeat(44), dataAutorizacao: '2026-12-10T12:00:00Z', linkDanfe: 'https://exemplo.invalid/danfe.pdf' })
      }
      return Response.json([{ codigo: 'NFe0001' }], { status: 400 })
    }
    throw new Error('Requisição externa não prevista no teste')
  })
  return r
}

/**
 * Linha de devolução gravada direto no banco, como a transmissão a gravaria (esta branch ainda não tem a action de
 * transmissão). `minutos` põe atualizado_em no passado; o descarte conta a partir dele.
 */
async function semearDevolucao(f: Cenario, o: { status: string; idExterno?: string; minutos?: number }): Promise<{ id: string; idExterno: string }> {
  const idExterno = o.idExterno ?? idExternoDevolucao(f.vendaNumero, 1, 'Homologacao')
  const [l] = await execRows(sql`insert into notas_fiscais_devolucao
      (nota_original_id, grupo_id, venda_id, venda_numero, cliente_nome, chassi, id_externo, ambiente, status, motivo, payload, atualizado_em)
    values (${f.notaId}, ${f.grupoId}, ${f.vendaId}, ${f.vendaNumero}, 'COMPRADOR SINTETICO', ${f.suffix}, ${idExterno}, 'Homologacao', ${o.status},
      'Cliente devolveu a moto', '{}'::jsonb, now() - make_interval(mins => ${o.minutos ?? 0}::int))
    returning id, id_externo`)
  return { id: l.id, idExterno: l.id_externo }
}
const linhasDaNota = (notaId: string) => execRows(sql`select * from notas_fiscais_devolucao where nota_original_id = ${notaId} order by criado_em`)
const erroDe = (r: { ok: boolean } & { error?: string }) => (r.ok ? '' : (r.error ?? ''))
const logs = (grupoId: string) => execRows(sql`select detalhe from log_acoes where tipo = 'nf_devolucao' and grupo_id = ${grupoId}`)
const naoExiste = randomUUID()

test('vendedor não opera a devolução: frase de permissão na prévia, na consulta e no descarte, sem chamada à Nota Gateway', async () => {
  const f = await cenario()
  const d = await semearDevolucao(f, { status: 'Enviando', minutos: 20 })
  logado(f.vendedorId)
  const r = rede(f)
  const previa = await actions.previsualizarDevolucaoAction(f.notaId)
  const consulta = await actions.consultarDevolucaoAction(d.id)
  const descarte = await actions.descartarDevolucaoAction(d.id)
  assert.equal(previa.ok, false)
  assert.equal(erroDe(previa), 'Sem permissão para emitir NF de devolução')
  assert.equal(erroDe(consulta), 'Sem permissão para consultar NF de devolução')
  assert.equal(erroDe(descarte), 'Sem permissão para descartar NF de devolução')
  assert.equal(r.gets.length + r.posts.length, 0)
  assert.equal((await linhasDaNota(f.notaId))[0].status, 'Enviando')
})

test('nota ou devolução de outra Conta, id inexistente e id que não é uuid: a mesma frase em prévia, consulta e descarte, e nada muda', async () => {
  const a = await cenario()
  const b = await cenario()
  // Com idade de descarte, para a recusa vir do isolamento e não da espera de 15 minutos.
  const da = await semearDevolucao(a, { status: 'Enviando', minutos: 20 })
  logado(b.admId)
  const r = rede(b)
  for (const id of [a.notaId, naoExiste, 'não é uuid']) {
    const previa = await actions.previsualizarDevolucaoAction(id)
    assert.deepEqual([previa.ok, erroDe(previa)], [false, 'Nota não encontrada'])
  }
  for (const id of [da.id, naoExiste, 'não é uuid', 42 as unknown as string]) {
    for (const acao of [actions.consultarDevolucaoAction, actions.descartarDevolucaoAction]) {
      const res = await acao(id)
      assert.deepEqual([res.ok, erroDe(res)], [false, 'Devolução não encontrada'])
    }
  }
  assert.equal(r.gets.length + r.posts.length, 0, 'nenhuma chamada à Nota Gateway')
  const [l] = await linhasDaNota(a.notaId)
  assert.equal(l.status, 'Enviando', 'a Conta B não mexeu na linha da A')
  assert.equal((await logs(a.grupoId)).length, 0)
})

test('nota sem os dados da venda no payload: prévia responde com erro claro, sem lançar', async () => {
  const f = await cenario({})
  logado(f.admId)
  const r = rede(f)
  const previa = await actions.previsualizarDevolucaoAction(f.notaId)
  assert.equal(previa.ok, false)
  assert.match(erroDe(previa), /não tem os dados da venda/)
  assert.equal(r.gets.length + r.posts.length, 0)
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
  await semearDevolucao(f, { status: 'Enviando' })
  const depois = await actions.previsualizarDevolucaoAction(f.notaId)
  assert.equal(depois.ok && depois.podeEmitir, 'Já existe uma devolução desta nota')
  assert.equal(depois.ok && depois.devolucoes.length, 1)
})

test('descartar: só Enviando há 15 minutos e com a NG sem conhecer o id; se ela conhece, atualiza e não descarta', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f)
  const d = await semearDevolucao(f, { status: 'Enviando' })

  const cedo = await actions.descartarDevolucaoAction(d.id)
  assert.equal(cedo.ok, false)
  assert.match(erroDe(cedo), /15 minutos/)
  assert.equal(r.gets.length, 0, 'recusou antes de consultar a NG')

  await db.execute(sql`update notas_fiscais_devolucao set atualizado_em = now() - interval '20 minutes' where id = ${d.id}`)
  r.enviados.add(d.idExterno)
  const conhecida = await actions.descartarDevolucaoAction(d.id)
  assert.equal(conhecida.ok, false)
  assert.match(erroDe(conhecida), /tem esta devolução/)
  assert.equal((await linhasDaNota(f.notaId))[0].status, 'Autorizada', 'o status da NG foi gravado')

  // A consulta que achou a nota renovou atualizado_em: volta a ficar velha para o descarte valer.
  await db.execute(sql`update notas_fiscais_devolucao set status = 'Enviando', atualizado_em = now() - interval '20 minutes' where id = ${d.id}`)
  r.enviados.delete(d.idExterno)
  const ok = await actions.descartarDevolucaoAction(d.id)
  assert.equal(ok.ok && ok.devolucao.status, 'Descartada')
})

test('consultar: Enviando que a NG autorizou vira Autorizada com número e chave, e o log nf_devolucao sai uma vez', async () => {
  const f = await cenario()
  logado(f.admId)
  const r = rede(f)
  const d = await semearDevolucao(f, { status: 'Enviando' })
  r.enviados.add(d.idExterno)

  const res = await actions.consultarDevolucaoAction(d.id)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.ok && res.devolucao.status, 'Autorizada')
  const [l] = await linhasDaNota(f.notaId)
  assert.deepEqual([l.status, l.numero, l.chave], ['Autorizada', '9001', '4'.repeat(44)])
  const log = await logs(f.grupoId)
  assert.equal(log.length, 1)
  assert.deepEqual([log[0].detalhe.etapa, log[0].detalhe.status, log[0].detalhe.numeroNf, log[0].detalhe.notaOriginalNumero, log[0].detalhe.origem],
    ['consulta', 'Autorizada', '9001', '1234', 'mova'])

  // Já Autorizada, a consulta de novo não troca o status: não há segunda linha no log.
  await actions.consultarDevolucaoAction(d.id)
  assert.equal((await logs(f.grupoId)).length, 1, 'consultar de novo não repete o log')
})

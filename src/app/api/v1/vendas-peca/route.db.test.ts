// Teste de banco: GET /api/v1/vendas-peca (#324) chamado com um Request, no banco do test:db. Dados gravados de verdade e
// apagados no after. Os arquivos do test:db rodam em paralelo: a lista da API é global, então cada conferência usa só os
// itens que este teste criou (marcados pela descrição), e a paginação percorre todas as páginas.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { apagarContasSemeadas, type Base } from '@/test/semear-conta'
import { semearChaveDaApi, semearContaDaApi, semearLojaDaApi } from '@/test/api-leitura-semear'
import { mockAfterDaResposta } from '@/test/after-resposta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Rota = typeof import('./route')
let db: Db['db']
let execRows: Db['execRows']
let esperarRegistros: () => Promise<void>
let GET: Rota['GET']

const ENDPOINT = '/api/v1/vendas-peca'
const sha = (texto: string) => createHash('sha256').update(texto).digest('hex')
const CHAVE = `chave-vp324-${randomUUID()}`
const hashes: string[] = []
const uas: string[] = []
const contaIds: string[] = []
const prefixos: string[] = []
const lojaIds: string[] = []
const usuarioIds: string[] = []
const vendaIds: string[] = []

// Comprador solto que a venda leva por padrão (sai em `cliente`) e textos que não podem sair: forma de pagamento e operadora.
const CLIENTE_UNICO = 'ClienteUnico324'
const DOCUMENTO_UNICO = '12312312399'
const FORMA_UNICA = 'formaUnica324'
const OPERADORA_UNICA = 'OperadoraUnica324'

type Cliente = {
  nome: string | null; tipoPessoa: string | null; documento: string | null; email: string | null; telefone: string | null
  endereco: Record<'logradouro' | 'numero' | 'complemento' | 'bairro' | 'cep' | 'cidade' | 'uf', string | null>
}
type Linha = { data: string; numero: number; loja: { id: string; nome: string }; vendedor: { id: string; nome: string } | null; peca: string; quantidade: number; valorUnitario: number; valor: number; totalCobrado: number; temBonificacao: boolean; cliente: Cliente | null }
type Corpo = { itens?: Linha[]; proximaPagina?: string | null; codigo?: string; frase?: string; de?: string; ate?: string }

async function gravarChave(token: string) {
  hashes.push(sha(token))
  await semearChaveDaApi(db, token)
}

function uaNovo(): string {
  const ua = `vp324-${randomUUID()}`
  uas.push(ua)
  return ua
}

async function chamar(query: string, token: string | null = CHAVE) {
  const ua = uaNovo()
  const headers = new Headers({ 'user-agent': ua, 'x-forwarded-for': '200.3.2.5' })
  if (token !== null) headers.set('authorization', `Bearer ${token}`)
  const resposta = await GET(new NextRequest(`http://localhost${ENDPOINT}${query}`, { headers }))
  const texto = await resposta.text()
  return { status: resposta.status, texto, corpo: JSON.parse(texto) as Corpo, ua }
}

/** Percorre todas as páginas do período. Devolve os itens na ordem da API e o texto cru de cada página. */
async function todasAsPaginas(periodo = '?de=2026-01-01&ate=2026-03-31'): Promise<{ itens: Linha[]; textos: string[] }> {
  const itens: Linha[] = []
  const textos: string[] = []
  let cursor: string | null = null
  for (let guarda = 0; guarda < 200; guarda++) {
    const query: string = cursor === null ? periodo : `${periodo}&cursor=${encodeURIComponent(cursor)}`
    const r = await chamar(query)
    assert.equal(r.status, 200, r.texto)
    textos.push(r.texto)
    itens.push(...(r.corpo.itens ?? []))
    if (!r.corpo.proximaPagina) return { itens, textos }
    cursor = r.corpo.proximaPagina
  }
  throw new Error('paginação sem fim')
}

async function semearConta(letra: string, cnpj: string, opcoes: { desativada?: boolean; grupoInativo?: boolean } = {}): Promise<Base> {
  const prefixo = `VP324${letra}`
  const base = await semearContaDaApi(db, { prefixo, cnpj, ...opcoes })
  contaIds.push(base.contaId)
  prefixos.push(prefixo)
  return base
}

async function semearLoja(base: Base, nome: string, marcada: boolean): Promise<string> {
  const id = await semearLojaDaApi(db, base.grupoId, nome, { marcada })
  lojaIds.push(id)
  return id
}

async function semearPeca(base: Base, nome: string, valor: number): Promise<string> {
  const [linha] = await execRows(sql`insert into pecas_catalogo (nome, valor, conta_id) values (${nome}, ${valor}, ${base.contaId}) returning id`)
  return linha.id as string
}

/** Usuário com e-mail que a limpeza da Conta reconhece (`-vp324x-`). */
async function semearUsuario(base: Base, prefixo: string, nome: string, o: { papel: string; lojaId?: string | null; contaId?: string | null }): Promise<string> {
  const id = randomUUID()
  const lojaId = o.lojaId === undefined ? base.lojaId : o.lojaId
  const contaId = o.contaId === undefined ? base.contaId : o.contaId
  await execRows(sql`insert into usuarios (id, nome, email, papel, loja_id, conta_id, ativo)
    values (${id}, ${nome}, ${`pessoa-${prefixo.toLowerCase()}-${randomUUID()}@teste.invalid`}, ${o.papel}, ${lojaId}, ${contaId}, true)`)
  usuarioIds.push(id)
  return id
}

type OpcoesVenda = {
  lojaId: string; vendedorId: string | null; dataVenda: string; numero?: number
  pagamentos: { tipo: string; valor: number; operadora?: string }[]; valorTotal: number
  itens: { pecaId: string; descricao: string; quantidade: number; valorUnitario: number; id?: string }[]
  clienteNome?: string; documento?: string; formaPagamento?: string
}

async function semearVenda(o: OpcoesVenda): Promise<string> {
  const [venda] = await execRows(sql`insert into vendas_pecas (loja_id, vendedor_id, cliente_nome, cliente_documento, forma_pagamento,
      pagamentos, valor_total, data_venda, numero)
    values (${o.lojaId}, ${o.vendedorId}, ${o.clienteNome ?? CLIENTE_UNICO}, ${o.documento ?? DOCUMENTO_UNICO}, ${o.formaPagamento ?? FORMA_UNICA},
      ${JSON.stringify(o.pagamentos)}::jsonb, ${o.valorTotal}, ${o.dataVenda}, ${o.numero ?? sql`nextval('numero_venda_seq')`})
    returning id`)
  const id = venda.id as string
  vendaIds.push(id)
  for (const item of o.itens) {
    await execRows(sql`insert into vendas_pecas_itens (id, venda_peca_id, peca_id, descricao, quantidade, valor_unitario)
      values (${item.id ?? randomUUID()}, ${id}, ${item.pecaId}, ${item.descricao}, ${item.quantidade}, ${item.valorUnitario})`)
  }
  return id
}

/** Cadastro completo, sintético, gravado como a tela grava (telefone e CEP com máscara). Devolve o id. */
async function semearCadastro(base: Base, marca: string, cpf: string): Promise<string> {
  const [linha] = await execRows(sql`insert into clientes (nome, tipo_pessoa, cpf_cnpj, sexo, email, celular, endereco, numero,
      complemento, bairro, cep, cidade, uf, indicador_ie, inscricao_estadual, conta_id)
    values (${`Cadastro ${marca}`}, 'fisica', ${cpf}, 'feminino', ${`${marca}@teste.invalid`}, '(35) 93333-4444', ${`Rua ${marca}`}, '12',
      'Sala 1', 'Centro', '37500-000', 'Cidade Sintética', 'MG', 'contribuinte', ${`IE${marca}`}, ${base.contaId}) returning id`)
  return linha.id as string
}

const ENDERECO_VAZIO = { logradouro: null, numero: null, complemento: null, bairro: null, cep: null, cidade: null, uf: null }

/** Venda de um item só, na loja marcada A1, com o item marcado pela descrição. */
function semearVendaDeUmItem(descricao: string, o: Partial<OpcoesVenda> = {}): Promise<string> {
  return semearVenda({
    lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-24T12:00:00Z', pagamentos: [{ tipo: 'pix', valor: 50 }], valorTotal: 50,
    itens: [{ pecaId: pecaA, descricao, quantidade: 1, valorUnitario: 50 }], ...o,
  })
}

let A: Base, B: Base, C: Base, D: Base
let A1: string, A2: string, B2: string, C1: string, D1: string
let pecaA: string, pecaB: string, pecaC: string, pecaD: string, pecaCara: string
let vendedorA1: string, vendedorA2: string, socioA2: string, geralSemLoja: string, vendedorB: string, vendedorC: string, vendedorD: string
let vendaBase: string

before(async () => {
  ;({ esperarRegistros } = await mockAfterDaResposta())
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ GET } = await import('./route'))

  A = await semearConta('A', '32324100000001')
  B = await semearConta('B', '32324100000002')
  C = await semearConta('C', '32324100000003', { desativada: true })
  D = await semearConta('D', '32324100000004', { grupoInativo: true })
  A1 = await semearLoja(A, 'Loja 324P A1', true)
  A2 = A.lojaId
  lojaIds.push(A2)
  B2 = B.lojaId
  lojaIds.push(B2)
  C1 = await semearLoja(C, 'Loja 324P C1', true)
  D1 = await semearLoja(D, 'Loja 324P D1', true)
  await gravarChave(CHAVE)

  pecaA = await semearPeca(A, 'Peça Sintética 324 A', 50)
  pecaB = await semearPeca(B, 'Peça Sintética 324 B', 50)
  pecaC = await semearPeca(C, 'Peça Sintética 324 C', 50)
  pecaD = await semearPeca(D, 'Peça Sintética 324 D', 50)
  pecaCara = await semearPeca(A, 'Peça Sintética 324 Cara', 100)

  vendedorA1 = await semearUsuario(A, 'vp324a', 'Vendedora Sintética 324', { papel: 'vendedor', lojaId: A1 })
  vendedorA2 = await semearUsuario(A, 'vp324a', 'Vendedor Loja Não Marcada 324', { papel: 'vendedor', lojaId: A2 })
  socioA2 = await semearUsuario(A, 'vp324a', 'Sócio Sintético 324', { papel: 'admin_socio', lojaId: A2 })
  geralSemLoja = await semearUsuario(A, 'vp324a', 'Plataforma Sintética 324', { papel: 'admin_geral', lojaId: null, contaId: null })
  vendedorB = await semearUsuario(B, 'vp324b', 'Vendedor Outra Conta 324', { papel: 'vendedor', lojaId: B2 })
  vendedorC = await semearUsuario(C, 'vp324c', 'Vendedor Conta Desativada 324', { papel: 'vendedor', lojaId: C1 })
  vendedorD = await semearUsuario(D, 'vp324d', 'Vendedor Grupo Inativo 324', { papel: 'vendedor', lojaId: D1 })

  vendaBase = await semearVenda({
    lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-01-15T14:00:00Z', numero: 9324001,
    pagamentos: [{ tipo: 'pix', valor: 130 }], valorTotal: 130,
    itens: [
      { pecaId: pecaA, descricao: 'Fronteira 324 base A', quantidade: 2, valorUnitario: 50 },
      { pecaId: pecaA, descricao: 'Item Sintético 324 base dois', quantidade: 1, valorUnitario: 30 },
    ],
  })
})

after(async () => {
  await esperarRegistros()
  const idsDasChaves = await execRows(sql`select id from api_chaves where hash = any(${sql.param(hashes)}::text[])`)
  const chaveIds = idsDasChaves.map(l => l.id as string)
  if (chaveIds.length > 0) {
    await db.execute(sql`delete from api_acessos where chave_id = any(${sql.param(chaveIds)}::uuid[])`)
    await db.execute(sql`delete from api_limite where chave_id = any(${sql.param(chaveIds)}::uuid[])`)
  }
  await db.execute(sql`delete from api_acessos where user_agent = any(${sql.param(uas)}::text[])`)
  await db.execute(sql`delete from api_chaves where hash = any(${sql.param(hashes)}::text[])`)
  await db.execute(sql`delete from vendas_pecas where id = any(${sql.param(vendaIds)}::uuid[])`)
  await db.execute(sql`delete from vendas_pecas where loja_id = any(${sql.param(lojaIds)}::uuid[])`)
  await db.execute(sql`delete from clientes where conta_id = any(${sql.param(contaIds)}::uuid[])`)
  await db.execute(sql`delete from usuarios where id = any(${sql.param(usuarioIds)}::uuid[])`)
  await db.execute(sql`delete from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[])`)
  for (const [i, contaId] of contaIds.entries()) {
    await apagarContasSemeadas(db, { contaIds: [contaId], prefixo: prefixos[i] })
  }
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('caminho feliz: um item por linha, com data, número, loja, vendedor, peça, quantidade, valores e a venda', async () => {
  const { itens } = await todasAsPaginas()
  const minhas = itens.filter(i => i.peca.startsWith('Fronteira 324 base A') || i.peca.startsWith('Item Sintético 324 base dois'))
  assert.equal(minhas.length, 2)
  const primeira = minhas.find(i => i.peca.startsWith('Fronteira 324 base A'))!
  assert.deepEqual(primeira, {
    data: '2026-01-15', numero: 9324001, loja: { id: A1, nome: 'Loja 324P A1' },
    vendedor: { id: vendedorA1, nome: 'Vendedora Sintética 324' },
    peca: 'Fronteira 324 base A', quantidade: 2, valorUnitario: 50, valor: 100, totalCobrado: 130, temBonificacao: false,
    cliente: { nome: CLIENTE_UNICO, tipoPessoa: 'fisica', documento: '123.123.123-99', email: null, telefone: null, endereco: ENDERECO_VAZIO },
  })
})

test('colunas exatas: cada item tem só os campos da lista; forma de pagamento e operadora não saem', async () => {
  await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-23T12:00:00Z',
    pagamentos: [{ tipo: 'cartao', valor: 20, operadora: OPERADORA_UNICA }], valorTotal: 20,
    itens: [{ pecaId: pecaA, descricao: 'Colunas 324 operadora', quantidade: 1, valorUnitario: 20 }] })
  const { itens, textos } = await todasAsPaginas()
  for (const i of itens.filter(x => x.peca.includes('324'))) {
    assert.deepEqual(Object.keys(i).sort(), ['cliente', 'data', 'loja', 'numero', 'peca', 'quantidade', 'temBonificacao', 'totalCobrado', 'valor', 'valorUnitario', 'vendedor'])
  }
  const tudo = textos.join('\n')
  assert.equal(tudo.includes(FORMA_UNICA), false)
  assert.equal(tudo.includes(OPERADORA_UNICA), false)
})

test('peça com cadastro ligado: o cadastro inteiro sai em cada item da venda; id, sexo e IE não saem', async () => {
  const clienteId = await semearCadastro(A, 'Ligado324', '32432432411')
  const venda = await semearVendaDeUmItem('Cadastro 324 um')
  await execRows(sql`insert into vendas_pecas_itens (venda_peca_id, peca_id, descricao, quantidade, valor_unitario)
    values (${venda}, ${pecaA}, 'Cadastro 324 dois', 1, 10)`)
  await execRows(sql`update vendas_pecas set cliente_id = ${clienteId} where id = ${venda}`)
  const { itens, textos } = await todasAsPaginas()
  const minhas = itens.filter(i => i.peca.startsWith('Cadastro 324 '))
  assert.equal(minhas.length, 2)
  for (const item of minhas) {
    assert.deepEqual(item.cliente, {
      nome: 'Cadastro Ligado324', tipoPessoa: 'fisica', documento: '324.324.324-11', email: 'Ligado324@teste.invalid', telefone: '35933334444',
      endereco: { logradouro: 'Rua Ligado324', numero: '12', complemento: 'Sala 1', bairro: 'Centro', cep: '37500000', cidade: 'Cidade Sintética', uf: 'MG' },
    })
  }
  const tudo = textos.join('\n')
  for (const t of [clienteId, 'IELigado324', 'feminino', 'contribuinte']) assert.equal(tudo.includes(t), false, `não pode sair: ${t}`)
})

test('cadastro ligado só com o nome vale inteiro: documento e tipo do comprador solto não completam', async () => {
  const [cadastro] = await execRows(sql`insert into clientes (nome, conta_id) values ('Cadastro Só Nome 324', ${A.contaId}) returning id`)
  const venda = await semearVendaDeUmItem('Cadastro 324 só nome', { clienteNome: 'Solto Ignorado 324' })
  await execRows(sql`update vendas_pecas set cliente_id = ${cadastro.id} where id = ${venda}`)
  const { itens } = await todasAsPaginas()
  assert.deepEqual(itens.find(i => i.peca === 'Cadastro 324 só nome')?.cliente, {
    nome: 'Cadastro Só Nome 324', tipoPessoa: 'fisica', documento: null, email: null, telefone: null, endereco: ENDERECO_VAZIO,
  })
})

test('peça de balcão com CNPJ: nome, tipo e documento com pontuação; contato e endereço nulos', async () => {
  const venda = await semearVendaDeUmItem('Balcão 324 CNPJ', { clienteNome: 'Empresa Sintética 324', documento: '12345678000195' })
  await execRows(sql`update vendas_pecas set cliente_tipo_pessoa = 'juridica' where id = ${venda}`)
  const { itens } = await todasAsPaginas()
  assert.deepEqual(itens.find(i => i.peca === 'Balcão 324 CNPJ')?.cliente, {
    nome: 'Empresa Sintética 324', tipoPessoa: 'juridica', documento: '12.345.678/0001-95', email: null, telefone: null, endereco: ENDERECO_VAZIO,
  })
})

test('peça de balcão sem nome nem documento: cliente nulo e o item sai normal', async () => {
  const venda = await semearVendaDeUmItem('Balcão 324 sem nome')
  await execRows(sql`update vendas_pecas set cliente_nome = null, cliente_documento = null where id = ${venda}`)
  const { itens } = await todasAsPaginas()
  const item = itens.find(i => i.peca === 'Balcão 324 sem nome')!
  assert.equal(item.cliente, null)
  assert.equal(item.valor, 50)
})

test('comprador de venda de peça em loja não marcada, de Conta desativada ou de grupo inativo não sai', async () => {
  await semearVendaDeUmItem('Comprador 324 marcada', { clienteNome: 'CompradorMarcada324' })
  await semearVendaDeUmItem('Comprador 324 não marcada', { clienteNome: 'CompradorNaoMarcada324', lojaId: A2 })
  await semearVendaDeUmItem('Comprador 324 desativada', {
    clienteNome: 'CompradorDesativada324', lojaId: C1, vendedorId: vendedorC,
    itens: [{ pecaId: pecaC, descricao: 'Comprador 324 desativada', quantidade: 1, valorUnitario: 50 }],
  })
  await semearVendaDeUmItem('Comprador 324 inativo', {
    clienteNome: 'CompradorInativo324', lojaId: D1, vendedorId: vendedorD,
    itens: [{ pecaId: pecaD, descricao: 'Comprador 324 inativo', quantidade: 1, valorUnitario: 50 }],
  })
  const tudo = (await todasAsPaginas()).textos.join('\n')
  assert.equal(tudo.includes('CompradorMarcada324'), true, 'controle: o comprador da loja marcada deveria sair')
  for (const t of ['CompradorNaoMarcada324', 'CompradorDesativada324', 'CompradorInativo324']) {
    assert.equal(tudo.includes(t), false, `não pode sair: ${t}`)
  }
})

test('cadastro de outra Conta ligado à venda não sai: vale o comprador solto, ou nenhum quando a venda não tem', async () => {
  const deOutraConta = await semearCadastro(B, 'ContaB324', '32432432422')
  const comSolto = await semearVendaDeUmItem('Outra Conta 324 com solto', { clienteNome: 'Solto Da Conta A 324' })
  const semSolto = await semearVendaDeUmItem('Outra Conta 324 sem solto')
  await execRows(sql`update vendas_pecas set cliente_nome = null, cliente_documento = null where id = ${semSolto}`)
  await execRows(sql`update vendas_pecas set cliente_id = ${deOutraConta} where id = any(${sql.param([comSolto, semSolto])}::uuid[])`)
  const { itens, textos } = await todasAsPaginas()
  const tudo = textos.join('\n')
  for (const t of ['Cadastro ContaB324', 'ContaB324@teste.invalid', 'Rua ContaB324', '324.324.324-22', deOutraConta]) {
    assert.equal(tudo.includes(t), false, `não pode sair: ${t}`)
  }
  assert.equal(itens.find(i => i.peca === 'Outra Conta 324 com solto')?.cliente?.nome, 'Solto Da Conta A 324')
  assert.equal(itens.find(i => i.peca === 'Outra Conta 324 sem solto')?.cliente, null)
})

test('fronteira: loja não marcada da mesma Conta, outra Conta, Conta desativada e grupo inativo não saem', async () => {
  await semearVenda({ lojaId: A2, vendedorId: vendedorA1, dataVenda: '2026-01-16T10:00:00Z', pagamentos: [{ tipo: 'pix', valor: 50 }], valorTotal: 50,
    itens: [{ pecaId: pecaA, descricao: 'Fronteira 324 loja não marcada', quantidade: 1, valorUnitario: 50 }] })
  await semearVenda({ lojaId: B2, vendedorId: vendedorB, dataVenda: '2026-01-16T10:00:00Z', pagamentos: [{ tipo: 'pix', valor: 50 }], valorTotal: 50,
    itens: [{ pecaId: pecaB, descricao: 'Fronteira 324 outra Conta', quantidade: 1, valorUnitario: 50 }] })
  await semearVenda({ lojaId: C1, vendedorId: vendedorC, dataVenda: '2026-01-16T10:00:00Z', pagamentos: [{ tipo: 'pix', valor: 50 }], valorTotal: 50,
    itens: [{ pecaId: pecaC, descricao: 'Fronteira 324 conta desativada', quantidade: 1, valorUnitario: 50 }] })
  await semearVenda({ lojaId: D1, vendedorId: vendedorD, dataVenda: '2026-01-16T10:00:00Z', pagamentos: [{ tipo: 'pix', valor: 50 }], valorTotal: 50,
    itens: [{ pecaId: pecaD, descricao: 'Fronteira 324 grupo inativo', quantidade: 1, valorUnitario: 50 }] })
  const { itens } = await todasAsPaginas()
  assert.equal(itens.some(i => i.peca.startsWith('Fronteira 324 loja não marcada')), false)
  assert.equal(itens.some(i => i.peca.startsWith('Fronteira 324 outra Conta')), false)
  assert.equal(itens.some(i => i.peca.startsWith('Fronteira 324 conta desativada')), false)
  assert.equal(itens.some(i => i.peca.startsWith('Fronteira 324 grupo inativo')), false)
})

test('dia de Brasília: venda às 23h30 de 31/01 (02h30Z de 01/02) sai em 31/01 e não em 01/02', async () => {
  await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-01T02:30:00Z', pagamentos: [{ tipo: 'pix', valor: 50 }], valorTotal: 50,
    itens: [{ pecaId: pecaA, descricao: 'Virada 324 Brasília', quantidade: 1, valorUnitario: 50 }] })
  const noDia31 = await todasAsPaginas('?de=2026-01-31&ate=2026-01-31')
  const noDia1 = await todasAsPaginas('?de=2026-02-01&ate=2026-02-01')
  assert.equal(noDia31.itens.some(i => i.peca === 'Virada 324 Brasília'), true)
  assert.equal(noDia1.itens.some(i => i.peca === 'Virada 324 Brasília'), false)
  assert.equal(noDia31.itens.find(i => i.peca === 'Virada 324 Brasília')!.data, '2026-01-31')
})

test('período inválido: mais de 92 dias, início antes de 01/2026 e de depois de ate dão 400', async () => {
  assert.equal((await chamar('?de=2026-01-01&ate=2026-04-02')).status, 200)
  for (const query of ['?de=2026-01-01&ate=2026-04-03', '?de=2025-12-31&ate=2026-01-31', '?de=2026-02-10&ate=2026-02-01']) {
    const r = await chamar(query)
    assert.equal(r.status, 400, query)
    assert.deepEqual(r.corpo, { codigo: 'parametro_invalido', frase: 'Parâmetro inválido.' })
  }
})

test('desconto não sai: o item mostra o valor cobrado, não o preço do catálogo', async () => {
  await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-01-20T12:00:00Z', pagamentos: [{ tipo: 'pix', valor: 80 }], valorTotal: 80,
    itens: [{ pecaId: pecaCara, descricao: 'Desconto 324 cobrado', quantidade: 1, valorUnitario: 80 }] })
  const { itens } = await todasAsPaginas()
  const i = itens.find(x => x.peca === 'Desconto 324 cobrado')!
  assert.equal(i.valorUnitario, 80)
  assert.equal(i.valor, 80)
})

test('bonificação: o item mantém o valor; a venda leva o total cobrado e temBonificacao', async () => {
  await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-01-21T12:00:00Z',
    pagamentos: [{ tipo: 'bonificacao', valor: 0 }, { tipo: 'pix', valor: 60 }], valorTotal: 60,
    itens: [{ pecaId: pecaA, descricao: 'Bonificação 324 item', quantidade: 1, valorUnitario: 50 }] })
  await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-01-22T12:00:00Z', pagamentos: [{ tipo: 'pix', valor: 50 }], valorTotal: 50,
    itens: [{ pecaId: pecaA, descricao: 'Sem bonificação 324', quantidade: 1, valorUnitario: 50 }] })
  const { itens } = await todasAsPaginas()
  const comBon = itens.find(x => x.peca === 'Bonificação 324 item')!
  assert.equal(comBon.valor, 50)
  assert.equal(comBon.totalCobrado, 60)
  assert.equal(comBon.temBonificacao, true)
  assert.equal(itens.find(x => x.peca === 'Sem bonificação 324')!.temBonificacao, false)
})

test('vendedor que não é pessoa que sai sai nulo: loja não marcada, plataforma; sócio da Conta que sai continua', async () => {
  const vendaFora = await semearVenda({ lojaId: A1, vendedorId: vendedorA2, dataVenda: '2026-01-23T12:00:00Z', pagamentos: [{ tipo: 'pix', valor: 50 }], valorTotal: 50,
    itens: [{ pecaId: pecaA, descricao: 'Vendedor Fora 324', quantidade: 1, valorUnitario: 50 }] })
  await semearVenda({ lojaId: A1, vendedorId: geralSemLoja, dataVenda: '2026-01-23T12:01:00Z', pagamentos: [{ tipo: 'pix', valor: 50 }], valorTotal: 50,
    itens: [{ pecaId: pecaA, descricao: 'Vendedor Plataforma 324', quantidade: 1, valorUnitario: 50 }] })
  await semearVenda({ lojaId: A1, vendedorId: socioA2, dataVenda: '2026-01-23T12:02:00Z', pagamentos: [{ tipo: 'pix', valor: 50 }], valorTotal: 50,
    itens: [{ pecaId: pecaA, descricao: 'Vendedor Sócio 324', quantidade: 1, valorUnitario: 50 }] })
  assert.ok(vendaFora)
  const { itens } = await todasAsPaginas()
  assert.equal(itens.find(x => x.peca === 'Vendedor Fora 324')!.vendedor, null)
  assert.equal(itens.find(x => x.peca === 'Vendedor Plataforma 324')!.vendedor, null)
  assert.deepEqual(itens.find(x => x.peca === 'Vendedor Sócio 324')!.vendedor, { id: socioA2, nome: 'Sócio Sintético 324' })
})

test('venda toda bonificada: o item sai com valor; a venda sai com total cobrado zero e temBonificacao verdadeiro', async () => {
  await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-20T12:00:00Z',
    pagamentos: [{ tipo: 'bonificacao', valor: 0 }], valorTotal: 0,
    itens: [{ pecaId: pecaA, descricao: 'Toda bonificada 324', quantidade: 1, valorUnitario: 50 }] })
  const { itens } = await todasAsPaginas()
  const i = itens.find(x => x.peca === 'Toda bonificada 324')!
  assert.equal(i.valor, 50)
  assert.equal(i.totalCobrado, 0)
  assert.equal(i.temBonificacao, true)
})

test('venda legada sem pagamentos gravados (null): sai com o total da venda e sem bonificação', async () => {
  const id = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-21T12:00:00Z',
    pagamentos: [{ tipo: 'pix', valor: 40 }], valorTotal: 40,
    itens: [{ pecaId: pecaA, descricao: 'Legado 324 sem pagamentos', quantidade: 1, valorUnitario: 40 }] })
  await execRows(sql`update vendas_pecas set pagamentos = null where id = ${id}`)
  const { itens } = await todasAsPaginas()
  const i = itens.find(x => x.peca === 'Legado 324 sem pagamentos')!
  assert.equal(i.totalCobrado, 40)
  assert.equal(i.temBonificacao, false)
})

test('pagamentos que não é lista (objeto ou texto) não derruba a página: o item sai, sem bonificação', async () => {
  const objeto = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-22T12:00:00Z',
    pagamentos: [{ tipo: 'pix', valor: 30 }], valorTotal: 30,
    itens: [{ pecaId: pecaA, descricao: 'Pagamento objeto 324', quantidade: 1, valorUnitario: 30 }] })
  const texto = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-22T12:01:00Z',
    pagamentos: [{ tipo: 'pix', valor: 31 }], valorTotal: 31,
    itens: [{ pecaId: pecaA, descricao: 'Pagamento texto 324', quantidade: 1, valorUnitario: 31 }] })
  try {
    await execRows(sql`update vendas_pecas set pagamentos = '{"tipo":"bonificacao"}'::jsonb where id = ${objeto}`)
    await execRows(sql`update vendas_pecas set pagamentos = '"bonificacao"'::jsonb where id = ${texto}`)
    const { itens } = await todasAsPaginas()
    for (const nome of ['Pagamento objeto 324', 'Pagamento texto 324']) {
      const i = itens.find(x => x.peca === nome)
      assert.ok(i, nome)
      assert.equal(i.temBonificacao, false)
    }
  } finally {
    // Se a leitura voltasse a quebrar com estas linhas, a página cairia para os outros testes: tira-se o que foi criado, mesmo se falhar.
    await execRows(sql`delete from vendas_pecas where id = any(${sql.param([objeto, texto])}::uuid[])`)
  }
})

test('itens trocados por delete e insert direto no banco: a consulta só mostra os itens atuais', async () => {
  const id = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-01-24T12:00:00Z', pagamentos: [{ tipo: 'pix', valor: 10 }], valorTotal: 10,
    itens: [{ pecaId: pecaA, descricao: 'Editada 324 antigo', quantidade: 1, valorUnitario: 10 }] })
  await execRows(sql`delete from vendas_pecas_itens where venda_peca_id = ${id}`)
  await execRows(sql`insert into vendas_pecas_itens (venda_peca_id, peca_id, descricao, quantidade, valor_unitario)
    values (${id}, ${pecaA}, 'Editada 324 novo', 3, 20)`)
  await execRows(sql`update vendas_pecas set valor_total = 60, pagamentos = ${JSON.stringify([{ tipo: 'pix', valor: 60 }])}::jsonb where id = ${id}`)
  const { itens } = await todasAsPaginas()
  assert.equal(itens.some(x => x.peca === 'Editada 324 antigo'), false)
  const novo = itens.find(x => x.peca === 'Editada 324 novo')!
  assert.equal(novo.valor, 60)
  assert.equal(novo.totalCobrado, 60)
})

test('venda apagada por delete direto no banco: a consulta seguinte não a mostra', async () => {
  const id = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-01-25T12:00:00Z', pagamentos: [{ tipo: 'pix', valor: 10 }], valorTotal: 10,
    itens: [{ pecaId: pecaA, descricao: 'Cancelada 324', quantidade: 1, valorUnitario: 10 }] })
  const antes = await todasAsPaginas()
  assert.equal(antes.itens.some(x => x.peca === 'Cancelada 324'), true)
  await execRows(sql`delete from vendas_pecas where id = ${id}`)
  const depois = await todasAsPaginas()
  assert.equal(depois.itens.some(x => x.peca === 'Cancelada 324'), false)
})

test('paginação: 501 itens de uma venda saem em páginas de até 500, sem repetição nem perda', async () => {
  const venda = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-01-26T12:00:00Z', pagamentos: [{ tipo: 'pix', valor: 501 }], valorTotal: 501,
    itens: [] })
  await execRows(sql`insert into vendas_pecas_itens (id, venda_peca_id, peca_id, descricao, quantidade, valor_unitario)
    select ('00000325-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ${venda}, ${pecaA}, 'Lote 325 ' || g, 1, 1
    from generate_series(1, 501) g`)
  await execRows(sql`update vendas_pecas set cliente_id = ${await semearCadastro(A, 'Pagina324', '32432432433')} where id = ${venda}`)
  let cursor: string | null = null
  const vistos: string[] = []
  const compradores = new Set<string | null | undefined>()
  for (let guarda = 0; guarda < 200; guarda++) {
    const r = await chamar(`?de=2026-01-01&ate=2026-03-31${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`)
    assert.equal(r.status, 200, r.texto)
    const pagina = r.corpo.itens ?? []
    assert.ok(pagina.length <= 500, 'página com mais de 500')
    vistos.push(...pagina.map(i => i.peca))
    pagina.filter(i => i.peca.startsWith('Lote 325 ')).forEach(i => compradores.add(i.cliente?.nome))
    if (!r.corpo.proximaPagina) break
    cursor = r.corpo.proximaPagina
  }
  assert.equal(vistos.filter(p => p.startsWith('Lote 325 ')).length, 501)
  assert.equal(new Set(vistos.filter(p => p.startsWith('Lote 325 '))).size, 501)
  assert.deepEqual([...compradores], ['Cadastro Pagina324'])
})

test('virada de página no meio de duas vendas com o mesmo instante e número: nenhum item repetido nem perdido', async () => {
  const numero = 9326001
  const dataVenda = '2026-01-27T12:00:00.123Z'
  const v1 = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda, numero, pagamentos: [{ tipo: 'pix', valor: 250 }], valorTotal: 250, itens: [] })
  const v2 = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda, numero, pagamentos: [{ tipo: 'pix', valor: 251 }], valorTotal: 251, itens: [] })
  await execRows(sql`insert into vendas_pecas_itens (id, venda_peca_id, peca_id, descricao, quantidade, valor_unitario)
    select ('00000326-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ${v1}, ${pecaA}, 'Borda 326 ' || g, 1, 1
    from generate_series(1, 250) g`)
  await execRows(sql`insert into vendas_pecas_itens (id, venda_peca_id, peca_id, descricao, quantidade, valor_unitario)
    select ('00000326-0000-4000-8000-' || lpad((g + 250)::text, 12, '0'))::uuid, ${v2}, ${pecaA}, 'Borda 326 ' || (g + 250), 1, 1
    from generate_series(1, 251) g`)
  const { itens } = await todasAsPaginas()
  const borda = itens.filter(i => i.peca.startsWith('Borda 326 '))
  assert.equal(borda.length, 501)
  assert.equal(new Set(borda.map(i => i.peca)).size, 501)
  const ordem = borda.map(i => Number(i.peca.replace('Borda 326 ', '')))
  for (let k = 1; k < ordem.length; k++) assert.ok(ordem[k - 1] < ordem[k], 'fora da ordem por item')
})

test('ordem com desempate: itens da mesma venda saem na ordem do id, mesmo inseridos do maior para o menor', async () => {
  const venda = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-01-28T12:00:00Z', numero: 9327001,
    pagamentos: [{ tipo: 'pix', valor: 3 }], valorTotal: 3, itens: [] })
  await execRows(sql`insert into vendas_pecas_itens (id, venda_peca_id, peca_id, descricao, quantidade, valor_unitario) values
    ('00000327-0000-4000-8000-fffffffffff3', ${venda}, ${pecaA}, 'Ordem 327 três', 1, 1),
    ('00000327-0000-4000-8000-fffffffffff2', ${venda}, ${pecaA}, 'Ordem 327 dois', 1, 1),
    ('00000327-0000-4000-8000-fffffffffff1', ${venda}, ${pecaA}, 'Ordem 327 um', 1, 1)`)
  const { itens } = await todasAsPaginas()
  const nomes = itens.map(i => i.peca).filter(p => p.startsWith('Ordem 327 '))
  assert.deepEqual(nomes, ['Ordem 327 um', 'Ordem 327 dois', 'Ordem 327 três'])
})

test('ordem por número: duas vendas no mesmo instante saem pelo número, mesmo com o número maior inserido primeiro', async () => {
  const dataVenda = '2026-02-05T12:00:00Z'
  await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda, numero: 9328002, pagamentos: [{ tipo: 'pix', valor: 1 }], valorTotal: 1,
    itens: [{ pecaId: pecaA, descricao: 'Ordem 328 número maior', quantidade: 1, valorUnitario: 1, id: '00000328-0000-4000-8000-000000000001' }] })
  await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda, numero: 9328001, pagamentos: [{ tipo: 'pix', valor: 1 }], valorTotal: 1,
    itens: [{ pecaId: pecaA, descricao: 'Ordem 328 número menor', quantidade: 1, valorUnitario: 1, id: '00000328-0000-4000-8000-000000000002' }] })
  const { itens } = await todasAsPaginas()
  assert.deepEqual(itens.map(i => i.peca).filter(p => p.startsWith('Ordem 328 ')), ['Ordem 328 número menor', 'Ordem 328 número maior'])
})

test('ordem por data: a venda de data anterior sai primeiro, mesmo com número maior e inserida depois', async () => {
  await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-11T12:00:00Z', numero: 9328003, pagamentos: [{ tipo: 'pix', valor: 1 }], valorTotal: 1,
    itens: [{ pecaId: pecaA, descricao: 'Ordem 328 data nova', quantidade: 1, valorUnitario: 1 }] })
  await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-10T12:00:00Z', numero: 9328004, pagamentos: [{ tipo: 'pix', valor: 1 }], valorTotal: 1,
    itens: [{ pecaId: pecaA, descricao: 'Ordem 328 data antiga', quantidade: 1, valorUnitario: 1 }] })
  const { itens } = await todasAsPaginas()
  assert.deepEqual(itens.map(i => i.peca).filter(p => p.startsWith('Ordem 328 data')), ['Ordem 328 data antiga', 'Ordem 328 data nova'])
})

test('paginação com vendas de mesmo instante e números diferentes: a ordem é a do número e nenhum item se repete ou se perde', async () => {
  const dataVenda = '2026-02-12T12:00:00.250Z'
  const vB = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda, numero: 9329001, pagamentos: [{ tipo: 'pix', valor: 251 }], valorTotal: 251, itens: [] })
  const vA = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda, numero: 9329002, pagamentos: [{ tipo: 'pix', valor: 250 }], valorTotal: 250, itens: [] })
  await execRows(sql`insert into vendas_pecas_itens (id, venda_peca_id, peca_id, descricao, quantidade, valor_unitario)
    select ('00000329-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ${vA}, ${pecaA}, 'Paginação 329 A ' || g, 1, 1
    from generate_series(1, 250) g`)
  await execRows(sql`insert into vendas_pecas_itens (id, venda_peca_id, peca_id, descricao, quantidade, valor_unitario)
    select ('00000329-0000-4000-8000-' || lpad((g + 250)::text, 12, '0'))::uuid, ${vB}, ${pecaA}, 'Paginação 329 B ' || (g + 250), 1, 1
    from generate_series(1, 251) g`)
  const { itens } = await todasAsPaginas()
  const marcados = itens.map(i => i.peca).filter(p => p.startsWith('Paginação 329 '))
  assert.equal(marcados.length, 501)
  assert.equal(new Set(marcados).size, 501)
  assert.deepEqual(marcados.slice(0, 251).every(p => p.startsWith('Paginação 329 B ')), true)
  assert.deepEqual(marcados.slice(251).every(p => p.startsWith('Paginação 329 A ')), true)
})

test('paginação com datas diferentes e números invertidos: a página cruza a data e nada se repete', async () => {
  const x = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-13T12:00:00Z', numero: 9330002, pagamentos: [{ tipo: 'pix', valor: 250 }], valorTotal: 250, itens: [] })
  const y = await semearVenda({ lojaId: A1, vendedorId: vendedorA1, dataVenda: '2026-02-14T12:00:00Z', numero: 9330001, pagamentos: [{ tipo: 'pix', valor: 251 }], valorTotal: 251, itens: [] })
  await execRows(sql`insert into vendas_pecas_itens (id, venda_peca_id, peca_id, descricao, quantidade, valor_unitario)
    select ('00000330-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ${x}, ${pecaA}, 'Datas 330 X ' || g, 1, 1
    from generate_series(1, 250) g`)
  await execRows(sql`insert into vendas_pecas_itens (id, venda_peca_id, peca_id, descricao, quantidade, valor_unitario)
    select ('00000330-0000-4000-8000-' || lpad((g + 250)::text, 12, '0'))::uuid, ${y}, ${pecaA}, 'Datas 330 Y ' || (g + 250), 1, 1
    from generate_series(1, 251) g`)
  const { itens } = await todasAsPaginas()
  const marcados = itens.map(i => i.peca).filter(p => p.startsWith('Datas 330 '))
  assert.equal(marcados.length, 501)
  assert.equal(new Set(marcados).size, 501)
  assert.equal(marcados.slice(0, 250).every(p => p.startsWith('Datas 330 X ')), true)
  assert.equal(marcados.slice(250).every(p => p.startsWith('Datas 330 Y ')), true)
})

test('cursor com número fora do intervalo que o banco aceita é recusado com 400, não com erro interno', async () => {
  const d = '2026-01-15T14:00:00.000Z'
  const i = '0195f2a4-6c1e-7000-8000-000000000321'
  const fora = Buffer.from(JSON.stringify({ d, n: 3000000000, i })).toString('base64url')
  const r = await chamar(`?de=2026-01-01&ate=2026-03-31&cursor=${fora}`)
  assert.equal(r.status, 400)
  assert.deepEqual(r.corpo, { codigo: 'parametro_invalido', frase: 'Parâmetro inválido.' })
})

test('cursor forjado (de moto, id que não é UUID, número zero) dá 400 com a mesma frase', async () => {
  const base64 = (valor: unknown) => Buffer.from(JSON.stringify(valor)).toString('base64url')
  const d = '2026-01-15T14:00:00.000Z'
  for (const cursor of [base64({ d, n: 9324001 }), base64({ d, n: 9324001, i: 'não-uuid' }), base64({ d, n: 0, i: '0195f2a4-6c1e-7000-8000-000000000321' })]) {
    const r = await chamar(`?de=2026-01-01&ate=2026-03-31&cursor=${encodeURIComponent(cursor)}`)
    assert.equal(r.status, 400)
    assert.deepEqual(r.corpo, { codigo: 'parametro_invalido', frase: 'Parâmetro inválido.' })
  }
})

test('parâmetro de loja na URL não amplia o que sai', async () => {
  const r = await chamar(`?de=2026-01-01&ate=2026-03-31&lojaId=${B2}&grupoId=${B.grupoId}`)
  assert.equal(r.status, 200)
  assert.equal((r.corpo.itens ?? []).some(i => i.loja.id === B2), false)
  assert.equal((r.corpo.itens ?? []).some(i => i.loja.id === A2), false)
})

test('sem chave: 401 com a mesma resposta; com chave: a chamada fica no registro de acesso', async () => {
  const semChave = await chamar('?de=2026-01-01&ate=2026-03-31', null)
  assert.equal(semChave.status, 401)
  assert.deepEqual(semChave.corpo, { codigo: 'acesso_negado', frase: 'Acesso negado.' })
  const comChave = await chamar('?de=2026-01-01&ate=2026-03-31')
  assert.equal(comChave.status, 200)
  await esperarRegistros()
  const registros = await execRows(sql`select endpoint, status from api_acessos where user_agent = ${comChave.ua}`)
  assert.deepEqual(registros.map(r => ({ endpoint: r.endpoint, status: r.status })), [{ endpoint: ENDPOINT, status: 200 }])
})

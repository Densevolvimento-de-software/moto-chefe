// Teste de banco: Postgres descartável. Vendedor com a permissão de NF de saída conclui (efetiva) o pedido da própria
// loja, com o grupo liberado (#545). Decide o servidor: papel e permissão, liberação do grupo da loja do pedido, loja
// do vendedor, origem do grupo do pedido, pagamento sensível. Pedido e origem de outra Conta recebem a mesma frase
// que o id inexistente, no caminho do vendedor.
// Fronteira de fora mockada: getUsuarioLogado (lê a linha do usuário no banco a cada chamada), next/cache, Kommo e WhatsApp.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, semearGrupo, semearLoja, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { CHAVE_NF_SAIDA_VENDEDOR } from '@/lib/liberacao-gradual-lista'
import { lerLinhaDoUsuario } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'VEN545'
const CPF = '52998224725'
const MSG_SEM_PERMISSAO = 'Sem permissão para efetivar venda'
const MSG_NAO_ENCONTRADO = 'Pedido não encontrado'
const MSG_ORIGEM_OUTRO_GRUPO = 'Essa origem não pertence ao grupo da loja da moto.'
const MSG_INFORME_ORIGEM = 'Informe por onde o cliente chegou.'

type Db = typeof import('@/lib/db')
type Acoes = typeof import('@/app/(dashboard)/vendas/actions')
let db: Db['db']
let acoes: Acoes
let soltarTrava: () => Promise<void>
let idDaSessao = ''

let execRows: Db['execRows']

// getUsuarioLogado mockado: cada chamada lê no banco as colunas de permissão e de Conta e devolve grupoLiberado nulo.
// Não reproduz a sessão real.
async function lerUsuario(id: string) {
  return { ...(await lerLinhaDoUsuario(execRows, id)), grupoLiberado: null }
}

const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => lerUsuario(idDaSessao) } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('@/lib/kommo', { namedExports: { virarLeadKommo: async () => ({ resultado: 'sem_lead' }) } }),
  mock.module('@/lib/whatsapp/venda', { namedExports: { notificarVendaWhatsapp: async () => ({ resultado: 'desligado' }) } }),
]

type Mundo = {
  a: Base; b: Base; lojaIrma: string; origemA: string; origemDoGrupoIrmao: string; modeloId: string
  origemDaContaB: string; origemInativaDaContaB: string; grupoIrmao: string
  vendedorCom: string; vendedorSem: string; aux: string; mecanico: string; auxB: string
}
let w: Mundo

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  acoes = await import('@/app/(dashboard)/vendas/actions')
  soltarTrava = await travarChaveDeTeste()

  const a = await semearContaBase(db, { prefixo: P, nome: 'A', cnpj: '00000000000545' })
  const b = await semearContaBase(db, { prefixo: P, nome: 'B', cnpj: '00000000000546' })
  const irmao = await semearGrupo(db, a.contaId, { prefixo: P, nome: 'Irmao', cnpj: '00000000000547' })
  const lojaIrma = await semearLoja(db, a.grupoId, 'Irma ' + P)
  const modeloId = await semearModelo(db, P)
  const [origemA] = await execRows(sql`insert into origens_venda (grupo_id, nome) values (${a.grupoId}, ${'Loja ' + P}) returning id`)
  const [origemIrmao] = await execRows(sql`insert into origens_venda (grupo_id, nome) values (${irmao.grupoId}, ${'Irmao ' + P}) returning id`)
  const [origemB] = await execRows(sql`insert into origens_venda (grupo_id, nome) values (${b.grupoId}, ${'Conta B ' + P}) returning id`)
  const [origemBInativa] = await execRows(sql`insert into origens_venda (grupo_id, nome, ativo) values (${b.grupoId}, ${'Conta B inativa ' + P}, false) returning id`)

  const vendedorCom = await semearUsuario(db, a, { papel: 'vendedor', rotulo: 'vendcom', comConta: true })
  await db.execute(sql`update usuarios set emite_nf_saida = true where id = ${vendedorCom}`)
  w = {
    a, b, lojaIrma, modeloId, origemA: origemA.id, origemDoGrupoIrmao: origemIrmao.id, vendedorCom,
    origemDaContaB: origemB.id, origemInativaDaContaB: origemBInativa.id, grupoIrmao: irmao.grupoId,
    vendedorSem: await semearUsuario(db, a, { papel: 'vendedor', rotulo: 'vendsem', comConta: true }),
    aux: await semearUsuario(db, a, { papel: 'aux_adm', rotulo: 'aux', comConta: true }),
    mecanico: await semearUsuario(db, a, { papel: 'mecanico', rotulo: 'mec', comConta: true }),
    auxB: await semearUsuario(db, b, { papel: 'aux_adm', rotulo: 'auxb', comConta: true }),
  }
})

after(async () => {
  await desligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR)
  await soltarTrava()
  const daSemente = sql`(select id from motos where chassi like ${'V545%'})`
  for (const t of ['vendas', 'historico_estoque', 'aprovacoes_venda', 'pedidos_venda']) {
    await db.execute(sql`delete from ${sql.raw(t)} where moto_id in ${daSemente}`)
  }
  await db.execute(sql`delete from motos where chassi like ${'V545%'}`)
  await db.execute(sql`delete from log_acoes where usuario_id in (select id from usuarios where email like ${'%-' + P.toLowerCase() + '-%'})`)
  const contas = [w.a.contaId, w.b.contaId]
  await db.execute(sql`delete from origens_venda where grupo_id in (select id from grupos where conta_id = any(${sql.param(contas)}::uuid[]))`)
  await db.execute(sql`delete from clientes where conta_id = any(${sql.param(contas)}::uuid[])`)
  await apagarContasSemeadas(db, { contaIds: contas, prefixo: P })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// Liberação zerada antes de cada teste: cada um liga só o que precisa.
beforeEach(async () => { await desligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR) })

async function pedidoDaLoja(lojaId: string, vendedorId: string) {
  const chassi = ('V545' + randomUUID().replace(/-/g, '')).slice(0, 17).toUpperCase()
  const [moto] = await execRows(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade) values (${chassi}, ${w.modeloId}, ${lojaId}, 'CINZA', '1', 'montada', 'disponivel') returning id`)
  const [pedido] = await execRows(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${moto.id}, ${lojaId}, ${vendedorId}) returning id`)
  return { motoId: moto.id as string, pedidoId: pedido.id as string }
}

async function estadoDo(pedidoId: string, motoId: string) {
  const [p] = await execRows(sql`select status from pedidos_venda where id = ${pedidoId}`)
  const [v] = await execRows(sql`select count(*)::int as n from vendas where moto_id = ${motoId}`)
  return { pedido: p.status as string, vendas: v.n as number }
}

const efetivar = (pedidoId: string, origemId = w.origemA) =>
  acoes.efetivarVendaAction(pedidoId, 'Cliente ' + P, CPF, '1000', 'pix', undefined, origemId)

test('vendedor com a permissão e o grupo liberado conclui o pedido da própria loja: pedido efetivado e venda gravada', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  const r = await efetivar(pedidoId)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'efetivado', vendas: 1 })
})

test('vendedor sem a permissão recusa, mesmo com o grupo liberado; pedido segue pendente e sem venda', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorSem
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorSem)
  assert.deepEqual(await efetivar(pedidoId), { ok: false, erro: MSG_SEM_PERMISSAO })
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
})

test('vendedor com a permissão, grupo sem a liberação: recusa; pedido segue pendente e sem venda', async () => {
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  assert.deepEqual(await efetivar(pedidoId), { ok: false, erro: MSG_SEM_PERMISSAO })
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
})

test('vendedor com a permissão e o grupo liberado, pedido de outra loja do mesmo grupo: recusa; pedido segue pendente', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.lojaIrma, w.vendedorCom)
  assert.deepEqual(await efetivar(pedidoId), { ok: false, erro: MSG_SEM_PERMISSAO })
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
})

test('liberado só o grupo irmão da mesma Conta: pedido da loja A recusado; pedido segue pendente', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.grupoIrmao])
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  assert.deepEqual(await efetivar(pedidoId), { ok: false, erro: MSG_SEM_PERMISSAO })
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
})

test('pedido de outra Conta para o vendedor da permissão: "Pedido não encontrado", igual ao id inexistente; nada gravado', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorCom
  const deOutra = await pedidoDaLoja(w.b.lojaId, w.auxB)
  assert.deepEqual(await efetivar(deOutra.pedidoId), { ok: false, erro: MSG_NAO_ENCONTRADO })
  assert.deepEqual(await efetivar(randomUUID()), { ok: false, erro: MSG_NAO_ENCONTRADO })
  assert.deepEqual(await estadoDo(deOutra.pedidoId, deOutra.motoId), { pedido: 'pendente', vendas: 0 })
})

test('vendedor com a permissão e o grupo liberado, origem de outro grupo da Conta: recusa pela origem; pedido segue pendente', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  assert.deepEqual(await efetivar(pedidoId, w.origemDoGrupoIrmao), { ok: false, erro: MSG_ORIGEM_OUTRO_GRUPO })
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
})

test('origem de outra Conta, ativa ou não, e id inexistente recebem a mesma frase; nada gravado', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  for (const origemId of [w.origemDaContaB, w.origemInativaDaContaB, randomUUID()]) {
    assert.deepEqual(await efetivar(pedidoId, origemId), { ok: false, erro: MSG_INFORME_ORIGEM })
  }
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
})

test('vendedor com a permissão e o grupo liberado, pagamento por transferência: segue pedindo aprovação; pedido pendente', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  const r = await acoes.efetivarVendaAction(pedidoId, 'Cliente ' + P, CPF, '1000', 'transferencia', undefined, w.origemA)
  assert.equal(r.ok, false)
  assert.match(JSON.stringify(r), /transferência bancária precisa de aprovação/)
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
})

test('aux_adm conclui o pedido da própria loja, sem depender da liberação do vendedor', async () => {
  idDaSessao = w.aux
  const lido = await lerUsuario(w.aux)
  assert.deepEqual({ papel: lido.papel, contaId: lido.contaId }, { papel: 'aux_adm', contaId: w.a.contaId })
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  const r = await efetivar(pedidoId)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'efetivado', vendas: 1 })
})

test('aux_adm conclui o pedido de loja irmã do mesmo grupo: efetivado e venda gravada', async () => {
  idDaSessao = w.aux
  const { motoId, pedidoId } = await pedidoDaLoja(w.lojaIrma, w.vendedorCom)
  const r = await efetivar(pedidoId)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'efetivado', vendas: 1 })
})

test('pedido forjado: cliente de outra Conta e argumentos a mais não gravam nada; cliente inexistente recebe a mesma frase', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  const [clienteDeB] = await execRows(sql`insert into clientes (nome, cpf_cnpj, conta_id) values ('Cliente de outra Conta ' || ${P}, '99988877766', ${w.b.contaId}) returning id`)
  // Os argumentos a mais simulam um payload forjado: loja, Conta e grupo de outra Conta. O servidor não os lê.
  const forjado = acoes.efetivarVendaAction as unknown as (...a: unknown[]) => Promise<unknown>
  const r = await forjado(pedidoId, 'Cliente ' + P, CPF, '1000', 'pix', clienteDeB.id, w.origemA, undefined, w.lojaIrma, w.b.contaId, w.b.grupoId)
  assert.deepEqual(r, { ok: false, erro: 'Cliente não encontrado' })
  const inexistente = await forjado(pedidoId, 'Cliente ' + P, CPF, '1000', 'pix', randomUUID(), w.origemA)
  assert.deepEqual(inexistente, { ok: false, erro: 'Cliente não encontrado' })
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
})

// Preço mínimo PIX do modelo da moto em cada loja do grupo, com a tabela de taxas que a precificação exige (as duas são da loja, #882).
// Limpo no fim do teste.
async function comPrecoMinimo(grupoId: string, minimo: string, teste: () => Promise<void>) {
  await execRows(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao) select id, '{}' from lojas where grupo_id = ${grupoId}`)
  await execRows(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, ativo) select id, ${P}, ${minimo}, true from lojas where grupo_id = ${grupoId}`)
  try {
    await teste()
  } finally {
    await execRows(sql`delete from precificacao_loja where nome = ${P} and loja_id in (select id from lojas where grupo_id = ${grupoId})`)
    await execRows(sql`delete from configuracao_taxas_loja where loja_id in (select id from lojas where grupo_id = ${grupoId})`)
  }
}

test('vendedor com a permissão e o grupo liberado, PIX de R$ 0,01 abaixo do mínimo: recusa com a frase de pedir aprovação; pedido pendente e sem venda', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  await comPrecoMinimo(w.a.grupoId, '5000', async () => {
    const r = await acoes.efetivarVendaAction(pedidoId, 'Cliente ' + P, CPF, '0.01', 'pix', undefined, w.origemA)
    assert.equal(r.ok, false)
    assert.match(JSON.stringify(r), /Valor abaixo do mínimo: líquido estimado R\$\s0,01, mínimo PIX R\$\s5\.000,00\. Peça aprovação/)
    assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
  })
})

test('vendedor com a permissão e o grupo liberado, cartão de crédito sem parcelas com mínimo: recusa com a frase de a administração concluir; pedido pendente', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  await comPrecoMinimo(w.a.grupoId, '5000', async () => {
    const r = await acoes.efetivarVendaAction(pedidoId, 'Cliente ' + P, CPF, '6000', 'cartao_credito', undefined, w.origemA)
    assert.deepEqual(r, { ok: false, erro: 'Venda no cartão de crédito: a administração conclui esta venda. Peça a ela.' })
    assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
  })
})

test('vendedor com a permissão e o grupo liberado, PIX acima do mínimo: conclui (guarda da regra de mínimo)', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.vendedorCom
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  await comPrecoMinimo(w.a.grupoId, '5000', async () => {
    const r = await acoes.efetivarVendaAction(pedidoId, 'Cliente ' + P, CPF, '6000', 'pix', undefined, w.origemA)
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'efetivado', vendas: 1 })
  })
})

test('mecânico não conclui a venda, mesmo com o grupo liberado; pedido segue pendente', async () => {
  await ligarLiberacao(db, CHAVE_NF_SAIDA_VENDEDOR, 'escolhidos', [w.a.grupoId])
  idDaSessao = w.mecanico
  const { motoId, pedidoId } = await pedidoDaLoja(w.a.lojaId, w.vendedorCom)
  assert.deepEqual(await efetivar(pedidoId), { ok: false, erro: MSG_SEM_PERMISSAO })
  assert.deepEqual(await estadoDo(pedidoId, motoId), { pedido: 'pendente', vendas: 0 })
})

import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { type Base, cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, semearContaBase, semearGrupo, semearLoja, semearSegundoCnpj, semearUsuario } from '@/test/semear-conta'
import { formatarCpfCnpj } from '@/lib/documento'
import { lerLinhaDoUsuario } from '@/test/sessao'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { CHAVE_NF_TRIBUTACAO_EDITAVEL } from '@/lib/liberacao-gradual-lista'
import { SEM_VENDA } from '@/lib/renave-da-moto'
import { RENAVE_COMPLETO_FATURAMENTO_DIRETO } from '@/test/renave-completo'
import { falharInsertQuando, MENSAGEM_DA_FALHA } from '@/test/falhar-insert'
import { capturarErros } from '@/test/capturar-erros'
import { comDeployDeProducao } from '@/test/deploy-de-producao'
import type { CorrecaoNf } from '@/lib/notagateway/correcao'
import type { DadosRenave } from '@/lib/notagateway/veiculo'
import { transporteDoComprador, type DadosTransporte } from '@/lib/notagateway/transporte'
import { recusaParaAbrir } from '@/lib/notagateway/status'
import { telaDaRecusa } from '@/lib/notagateway/recusa'
import { idExternoNfe } from '@/lib/notagateway/venda'
import { SEM_ALIQUOTA_INTERNA } from '@/lib/notagateway/difal'
import { RecusaUsuario } from '@/lib/resultado-action'
import { erroDe, foiAoLog, GENERICA, network } from '@/test/nota-gateway-rede'

process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

const CHAVE = 'nf_saida_vendedor'
/** O RENAVE de teste: o de faturamento direto troca só a operação, que a venda concessionária não pede transporte para gravar. */
const RENAVE_DE_TESTE: DadosRenave = { ...RENAVE_COMPLETO_FATURAMENTO_DIRETO, tipoOperacao: 'VendaConcessionaria' }
/** Grupos com a função liberada neste arquivo: `ligarLiberacao` troca a lista inteira, então ela acumula aqui. */
const gruposComChave = new Set<string>()

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'a'.repeat(64)

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let lista: typeof import('@/lib/nf-saida-vendedor-lista')
// Carregados no before: o afterEach desfaz os mocks, e um import feito no teste pegaria a sessão real.
let cartas: typeof import('@/app/(dashboard)/vendas/cartas-correcao-actions')
let notasEmitidas: typeof import('@/app/(dashboard)/notas-emitidas/actions')
let actions: typeof import('@/app/(dashboard)/vendas/nfe-propria-actions')
let assinatura: typeof import('@/app/(dashboard)/vendas/assinatura-actions')
let grupoEmissor: typeof import('@/lib/notagateway/grupo-emissor')
let correcaoNf: typeof import('@/lib/notagateway/correcao')
let soltarTrava: () => Promise<void>
let idDaSessao = ''
const logado = (id: string) => { idDaSessao = id }
// A sessão lê a linha do usuário a cada ação, como o servidor: a permissão revogada vale na próxima.
const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => lerUsuario(idDaSessao) } })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })
// Sem cookie de grupo por padrão: o sócio cai no grupo da loja, como no primeiro acesso. O teste do grupo liberado põe o cookie.
let grupoDoCookie: string | undefined
const cookiesMock = mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => (grupoDoCookie ? { value: grupoDoCookie } : undefined) }) } })
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('@/app/(dashboard)/vendas/nfe-propria-actions')
  assinatura = await import('@/app/(dashboard)/vendas/assinatura-actions')
  grupoEmissor = await import('@/lib/notagateway/grupo-emissor')
  correcaoNf = await import('@/lib/notagateway/correcao')
  lista = await import('@/lib/nf-saida-vendedor-lista')
  cartas = await import('@/app/(dashboard)/vendas/cartas-correcao-actions')
  notasEmitidas = await import('@/app/(dashboard)/notas-emitidas/actions')
  soltarTrava = await travarChaveDeTeste()
  // A emissão lê a chave da edição da tributação, que outro arquivo do test:db liga: aqui a nota sai pela regra, como antes.
  await desligarLiberacao(db, CHAVE_NF_TRIBUTACAO_EDITAVEL)
})
afterEach(() => mock.restoreAll())
beforeEach(async () => {
  gruposComChave.clear()
  await desligarLiberacao(db, CHAVE)
})
after(async () => {
  await desligarLiberacao(db, CHAVE)
  await soltarTrava()
  authMock.restore()
  cacheMock.restore()
  cookiesMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const insertId = async (query: ReturnType<typeof sql>) => (await execRows(query))[0].id as string

async function lerUsuario(id: string) {
  const u = await lerLinhaDoUsuario(execRows, id)
  const liberados = await execRows(sql`select grupo_id as "grupoId" from grupos_liberados where usuario_id = ${id} and revogado_em is null`)
  return { ...u, gruposLiberados: liberados }
}

async function ligarChave(grupoId: string) {
  gruposComChave.add(grupoId)
  await ligarLiberacao(db, CHAVE, 'escolhidos', [...gruposComChave])
}

/** Grupo que emite: credencial, empresa, certificado e regra fiscal, prontos para a NF. */
async function prontoParaEmitir(grupoId: string, empresa: string) {
  const { cifrar } = await import('@/lib/cripto')
  await db.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente)
    values (${grupoId}, ${cifrar('credencial-sintetica')}, ${empresa}, 'Homologacao')`)
  await db.execute(sql`insert into certificados_digitais (grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
    values (${grupoId}, 'x', 'x', '0', 'T', 'MG', now() + interval '30 days')`)
  await db.execute(sql`insert into regras_fiscais_saida (grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
    cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, class_trib_ibscbs)
    values (${grupoId}, 'Venda', '5102', '00', '6102', '00', '49', '49', '000001')`)
}

const cnpjSintetico = () => randomUUID().replace(/\D/g, '').padEnd(14, '0').slice(0, 14)

/** Outro grupo da mesma Conta: o que comprou a moto (#552), pronto para emitir. */
async function outroGrupo(contaId: string, pronto = true) {
  const empresa = `empresa-sintetica-${randomUUID()}`
  const cnpj = cnpjSintetico()
  const { grupoId } = await semearGrupo(db, contaId, { prefixo: 'NF535', nome: randomUUID(), cnpj })
  if (pronto) await prontoParaEmitir(grupoId, empresa)
  return { grupoId, empresa, cnpj }
}

type Cenario = Base & { suffix: string; empresa: string; motoId: string; saleId: string; vendedorId: string; operadorId: string }

/** Uma Conta com uma moto vendida na loja, um operador que fez a venda e um vendedor da loja com a permissão de NF. */
async function cenario(): Promise<Cenario> {
  const suffix = randomUUID()
  const empresa = `empresa-sintetica-${suffix}`
  const base = await semearContaBase(db, { prefixo: 'NF535', nome: suffix, cnpj: cnpjDeTeste() })
  const vendedorId = await semearUsuario(db, base, { papel: 'vendedor', comConta: true })
  const operadorId = await semearUsuario(db, base, { papel: 'aux_adm', rotulo: 'operador', comConta: true })
  await db.execute(sql`update usuarios set emite_nf_saida = true where id = ${vendedorId}`)
  await prontoParaEmitir(base.grupoId, empresa)
  const modeloId = await insertId(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('Teste', ${suffix}, 'autopropelido', '1000W', 'Brushless', '45') returning id`)
  const motoId = await insertId(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status)
    values (${suffix}, ${modeloId}, ${base.lojaId}, 'PRETA', '1', 'vendida') returning id`)
  await db.execute(sql`insert into motos_fiscal (moto_id, emitente_cnpj, ncm, x_prod, origem)
    values (${motoId}, '00000000000000', '87116000', 'DESCRICAO LITERAL TESTE', '0')`)
  const pedidoId = await insertId(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${base.lojaId}, ${operadorId}) returning id`)
  const saleId = await insertId(sql`insert into vendas
    (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf,
      cliente_logradouro, cliente_numero, cliente_bairro, cliente_cidade, cliente_estado, cliente_cep,
      valor, forma_pagamento, pagamentos, nf_liberada_em)
    values (${pedidoId}, ${motoId}, ${base.lojaId}, ${operadorId}, ${operadorId}, 'Comprador sintético', '35281765043',
      'Rua Comprador', '10', 'Centro', 'Varginha', 'MG', '37000000', 1000, 'dinheiro',
      '[{"tipo":"dinheiro","valor":1000}]'::jsonb, now()) returning id`)
  return { ...base, suffix, empresa, motoId, saleId, vendedorId, operadorId }
}
const emitir = (motoId: string) => actions.transmitirNfePropriaAction(motoId, null, undefined, null, null, null)
const notasGravadas = async (vendaId: string) =>
  (await execRows(sql`select count(*)::int n from notas_fiscais_saida where venda_id = ${vendaId}`))[0].n as number
const notaDaVenda = async (vendaId: string) =>
  (await execRows(sql`select id from notas_fiscais_saida where venda_id = ${vendaId} limit 1`))[0].id as string
/** CNPJ de grupo do cenário (o único do grupo), formatado como a frase de emissão mostra. */
const cnpjDoCenario = async (f: Cenario) => formatarCpfCnpj(await cnpjDoId(db, await cnpjIdDoGrupo(db, f.grupoId)))
/** A frase de recusa quando só falta a regra fiscal do CNPJ do cenário. */
const fraseSemRegra = async (f: Cenario, complemento: string) =>
  `A NF desta moto sai pelo CNPJ ${await cnpjDoCenario(f)}, que ainda não está pronto para emitir: sem regra fiscal. ${complemento}.`
/** Id que não existe em nenhuma Conta: a resposta de "não encontrada" tem de ser igual à da nota de outra Conta. */
const naoExiste = randomUUID()
/** O comprador do cenário, como a tela o manda. `extra` troca só o que o teste quer provar. */
const compradorDoCenario = (extra: Record<string, unknown> = {}) => ({
  clienteNome: 'Comprador sintético', clienteCpf: '35281765043', clienteCep: '37000000', clienteLogradouro: 'Rua Comprador',
  clienteNumero: '10', clienteComplemento: null, clienteBairro: 'Centro', clienteCidade: 'Varginha', clienteEstado: 'MG',
  clienteIndicadorIe: null, clienteInscricaoEstadual: null, ...extra,
})
const recusarNota = (notaId: string, status: string, motivo: string) =>
  db.execute(sql`update notas_fiscais_saida set status = ${status}, motivo_status = ${motivo} where id = ${notaId}`)
const FRASE_SO_IE = 'Só a inscrição estadual do comprador muda aqui; o resto do cadastro é com a administração.'

test('vendedor com a permissão emite a NF da venda da própria loja, com a função liberada', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  const r = await emitir(f.motoId)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads.length, 1, 'a Nota Gateway recebe o pedido')
  assert.equal(await notasGravadas(f.saleId), 1, 'a NF fica gravada na venda')
  const [nf] = await execRows(sql`select cnpj_grupo_id from notas_fiscais_saida where venda_id = ${f.saleId}`)
  assert.equal(nf.cnpj_grupo_id, await cnpjIdDoGrupo(db, f.grupoId), 'a NF leva o CNPJ único do grupo')
})

test('vendedor vê a NF da venda da própria loja: status, número, ambiente, link do PDF e o motivo da recusa', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  const r = await actions.notasDaVendaAction(f.saleId)
  assert.equal(r.ok && r.notas.length, 1)
  const nota = r.ok ? r.notas[0] : null
  assert.ok(nota)
  assert.equal(nota.status, 'Autorizada')
  assert.equal(nota.numero, '9001')
  assert.equal(nota.ambiente, 'Homologacao')
  assert.equal(nota.linkDanfe, 'https://exemplo.invalid/danfe.pdf')
  await recusarNota(nota.id, 'Negada', 'Rejeição sintética: CEST inválido')
  const depois = await actions.notasDaVendaAction(f.saleId)
  assert.equal(depois.ok && depois.notas[0].status, 'Negada')
  assert.equal(depois.ok && depois.notas[0].motivoStatus, 'Rejeição sintética: CEST inválido')
})

test('sem NOTAGATEWAY_TOKEN, a prévia e a transmissão recebem a frase do servidor, sem chamar a Nota Gateway e sem gravar nada', async () => {
  const FRASE = 'Não deu para falar com a Nota Gateway agora: a configuração do servidor está incompleta. Avise a equipe do MOVA.'
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads, chamadas } = network()
  const antes = process.env.NOTAGATEWAY_TOKEN
  delete process.env.NOTAGATEWAY_TOKEN
  try {
    assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), FRASE)
    assert.equal(erroDe(await emitir(f.motoId)), FRASE)
  } finally {
    process.env.NOTAGATEWAY_TOKEN = antes
  }
  assert.equal(chamadas, 0, 'nenhuma chamada à Nota Gateway')
  assert.equal(payloads.length, 0)
  assert.equal(await notasGravadas(f.saleId), 0)
})

test('com NOTAGATEWAY_TOKEN, o header Authorization leva a variável, não o token cifrado que ficou na linha', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { autorizacoes } = network()
  const r = await emitir(f.motoId)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.ok(autorizacoes.length > 0, 'a Nota Gateway foi chamada')
  assert.deepEqual([...new Set(autorizacoes)], ['Basic token-de-teste-nao-real'])
})

test('com NOTAGATEWAY_TOKEN e a linha sem token, a emissão sai e o header leva a variável', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set token = null where grupo_id = ${f.grupoId}`)
  logado(f.vendedorId)
  const { autorizacoes } = network()
  const r = await emitir(f.motoId)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.ok(autorizacoes.length > 0, 'a Nota Gateway foi chamada')
  assert.deepEqual([...new Set(autorizacoes)], ['Basic token-de-teste-nao-real'])
})

test('liberação desligada: o vendedor com permissão não emite nem vê a NF, recebe a frase da função e nada sai', async () => {
  const f = await cenario()
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal(erroDe(await emitir(f.motoId)), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.equal(payloads.length, 0)
  assert.equal(await notasGravadas(f.saleId), 0)
  const notas = await actions.notasDaVendaAction(f.saleId)
  assert.equal(notas.ok ? '' : notas.error, MENSAGEM_LIBERACAO_DESLIGADA, 'ver a NF também depende da função')
})

test('venda de outra loja do mesmo grupo: o vendedor recebe a frase de moto sem venda, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const outraLoja = await db.transaction(tx => semearLoja(tx, f.grupoId, `Loja outra ${f.suffix}`))
  await db.execute(sql`update usuarios set loja_id = ${outraLoja} where id = ${f.vendedorId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal(erroDe(await emitir(f.motoId)), SEM_VENDA)
  assert.equal(payloads.length, 0)
})

test('Conta B: o vendedor com permissão recebe "Nenhuma venda encontrada para esta moto" para a moto da Conta A, e nada sai', async () => {
  const a = await cenario()
  const b = await cenario()
  await ligarChave(a.grupoId)
  await ligarChave(b.grupoId)
  logado(b.vendedorId)
  const { payloads } = network()
  assert.equal(erroDe(await emitir(a.motoId)), SEM_VENDA)
  assert.equal(payloads.length, 0)
  assert.equal(await notasGravadas(a.saleId), 0, 'a venda da Conta A segue sem NF')
})

test('permissão revogada vale na próxima ação: a consulta que dava certo passa a recusar', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  assert.equal((await actions.notasDaVendaAction(f.saleId)).ok, true)
  await db.execute(sql`update usuarios set emite_nf_saida = false where id = ${f.vendedorId}`)
  const depois = await actions.notasDaVendaAction(f.saleId)
  assert.equal(erroDe(depois), 'Sem permissão para consultar NF de saída')
})

test('cancelar e descartar tentativa seguem com a administração: o vendedor com permissão recebe "Sem permissão" e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  const notaId = randomUUID()
  assert.equal(erroDe(await actions.cancelarNfePropriaAction(notaId, 'motivo sintético')), 'Sem permissão para cancelar NF de saída')
  assert.equal(erroDe(await actions.descartarTentativaAction(notaId)), 'Sem permissão para descartar NF de saída')
  assert.equal(payloads.length, 0)
})

test('moto comprada por outro CNPJ: a função liberada só na loja não basta; a NF sai só com a liberação também no grupo que comprou', async () => {
  const f = await cenario()
  const entrada = await outroGrupo(f.contaId)
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update motos set grupo_entrada_id = ${entrada.grupoId}, cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${entrada.grupoId}) where id = ${f.motoId}`)
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads, empresas } = network()
  assert.equal(erroDe(await emitir(f.motoId)), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.equal(payloads.length, 0)
  await ligarChave(entrada.grupoId)
  const r = await emitir(f.motoId)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(empresas, [entrada.empresa], 'sai pelo CNPJ que comprou a moto')
})

test('grupo que comprou a moto e ainda não emite: vendedor e aux_adm recebem "Peça à administração"; só quem configura vê o caminho da tela de Admin', async () => {
  const f = await cenario()
  const entrada = await outroGrupo(f.contaId, false)
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update motos set grupo_entrada_id = ${entrada.grupoId}, cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${entrada.grupoId}) where id = ${f.motoId}`)
  await ligarChave(f.grupoId)
  await ligarChave(entrada.grupoId)
  logado(f.vendedorId)
  const doVendedor = erroDe(await actions.previsualizarNfePropriaAction(f.motoId))
  logado(f.operadorId)
  const doOperador = erroDe(await actions.previsualizarNfePropriaAction(f.motoId))
  const socioId = await semearUsuario(db, f, { papel: 'admin_socio', rotulo: 'socio', comConta: true })
  logado(socioId)
  const doSocio = erroDe(await actions.previsualizarNfePropriaAction(f.motoId))
  assert.equal(doVendedor, `A NF desta moto sai pelo CNPJ ${formatarCpfCnpj(entrada.cnpj)}, que ainda não está pronto para emitir: sem certificado A1 válido, sem empresa na Nota Gateway e sem regra fiscal. Peça à administração.`)
  assert.equal(doOperador, doVendedor)
  assert.equal(doSocio, doVendedor.replace('Peça à administração', 'Veja Admin → Notas fiscais'))
})

test('lista do vendedor: a venda da moto de outro CNPJ só ganha o botão com a função liberada também no grupo que comprou', async () => {
  const f = await cenario()
  const entrada = await outroGrupo(f.contaId)
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update motos set grupo_entrada_id = ${entrada.grupoId}, cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${entrada.grupoId}) where id = ${f.motoId}`)
  await ligarChave(f.grupoId)
  const venda = { id: f.saleId, lojaId: f.lojaId, motoId: f.motoId }
  assert.deepEqual(await lista.vendasComNfDoUsuario(await lerUsuario(f.vendedorId), [venda]), [], 'sem a função no grupo que comprou, não há botão')
  await ligarChave(entrada.grupoId)
  assert.deepEqual(await lista.vendasComNfDoUsuario(await lerUsuario(f.vendedorId), [venda]), [f.saleId])
})

test('disponibilidade: a moto da Conta A não aparece para o vendedor da Conta B, com permissão e função liberada nela; a própria aparece', async () => {
  const a = await cenario()
  const b = await cenario()
  await ligarChave(a.grupoId)
  await ligarChave(b.grupoId)
  logado(b.vendedorId)
  assert.deepEqual(await actions.nfePropriaDisponivelAction(a.motoId), { disponivel: false, ambiente: null, aviso: null, tributacaoEditavel: false })
  logado(a.vendedorId)
  assert.equal((await actions.nfePropriaDisponivelAction(a.motoId)).disponivel, true)
})

test('disponibilidade com id de moto que não é UUID: a tela recebe o mesmo resultado da moto inexistente, sem aviso', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  assert.deepEqual(await actions.nfePropriaDisponivelAction('nao-e-um-uuid'), { disponivel: false, ambiente: null, aviso: null, tributacaoEditavel: false })
  assert.deepEqual(await actions.nfePropriaDisponivelAction('nao-e-um-uuid'), await actions.nfePropriaDisponivelAction(naoExiste))
})

test('consultar nota: a nota da Conta A, para o vendedor da Conta B, responde igual a nota inexistente', async () => {
  const a = await cenario()
  const b = await cenario()
  await ligarChave(a.grupoId)
  await ligarChave(b.grupoId)
  network()
  logado(a.vendedorId)
  assert.equal((await emitir(a.motoId)).ok, true)
  const notaId = await notaDaVenda(a.saleId)
  logado(b.vendedorId)
  const deOutra = erroDe(await actions.consultarNfePropriaAction(notaId))
  assert.equal(deOutra, 'Nota não encontrada')
  assert.equal(deOutra, erroDe(await actions.consultarNfePropriaAction(naoExiste)))
})

// Cobertura do escopo da pré-visualização: passa com o código atual, não muda comportamento.
test('pré-visualizar: a moto da Conta A, para o vendedor da Conta B, responde igual a moto inexistente', async () => {
  const a = await cenario()
  const b = await cenario()
  await ligarChave(a.grupoId)
  await ligarChave(b.grupoId)
  logado(b.vendedorId)
  const deOutra = erroDe(await actions.previsualizarNfePropriaAction(a.motoId))
  assert.ok(deOutra, 'a recusa traz uma frase')
  assert.equal(deOutra, erroDe(await actions.previsualizarNfePropriaAction(naoExiste)))
})

test('corrigir e reenviar: o vendedor da Conta B recebe "Nenhuma venda encontrada para esta moto" para a moto da Conta A, e nada sai', async () => {
  const a = await cenario()
  const b = await cenario()
  await ligarChave(a.grupoId)
  await ligarChave(b.grupoId)
  logado(b.vendedorId)
  const { payloads } = network()
  // A correção vazia basta: o pedido para antes de ler qualquer campo dela.
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(a.motoId, {})), SEM_VENDA)
  assert.equal(payloads.length, 0)
})

test('notas da venda: venda de outra loja do mesmo grupo responde igual a venda inexistente', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const outraLoja = await db.transaction(tx => semearLoja(tx, f.grupoId, `Loja irmã ${f.suffix}`))
  await db.execute(sql`update usuarios set loja_id = ${outraLoja} where id = ${f.vendedorId}`)
  logado(f.vendedorId)
  const daIrma = erroDe(await actions.notasDaVendaAction(f.saleId))
  assert.equal(daIrma, 'Venda não encontrada')
  assert.equal(daIrma, erroDe(await actions.notasDaVendaAction(naoExiste)))
})

test('CEST, NCM e ficha são da administração: o vendedor não grava a ficha nem reenvia com NCM diferente, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const { payloads } = network()
  logado(f.vendedorId)
  assert.equal((await emitir(f.motoId)).ok, true)
  const cestDe = async () => (await execRows(sql`select cest from motos_fiscal where moto_id = ${f.motoId}`))[0].cest
  const cestAntes = await cestDe()
  const enviadasAntes = payloads.length
  assert.match(erroDe(await actions.salvarCestMotoAction(f.motoId, '2600200')), /^Sem permissão/)
  assert.equal(await cestDe(), cestAntes)
  const fiscalDe = async () => (await execRows(sql`select ncm, cest, x_prod from motos_fiscal where moto_id = ${f.motoId}`))[0]
  const fiscalAntes = await fiscalDe()
  assert.match(erroDe(await actions.salvarFichaMotoAction(f.motoId, { xProd: 'OUTRA DESCRICAO', ncm: '99999999', cest: '2600200', unidade: 'UN', origem: '0' })), /^Sem permissão/)
  assert.deepEqual(await fiscalDe(), fiscalAntes)
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '99999999', cest: cestAntes ?? '' } })), 'NCM e CEST são corrigidos pela administração.')
  assert.equal(payloads.length, enviadasAntes)
})

test('pedido forjado na nota denegada: o ieComprador com nome e CPF não troca o comprador, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Denegada', '302 - Uso Denegado')
  // Pessoa jurídica: só ela chega à gravação da IE (pessoa física recusa antes, por outra regra).
  await db.execute(sql`update vendas set cliente_cpf = '11222333000181' where id = ${f.saleId}`)
  const enviadasAntes = payloads.length
  const forjado = { ieComprador: { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '123456789', clienteNome: 'Outra Pessoa', clienteCpf: '11222333000181' } } as CorrecaoNf
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, forjado)), FRASE_SO_IE)
  const [v] = await execRows(sql`select cliente_nome, cliente_cpf from vendas where id = ${f.saleId}`)
  assert.equal(v.cliente_nome, 'Comprador sintético')
  assert.equal(v.cliente_cpf, '11222333000181')
  assert.equal(payloads.length, enviadasAntes)
})

test('e-mail e celular do comprador: o reenvio do vendedor com esses campos vazios não os apaga, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  await db.execute(sql`update vendas set cliente_email = 'ana@exemplo.invalid', cliente_celular = '31999990000' where id = ${f.saleId}`)
  const enviadasAntes = payloads.length
  const forjado = { comprador: compradorDoCenario({ clienteEmail: '', clienteCelular: '' }) } as CorrecaoNf
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, forjado)), FRASE_SO_IE)
  const [v] = await execRows(sql`select cliente_email, cliente_celular from vendas where id = ${f.saleId}`)
  assert.equal(v.cliente_email, 'ana@exemplo.invalid')
  assert.equal(v.cliente_celular, '31999990000')
  assert.equal(payloads.length, enviadasAntes)
})

test('reenvio do vendedor com o comprador como está: a recusada é reenviada com o mesmo id, sem linha nova', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  const recusada = await notaDaVenda(f.saleId)
  await recusarNota(recusada, 'Negada', '539 - Duplicidade')
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { comprador: compradorDoCenario() } as CorrecaoNf)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(await notasGravadas(f.saleId), 1)
  const [reenviada] = await execRows(sql`select status from notas_fiscais_saida where id = ${recusada}`)
  assert.notEqual(reenviada.status, 'Negada')
})

test('NF viva: o vendedor não reenvia nem gera segunda NF, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  const enviadasAntes = payloads.length
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { comprador: compradorDoCenario() } as CorrecaoNf)
  assert.equal(erroDe(r), 'A última nota desta venda não está recusada: não há o que corrigir')
  assert.equal(payloads.length, enviadasAntes)
  assert.equal(await notasGravadas(f.saleId), 1)
})

test('notas da venda: a venda da Conta A, para o vendedor da Conta B, responde igual a venda inexistente', async () => {
  const a = await cenario()
  const b = await cenario()
  await ligarChave(a.grupoId)
  await ligarChave(b.grupoId)
  logado(b.vendedorId)
  assert.equal(erroDe(await actions.notasDaVendaAction(a.saleId)), erroDe(await actions.notasDaVendaAction(naoExiste)))
})

test('moto que não existe não tem grupo emissor: o registro some, não cai no grupo da loja', async () => {
  const f = await cenario()
  assert.equal(await grupoEmissor.grupoEmissorDaVenda(naoExiste, f.lojaId), null)
})

test('transmitir com NF viva em produção: o envio acompanha a nota que existe e não manda outra à Nota Gateway', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  // O gate do client recusa produção fora do deploy de produção; a fronteira continua o fetch mockado.
  await comDeployDeProducao(async () => {
    const primeira = await emitir(f.motoId)
    assert.equal(primeira.ok, true, JSON.stringify(primeira))
    const enviadasAntes = payloads.length
    // Sem o número gravado na venda, a segunda emissão chega ao ramo da nota viva (não ao "já tem a NF").
    await db.execute(sql`update vendas set nota_fiscal_saida = null where id = ${f.saleId}`)
    const segunda = await emitir(f.motoId)
    assert.equal(segunda.ok, true, JSON.stringify(segunda))
    assert.equal(payloads.length, enviadasAntes, 'nenhum pedido novo à Nota Gateway')
  })
  assert.equal(await notasGravadas(f.saleId), 1)
})

test('emissão nova do vendedor depois de uma recusa: observação e DIFAL recebem a frase da IE; nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  const enviadasAntes = payloads.length
  assert.equal(erroDe(await actions.transmitirNfePropriaAction(f.motoId, null, undefined, 'Observação sintética', null, null)), FRASE_SO_IE)
  assert.equal(erroDe(await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, { aliquotaInterna: '18', fcp: '' }, null)), FRASE_SO_IE)
  assert.equal(payloads.length, enviadasAntes)
  assert.equal(await notasGravadas(f.saleId), 1)
})

test('emissão nova do vendedor depois de uma recusa: o endereço do comprador que a tela pré-preenche não recebe a frase da IE; modalidade escolhida recebe e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  const daTela: DadosTransporte = transporteDoComprador(compradorDoCenario())
  const enviadasAntes = payloads.length
  assert.equal(erroDe(await actions.transmitirNfePropriaAction(f.motoId, null, { ...daTela, modalidade: 'SemTransporte' }, null, null, null)), FRASE_SO_IE)
  assert.equal(payloads.length, enviadasAntes)
  assert.notEqual(erroDe(await actions.transmitirNfePropriaAction(f.motoId, null, daTela, null, null, null)), FRASE_SO_IE)
})

test('emissão nova do vendedor depois de uma recusa: a observação editada da nota anterior, que a tela devolve, não recebe a frase da IE', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  const editada = 'Observação editada sintética'
  assert.equal((await actions.transmitirNfePropriaAction(f.motoId, null, undefined, editada, null, null)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  assert.notEqual(erroDe(await actions.transmitirNfePropriaAction(f.motoId, null, undefined, editada, null, null)), FRASE_SO_IE)
})

test('reenvio do vendedor que apaga a observação editada da nota anterior: recebe a frase da IE e nada sai (#535)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  const editada = 'Observação editada sintética'
  assert.equal((await actions.transmitirNfePropriaAction(f.motoId, null, undefined, editada, null, null)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  const enviadasAntes = payloads.length
  const comprador = { comprador: compradorDoCenario() } as CorrecaoNf
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, comprador, null, undefined, '')), FRASE_SO_IE)
  assert.equal(payloads.length, enviadasAntes)
})

test('reenvio só da IE do vendedor com observação editada na tentativa anterior: passa e a NF leva a observação editada (#535)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  const editada = 'Observação editada sintética'
  assert.equal((await actions.transmitirNfePropriaAction(f.motoId, null, undefined, editada, null, null)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Denegada', '302 - Uso Denegado')
  await db.execute(sql`update vendas set cliente_cpf = '11222333000181' where id = ${f.saleId}`)
  await db.execute(sql`insert into clientes (nome, cpf_cnpj, conta_id) values ('Comprador sintético', '11222333000181', ${f.contaId})`)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { ieComprador: { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '123456789' } } as CorrecaoNf)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads.at(-1)?.cliente?.inscricaoEstadual, '123456789', 'a NF enviada leva a IE corrigida')
  assert.equal(payloads.at(-1)?.informacoesAdicionais, editada, 'a NF enviada leva a observação editada da tentativa anterior, não o padrão')
})

test('reenvio só da IE do vendedor com observação editada numa recusa de outro grupo da Conta: a NF leva a observação editada (#628)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  const editada = 'Observação editada sintética'
  const outro = await outroGrupo(f.contaId, false)
  const numero = (await execRows(sql`select numero from vendas where id = ${f.saleId}`))[0].numero as number
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, motivo_status, payload)
    values (${f.saleId}, ${numero}, ${outro.grupoId}, ${`mova-homolog-${numero}-1`}, 'Homologacao', 'Denegada', '302 - Uso Denegado',
      ${JSON.stringify({ informacoesAdicionais: editada })}::jsonb)`)
  await db.execute(sql`update vendas set cliente_cpf = '11222333000181' where id = ${f.saleId}`)
  await db.execute(sql`insert into clientes (nome, cpf_cnpj, conta_id) values ('Comprador sintético', '11222333000181', ${f.contaId})`)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { ieComprador: { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '123456789' } } as CorrecaoNf)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads.at(-1)?.informacoesAdicionais, editada, 'a NF enviada leva a observação editada da recusa do outro grupo, não o padrão')
})

test('bloqueio da NF: a venda de outra Conta responde igual a moto sem venda; a da própria Conta aparece', async () => {
  const f = await cenario()
  const b = await cenario()
  logado(b.vendedorId)
  assert.deepEqual(await assinatura.verificarBloqueioNfAction(f.motoId), await assinatura.verificarBloqueioNfAction(randomUUID()))
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  assert.equal((await assinatura.verificarBloqueioNfAction(f.motoId)).vendaId, f.saleId)
})

test('correção pela administração com contrato sem assinatura ou ficha faltando: aux_adm, sócio e admin geral não mudam a IE da venda (critérios 7 e 8)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const socioId = await semearUsuario(db, f, { papel: 'admin_socio', rotulo: 'socio', comConta: true })
  const adminId = await semearUsuario(db, f, { papel: 'admin_geral', rotulo: 'geral', comConta: true })
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Denegada', '302 - Uso Denegado')
  await db.execute(sql`update vendas set cliente_cpf = '11222333000181', nf_liberada_em = null where id = ${f.saleId}`)
  const ieDaVenda = async () => (await execRows(sql`select cliente_indicador_ie, cliente_inscricao_estadual from vendas where id = ${f.saleId}`))[0]
  const antes = await ieDaVenda()
  const pedido = { ieComprador: { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '123456789' } } as CorrecaoNf
  for (const id of [f.operadorId, socioId, adminId]) {
    logado(id)
    assert.match(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, pedido)), /^O contrato desta venda ainda não foi assinado pelo cliente/, id)
    assert.deepEqual(await ieDaVenda(), antes, id)
  }
  await db.execute(sql`update vendas set nf_liberada_em = now() where id = ${f.saleId}`)
  await db.execute(sql`delete from motos_fiscal where moto_id = ${f.motoId}`)
  for (const id of [f.operadorId, socioId, adminId]) {
    logado(id)
    assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, pedido)), 'Moto sem ficha fiscal. Preencha a ficha antes de transmitir.', id)
    assert.deepEqual(await ieDaVenda(), antes, id)
  }
})

test('sem contrato assinado nem liberação de exceção, a transmissão da NF própria é recusada e nada sai (critério 7)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update vendas set nf_liberada_em = null where id = ${f.saleId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.match(erroDe(await emitir(f.motoId)), /^O contrato desta venda ainda não foi assinado pelo cliente/)
  assert.equal(payloads.length, 0)
  assert.equal(await notasGravadas(f.saleId), 0)
})

test('ficha fiscal faltando: o vendedor recebe a frase da administração e o aux_adm, a de preencher; nada sai (critério 8)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`delete from motos_fiscal where moto_id = ${f.motoId}`)
  const { payloads } = network()
  logado(f.vendedorId)
  assert.equal(erroDe(await emitir(f.motoId)), 'Moto sem ficha fiscal. Peça à administração.')
  logado(f.operadorId)
  assert.equal(erroDe(await emitir(f.motoId)), 'Moto sem ficha fiscal. Preencha a ficha antes de transmitir.')
  assert.equal(payloads.length, 0)
  assert.equal(await notasGravadas(f.saleId), 0)
})

test('IE corrigida pelo vendedor na nota denegada grava na venda, não no cadastro do cliente (a confirmar com o Luis); a reemissão cria a segunda linha da NF (critério 3)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Denegada', '302 - Uso Denegado')
  await db.execute(sql`update vendas set cliente_cpf = '11222333000181' where id = ${f.saleId}`)
  await db.execute(sql`insert into clientes (nome, cpf_cnpj, conta_id) values ('Comprador sintético', '11222333000181', ${f.contaId})`)
  const cadastroAntes = (await execRows(sql`select indicador_ie, inscricao_estadual from clientes where conta_id = ${f.contaId} and cpf_cnpj = '11222333000181'`))[0]
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { ieComprador: { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '123456789' } } as CorrecaoNf)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(await notasGravadas(f.saleId), 2, 'a denegada fica e a NF nova é outra linha')
  assert.equal(payloads.at(-1)?.cliente?.inscricaoEstadual, '123456789', 'a NF enviada à Nota Gateway leva a IE corrigida')
  const [v] = await execRows(sql`select cliente_indicador_ie, cliente_inscricao_estadual from vendas where id = ${f.saleId}`)
  assert.equal(v.cliente_indicador_ie, 'contribuinte')
  assert.equal(v.cliente_inscricao_estadual, '123456789')
  const [c] = await execRows(sql`select indicador_ie, inscricao_estadual from clientes where conta_id = ${f.contaId} and cpf_cnpj = '11222333000181'`)
  assert.deepEqual(c, cadastroAntes, 'o cadastro do cliente não muda pelo vendedor')
})

test('reenvio do vendedor com RENAVE, transporte, observação, DIFAL ou ano da nota: cada um recebe a frase da IE; nada enviado e nenhuma nota nova', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  const enviadasAntes = payloads.length
  const comprador = { comprador: compradorDoCenario() } as CorrecaoNf
  const reenvios: [string, () => ReturnType<typeof actions.corrigirEReenviarNfAction>][] = [
    ['RENAVE', () => actions.corrigirEReenviarNfAction(f.motoId, comprador, { chassi: f.suffix } as DadosRenave)],
    ['transporte', () => actions.corrigirEReenviarNfAction(f.motoId, comprador, null, { enderecoEntrega: { cpfCnpjDestinatario: '35281765043' } } as DadosTransporte)],
    ['observação', () => actions.corrigirEReenviarNfAction(f.motoId, comprador, null, undefined, 'Observação sintética')],
    ['DIFAL', () => actions.corrigirEReenviarNfAction(f.motoId, comprador, null, undefined, null, { aliquotaInterna: '18', fcp: '' })],
    ['ano da nota', () => actions.corrigirEReenviarNfAction(f.motoId, comprador, null, undefined, null, null, { anoFabricacao: '2026', anoModelo: '2026' })],
  ]
  for (const [campo, reenviar] of reenvios) assert.equal(erroDe(await reenviar()), FRASE_SO_IE, campo)
  assert.equal(payloads.length, enviadasAntes)
  assert.equal(await notasGravadas(f.saleId), 1)
})

test('emissão nova do vendedor depois de recusa, venda que exige ano: o mesmo ano da recusa é recusado; nada sai (#535)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await ligarLiberacao(db, 'nf_ano_revisao', 'escolhidos', [f.grupoId])
  logado(f.vendedorId)
  const { payloads } = network()
  const anos = { anoFabricacao: '2026', anoModelo: '2026' }
  try {
    assert.equal((await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, anos)).ok, true)
    await recusarNota(await notaDaVenda(f.saleId), 'Negada', '478 - Rejeição: ano da nota')
    const enviadasAntes = payloads.length
    const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, anos)
    assert.equal(erroDe(r), 'Para o veículo, o ano da nota ou o DIFAL, peça à administração.')
    assert.equal(payloads.length, enviadasAntes)
    assert.equal(await notasGravadas(f.saleId), 1)
  } finally {
    await desligarLiberacao(db, 'nf_ano_revisao')
  }
})

test('venda que exige ano, com uma recusa antiga e a última tentativa cancelada: a tela não abre recusa e o servidor deixa o vendedor emitir (#535)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await ligarLiberacao(db, 'nf_ano_revisao', 'escolhidos', [f.grupoId])
  const { payloads } = network()
  const anos = { anoFabricacao: '2026', anoModelo: '2026' }
  try {
    logado(f.vendedorId)
    assert.equal((await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, anos)).ok, true)
    const antiga = await notaDaVenda(f.saleId)
    await recusarNota(antiga, 'Denegada', '302 - Uso Denegado')
    await db.execute(sql`update notas_fiscais_saida set criado_em = now() - interval '1 hour' where id = ${antiga}`)
    // Denegada não se reenvia com o mesmo id: a tentativa seguinte da venda leva o id 2.
    const numero = (await execRows(sql`select venda_numero n from notas_fiscais_saida where id = ${antiga}`))[0].n as number
    await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, payload, criado_em)
      values (${f.saleId}, ${numero}, ${f.grupoId}, ${idExternoNfe(numero, 2, 'Homologacao')}, 'Homologacao', 'Cancelada', '{}'::jsonb, now())`)
    assert.equal(await notasGravadas(f.saleId), 2)

    logado(f.vendedorId)
    const lista = await actions.notasDaVendaAction(f.saleId)
    if (!lista.ok) assert.fail(lista.error)
    assert.equal(recusaParaAbrir(lista.notas, 'Homologacao'), null, 'a tela não abre recusa')

    const enviadasAntes = payloads.length
    const r = await actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, null, anos)
    assert.deepEqual({ ok: r.ok, erro: erroDe(r) }, { ok: true, erro: '' })
    assert.equal(payloads.length, enviadasAntes + 1)
  } finally {
    await desligarLiberacao(db, 'nf_ano_revisao')
  }
})

// Corpo livre da NG com empresaId e caminho: quem administra vê como a dev; o vendedor, só o status (#607).
const CORPO_DA_NG = 'empresa EMPRESA-SECRETA-456 não encontrada em /v2/empresas/EMPRESA-SECRETA-456/nf-e'
const motivoDaNota = async (vendaId: string) =>
  (await execRows(sql`select motivo_status as motivo from notas_fiscais_saida where id = ${await notaDaVenda(vendaId)}`))[0]?.motivo

/** 4xx fora da lista com corpo que ecoa o empresaId: o corpo nem chega ao banco, ao log nem à tela de nenhum papel (#607). */
test('4xx da NG fora da lista, com corpo que ecoa o empresaId: nem o banco, o log nem a tela de nenhum papel recebem o corpo (#607)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.operadorId)
  network({ status: 400, corpo: CORPO_DA_NG })
  const r = await emitir(f.motoId)
  assert.equal(erroDe(r), 'Nota Gateway recusou a nota: HTTP 400')
  assert.equal(await motivoDaNota(f.saleId), 'Nota Gateway recusou a nota: HTTP 400')
  const log = await execRows(sql`select detalhe::text as d from log_acoes where tipo = 'nf_emitida' and detalhe->>'vendaId' = ${f.saleId}`)
  assert.ok(log.some(l => l.d.includes('Nota Gateway recusou a nota: HTTP 400')), 'o log de envio grava o motivo cortado')
  for (const l of log) assert.doesNotMatch(l.d, /EMPRESA-SECRETA-456/)

  for (const [quem, id] of [['administração', f.operadorId], ['vendedor', f.vendedorId]] as const) {
    logado(id)
    const lista = await actions.notasDaVendaAction(f.saleId)
    if (!lista.ok) assert.fail(lista.error)
    assert.deepEqual(lista.notas.map(n => n.motivoStatus), ['Nota Gateway recusou a nota: HTTP 400'], `lista do ${quem}`)
    const previa = await actions.previsualizarNfePropriaAction(f.motoId)
    if (!previa.ok) assert.fail(previa.error)
    assert.deepEqual(previa.notas.map(n => n.motivoStatus), ['Nota Gateway recusou a nota: HTTP 400'], `prévia do ${quem}`)
  }
})

const CORPO_COM_CODIGO_DA_EMPRESA = 'Código: GW7324\r\nDescrição: formato do CFOP não aceito; empresa EMPRESA-SECRETA-456 em /v2/empresas/EMPRESA-SECRETA-456/nf-e'
test('nota da administração com código GW de empresa: o vendedor lê o código na frase e a tela abre "empresa", sem o empresaId (#607)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.operadorId)
  network({ status: 400, corpo: CORPO_COM_CODIGO_DA_EMPRESA })
  assert.equal((await emitir(f.motoId)).ok, false)

  logado(f.vendedorId)
  const lista = await actions.notasDaVendaAction(f.saleId)
  if (!lista.ok) assert.fail(lista.error)
  const [nota] = lista.notas
  assert.equal(nota.motivoStatus, 'Nota Gateway recusou a nota: HTTP 400 (Código: GW7324)')
  assert.deepEqual(telaDaRecusa(nota), { tipo: 'empresa' })
})

test('nota emitida pela administração, e o emissor depois virou vendedor: o vendedor lê o status, sem o corpo cru (#607)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.operadorId)
  network({ status: 400, corpo: CORPO_DA_NG })
  assert.equal((await emitir(f.motoId)).ok, false)
  await db.execute(sql`update usuarios set papel = 'vendedor', emite_nf_saida = true where id = ${f.operadorId}`)

  logado(f.vendedorId)
  const lista = await actions.notasDaVendaAction(f.saleId)
  if (!lista.ok) assert.fail(lista.error)
  assert.deepEqual(lista.notas.map(n => n.motivoStatus), ['Nota Gateway recusou a nota: HTTP 400'])
})

test('NG recusa a emissão do vendedor com corpo livre: a resposta e a nota gravada mostram só o status (#607)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network({ status: 400, corpo: CORPO_DA_NG })
  const r = await emitir(f.motoId)
  assert.equal(r.ok, false)
  assert.equal(erroDe(r), 'Nota Gateway recusou a nota: HTTP 400')
  assert.equal(await motivoDaNota(f.saleId), 'Nota Gateway recusou a nota: HTTP 400')
})

test('NG recusa a emissão da administração com corpo livre: a resposta e a nota gravada mostram só o status (#607)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.operadorId)
  network({ status: 400, corpo: CORPO_DA_NG })
  const r = await emitir(f.motoId)
  assert.equal(r.ok, false)
  assert.equal(erroDe(r), 'Nota Gateway recusou a nota: HTTP 400')
  assert.equal(await motivoDaNota(f.saleId), 'Nota Gateway recusou a nota: HTTP 400')
})

test('reenvio do vendedor sem contrato assinado: a IE corrigida não chega à venda nem ao cliente, e nada sai (critério 7)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Denegada', '302 - Uso Denegado')
  await db.execute(sql`update vendas set cliente_cpf = '11222333000181', nf_liberada_em = null where id = ${f.saleId}`)
  const enviadasAntes = payloads.length
  const ieDaVenda = async () => (await execRows(sql`select cliente_indicador_ie, cliente_inscricao_estadual from vendas where id = ${f.saleId}`))[0]
  const ieAntes = await ieDaVenda()
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { ieComprador: { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '123456789' } } as CorrecaoNf)
  assert.match(erroDe(r), /^O contrato desta venda ainda não foi assinado pelo cliente/)
  assert.deepEqual(await ieDaVenda(), ieAntes)
  assert.equal(payloads.length, enviadasAntes)
})

test('bloqueio da NF: vendedor com a permissão, sem a função liberada, recebe a resposta de moto sem venda (#535)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  assert.equal((await assinatura.verificarBloqueioNfAction(f.motoId)).vendaId, f.saleId)
  await desligarLiberacao(db, CHAVE)
  assert.deepEqual(await assinatura.verificarBloqueioNfAction(f.motoId), { vendaId: null, bloqueio: null, podeLiberar: false })
})

test('bloqueio da NF: vendedor da mesma loja sem a permissão de NF de saída recebe a resposta de moto sem venda (#891)', async () => {
  const f = await cenario()
  const semPermissao = await semearUsuario(db, f, { papel: 'vendedor', rotulo: 'semperm', comConta: true })
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  assert.equal((await assinatura.verificarBloqueioNfAction(f.motoId)).vendaId, f.saleId)
  logado(semPermissao)
  assert.deepEqual(await assinatura.verificarBloqueioNfAction(f.motoId), { vendaId: null, bloqueio: null, podeLiberar: false })
})

test('reenvio do vendedor com IE nova e observação recusada: a recusa vem antes da gravação e a IE da venda fica como estava (critério 8)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Denegada', '302 - Uso Denegado')
  const ieDaVenda = async () => (await execRows(sql`select cliente_indicador_ie, cliente_inscricao_estadual from vendas where id = ${f.saleId}`))[0]
  const antes = await ieDaVenda()
  const pedido = { ieComprador: { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '123456789' } } as CorrecaoNf
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, pedido, null, undefined, 'Observação sintética')), FRASE_SO_IE)
  assert.deepEqual(await ieDaVenda(), antes)
})

test('consultar nota: a venda de outra loja do mesmo grupo recebe "Nota não encontrada" mesmo sem configuração do grupo (a permissão vem antes)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  const notaId = await notaDaVenda(f.saleId)
  const outraLoja = await db.transaction(tx => semearLoja(tx, f.grupoId, `Loja outra ${f.suffix}`))
  await db.execute(sql`update usuarios set loja_id = ${outraLoja} where id = ${f.vendedorId}`)
  await db.execute(sql`delete from notagateway_config where grupo_id = ${f.grupoId}`)
  assert.equal(erroDe(await actions.consultarNfePropriaAction(notaId)), 'Nota não encontrada')
})

test('regra fiscal de saída não cadastrada: a prévia e a transmissão recusam com a frase da administração, sem o caminho da tela de Admin; nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`delete from regras_fiscais_saida where grupo_id = ${f.grupoId}`)
  const frase = await fraseSemRegra(f, 'Peça à administração')
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), frase)
  const erro = erroDe(await emitir(f.motoId))
  assert.equal(erro, frase)
  assert.doesNotMatch(erro, /Admin/)
  assert.equal(payloads.length, 0)
  assert.equal(await notasGravadas(f.saleId), 0)
})

test('regra fiscal sem a classificação do IBS/CBS: prévia e transmissão recusam com a falta e quem resolve; nada é gravado nem enviado', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update regras_fiscais_saida set class_trib_ibscbs = null where grupo_id = ${f.grupoId}`)
  const socioId = await semearUsuario(db, f, { papel: 'admin_socio', rotulo: 'socio', comConta: true })
  const cnpj = await cnpjDoCenario(f)
  const frase = (complemento: string) =>
    `A NF desta moto sai pelo CNPJ ${cnpj}, que ainda não está pronto para emitir: sem classificação tributária do IBS/CBS na regra fiscal. ${complemento}.`
  const rede = network()

  logado(f.vendedorId)
  assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), frase('Peça à administração'))
  assert.equal(erroDe(await emitir(f.motoId)), frase('Peça à administração'))

  logado(socioId)
  assert.equal(erroDe(await emitir(f.motoId)), frase('Veja Admin → Notas fiscais'))

  assert.equal(rede.chamadas, 0)
  assert.equal(await notasGravadas(f.saleId), 0)
})

test('regra fiscal faltando: aux_adm, que não abre Notas fiscais, recebe "Peça à administração", sem o caminho da tela de Admin; nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`delete from regras_fiscais_saida where grupo_id = ${f.grupoId}`)
  logado(f.operadorId)
  const { payloads } = network()
  const erro = erroDe(await emitir(f.motoId))
  assert.equal(erro, await fraseSemRegra(f, 'Peça à administração'))
  assert.doesNotMatch(erro, /Admin/)
  assert.equal(payloads.length, 0)
})

test('grupo da própria loja sem configuração de emissão: o vendedor recebe "Peça à administração", e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`delete from notagateway_config where grupo_id = ${f.grupoId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal(erroDe(await emitir(f.motoId)), `A NF desta moto sai pelo CNPJ ${await cnpjDoCenario(f)}, que ainda não está pronto para emitir: sem empresa na Nota Gateway. Peça à administração.`)
  assert.equal(payloads.length, 0)
})

test('grupo da própria loja sem certificado A1 válido: a mensagem diz o que falta e pede à administração, e nada sai (critério 8)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`delete from certificados_digitais where grupo_id = ${f.grupoId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal(erroDe(await emitir(f.motoId)), `A NF desta moto sai pelo CNPJ ${await cnpjDoCenario(f)}, que ainda não está pronto para emitir: sem certificado A1 válido. Peça à administração.`)
  assert.equal(payloads.length, 0)
  assert.equal(await notasGravadas(f.saleId), 0)
})

test('A1 vencido, sem empresa na Nota Gateway e sem regra fiscal: a recusa lista as três faltas, nesta ordem, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update certificados_digitais set valido_ate = now() - interval '1 day' where grupo_id = ${f.grupoId}`)
  await db.execute(sql`delete from notagateway_config where grupo_id = ${f.grupoId}`)
  await db.execute(sql`delete from regras_fiscais_saida where grupo_id = ${f.grupoId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal(erroDe(await emitir(f.motoId)), `A NF desta moto sai pelo CNPJ ${await cnpjDoCenario(f)}, que ainda não está pronto para emitir: sem certificado A1 válido, sem empresa na Nota Gateway e sem regra fiscal. Peça à administração.`)
  assert.equal(payloads.length, 0)
  assert.equal(await notasGravadas(f.saleId), 0)
})

test('ambiente de produção fora do deploy: quem administra a NF (aux_adm) vê onde trocar o ambiente, e nada sai (#535)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  logado(f.operadorId)
  const { payloads } = network()
  const erro = erroDe(await emitir(f.motoId))
  assert.match(erro, /Fora da produção, a Nota Gateway só roda em homologação: troque o ambiente do grupo em Admin → Notas fiscais/)
  assert.equal(payloads.length, 0)
})

test('ambiente de produção fora do deploy: o vendedor recebe a frase neutra, sem o caminho da tela de Admin, e nada sai (#535)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  const erro = erroDe(await emitir(f.motoId))
  assert.match(erro, /Fora da produção, a Nota Gateway só roda em homologação\. Peça à administração\./)
  assert.doesNotMatch(erro, /Admin/)
  assert.equal(payloads.length, 0)
})

test('carta, lista de cartas e ficha seguem com a administração: o vendedor recebe "Sem permissão"; inutilizar recusa como nota inexistente; nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const { payloads } = network()
  logado(f.vendedorId)
  assert.equal((await emitir(f.motoId)).ok, true)
  const notaId = await notaDaVenda(f.saleId)
  const enviadasAntes = payloads.length
  assert.match(erroDe(await cartas.emitirCartaCorrecaoAction(notaId, 'texto sintético da correção')), /^Sem permissão/)
  assert.match(erroDe(await cartas.cartasDaNotaAction(notaId)), /^Sem permissão/)
  const inutilizou = await notasEmitidas.pedirInutilizacaoAction(notaId, 'justificativa sintética')
  // A inutilização recusa quem não pode pedi-la com a frase de nota inexistente (grupoVisivel), não com "Sem permissão".
  assert.equal(inutilizou.ok ? '' : inutilizou.erro, 'NF não encontrada')
  assert.match(erroDe(await actions.salvarFichaMotoAction(f.motoId, { xProd: 'DESCRICAO LITERAL TESTE', ncm: '87116000', cest: '', unidade: 'UN', origem: '0' })), /^Sem permissão/)
  assert.equal(payloads.length, enviadasAntes)
})

// #536: a lista do vendedor e a emissão decidem pela NF viva da própria Conta.
const notaDeProducao = (vendaId: string, grupoId: string, status: string) => db.execute(sql`insert into notas_fiscais_saida
  (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, payload, criado_em)
  values (${vendaId}, (select numero from vendas where id = ${vendaId}), ${grupoId}, ${randomUUID()}, 'Producao', ${status}, '{}'::jsonb, now())`)

/** Outra venda da mesma Conta, numa loja dada, com moto e pedido próprios. */
async function vendaNaLoja(f: Cenario, lojaId: string) {
  const motoId = await insertId(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status)
    values (${randomUUID()}, (select modelo_id from motos where id = ${f.motoId}), ${lojaId}, 'PRETA', '1', 'vendida') returning id`)
  const pedidoId = await insertId(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${lojaId}, ${f.operadorId}) returning id`)
  const id = await insertId(sql`insert into vendas
    (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf,
      cliente_logradouro, cliente_numero, cliente_bairro, cliente_cidade, cliente_estado, cliente_cep,
      valor, forma_pagamento, pagamentos, nf_liberada_em)
    values (${pedidoId}, ${motoId}, ${lojaId}, ${f.operadorId}, ${f.operadorId}, 'Comprador sintético', '35281765043',
      'Rua Comprador', '10', 'Centro', 'Varginha', 'MG', '37000000', 1000, 'dinheiro',
      '[{"tipo":"dinheiro","valor":1000}]'::jsonb, now()) returning id`)
  return { id, lojaId, motoId }
}

test('#536 lista: com a função ligada, traz as vendas com NF viva de produção da própria Conta, em duas lojas; deixa de fora a venda sem NF e a NF cancelada', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const lojaDois = await semearLoja(db, f.grupoId, `NF535 Loja 2 ${f.suffix}`)
  const comNf = { id: f.saleId, lojaId: f.lojaId, motoId: f.motoId }
  const comNfNaOutraLoja = await vendaNaLoja(f, lojaDois)
  const semNf = await vendaNaLoja(f, f.lojaId)
  const canceladaNaLoja = await vendaNaLoja(f, f.lojaId)
  await notaDeProducao(comNf.id, f.grupoId, 'Autorizada')
  await notaDeProducao(comNfNaOutraLoja.id, f.grupoId, 'Autorizada')
  await notaDeProducao(canceladaNaLoja.id, f.grupoId, 'Cancelada')
  const achadas = await lista.vendasComNfVivaDoUsuario(await lerUsuario(f.vendedorId), [comNf, comNfNaOutraLoja, semNf, canceladaNaLoja])
  assert.deepEqual([...achadas].sort(), [comNf.id, comNfNaOutraLoja.id].sort())
})

test('#536 lista: com a função ligada, NF viva de produção de outra Conta, ligada a uma venda da lista, não entra no conjunto', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
  await notaDeProducao(f.saleId, outra.grupoId, 'Autorizada')
  const achadas = await lista.vendasComNfVivaDoUsuario(await lerUsuario(f.vendedorId), [{ id: f.saleId, lojaId: f.lojaId, motoId: f.motoId }])
  assert.deepEqual(achadas, [])
})

test('#536 emitir: o vendedor com NF viva de outra Conta na venda recebe recusa genérica, sem o resumo da NF alheia, e nada segue para a Nota Gateway', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, payload, criado_em)
    values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${outra.grupoId}, ${randomUUID()}, 'Producao', 'Autorizada', '777001', '{}'::jsonb, now())`)
  logado(f.vendedorId)
  const { payloads } = network()
  await comDeployDeProducao(async () => {
    const r = await emitir(f.motoId)
    assert.equal(r.ok, false)
    assert.equal(erroDe(r), 'Não foi possível emitir a NF desta venda. Peça à administração.')
    assert.equal(JSON.stringify(r).includes('777001'), false, 'o número da NF alheia não volta na resposta')
    assert.equal(payloads.length, 0, 'nada segue para a Nota Gateway')
    assert.equal(await notasGravadas(f.saleId), 1, 'só a NF alheia existe: a ação não grava nova')
  })
})

test('#536 lista: com a função ligada, NF em emissão (Enviando, Processando) da própria Conta também torna a venda viva', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const emitindo = await vendaNaLoja(f, f.lojaId)
  const processando = await vendaNaLoja(f, f.lojaId)
  await notaDeProducao(emitindo.id, f.grupoId, 'Enviando')
  await notaDeProducao(processando.id, f.grupoId, 'Processando')
  const achadas = await lista.vendasComNfVivaDoUsuario(await lerUsuario(f.vendedorId), [emitindo, processando])
  assert.deepEqual([...achadas].sort(), [emitindo.id, processando.id].sort())
})

test('#536 emitir: NF Descartada de outra Conta na venda: nenhuma consulta nem envio com o id alheio, a linha alheia fica como estava, e a resposta não traz o número dela', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
  await prontoParaEmitir(outra.grupoId, `empresa-sintetica-${randomUUID()}`)
  const idAlheio = randomUUID()
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, payload, criado_em)
    values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${outra.grupoId}, ${idAlheio}, 'Producao', 'Descartada', '777002', '{}'::jsonb, now())`)
  logado(f.vendedorId)
  const { payloads, consultas } = network()
  await comDeployDeProducao(async () => {
    const r = await emitir(f.motoId)
    assert.equal(consultas.includes(idAlheio), false, 'nenhuma consulta na Nota Gateway com o id da NF alheia')
    assert.equal(payloads.some(p => p.id === idAlheio), false, 'nenhum envio com o id da NF alheia')
    const [linhaAlheia] = await execRows(sql`select status, numero from notas_fiscais_saida where id_externo = ${idAlheio}`)
    assert.deepEqual({ status: linhaAlheia.status, numero: linhaAlheia.numero }, { status: 'Descartada', numero: '777002' })
    assert.equal(JSON.stringify(r).includes('777002'), false, 'a resposta não traz o número da NF alheia')
  })
})

test('#536 emitir: NF viva de outra Conta que entra entre a leitura da própria Conta e o INSERT: o índice barra, a frase é a genérica, e nenhum envio sai para a Nota Gateway', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
  logado(f.vendedorId)
  const { payloads } = network(undefined, async () => {
    await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, payload, criado_em)
      values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${outra.grupoId}, ${randomUUID()}, 'Producao', 'Enviando', '777003', '{}'::jsonb, now())`)
  })
  await comDeployDeProducao(async () => {
    const r = await emitir(f.motoId)
    assert.equal(erroDe(r), 'Não foi possível emitir a NF desta venda. Peça à administração.')
    assert.equal(JSON.stringify(r).includes('777003'), false, 'o número da NF alheia não volta na resposta')
    assert.equal(payloads.length, 0, 'nada segue para a Nota Gateway')
  })
})

// A prévia e a lista de notas do vendedor só mostram as NF da própria Conta.
test('#536 prévia: NF de outra Conta em Enviando, Negada, Cancelada ou Descartada não aparece ao vendedor, nem na prévia nem na lista de notas', async () => {
  for (const status of ['Enviando', 'Negada', 'Cancelada', 'Descartada']) {
    const f = await cenario()
    await ligarChave(f.grupoId)
    const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
    await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, payload, criado_em)
      values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${outra.grupoId}, ${randomUUID()}, 'Producao', ${status}, '777100', '{}'::jsonb, now())`)
    await db.execute(sql`update vendas set nota_fiscal_saida = '777100' where id = ${f.saleId}`)
    logado(f.vendedorId)
    network()
    const previa = await actions.previsualizarNfePropriaAction(f.motoId)
    const lista = await actions.notasDaVendaAction(f.saleId)
    assert.ok(previa.ok, `[${status}] a prévia responde`)
    assert.ok(lista.ok, `[${status}] a lista responde`)
    assert.deepEqual(previa.notas, [], `[${status}] a prévia não traz nota de outra Conta`)
    assert.equal(previa.jaFaturada, null, `[${status}] a prévia não mostra o número da NF alheia`)
    assert.deepEqual(lista.notas, [], `[${status}] a lista não traz nota de outra Conta`)
    assert.equal(JSON.stringify([previa, lista]).includes('777100'), false, `[${status}] o número da NF alheia não volta`)
  }
})

// Quem opera a loja (aux_adm, sócio) vê só as notas da própria Conta; o admin geral vê todas, como antes.
test('#536 prévia e emitir: aux_adm e sócio não veem NF de outra Conta na venda; o admin geral vê o número, como antes', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  const socioId = await semearUsuario(db, f, { papel: 'admin_socio', rotulo: 'socio', comGrupo: true, comConta: true })
  const geralId = await semearUsuario(db, f, { papel: 'admin_geral', rotulo: 'geral', comConta: true })
  const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, payload, criado_em)
    values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${outra.grupoId}, ${randomUUID()}, 'Producao', 'Autorizada', '777400', '{}'::jsonb, now())`)
  await db.execute(sql`update vendas set nota_fiscal_saida = '777400' where id = ${f.saleId}`)
  const { payloads } = network()
  await comDeployDeProducao(async () => {
    for (const [rotulo, id] of [['aux_adm', f.operadorId], ['admin_socio', socioId]] as const) {
      logado(id)
      const previa = await actions.previsualizarNfePropriaAction(f.motoId)
      assert.ok(previa.ok, `[${rotulo}] a prévia responde: ${JSON.stringify(previa)}`)
      assert.deepEqual(previa.notas, [], `[${rotulo}] a prévia não traz nota de outra Conta`)
      assert.equal(previa.jaFaturada, null, `[${rotulo}] a prévia não mostra o número da NF alheia`)
      assert.equal(erroDe(await emitir(f.motoId)), 'Não foi possível emitir a NF desta venda. Peça à administração.', `[${rotulo}] a guarda usa a frase genérica`)
    }
    logado(geralId)
    const previaDoGeral = await actions.previsualizarNfePropriaAction(f.motoId)
    assert.equal(previaDoGeral.ok && previaDoGeral.jaFaturada, '777400', 'o admin geral vê o número da NF, como antes')
    assert.equal(erroDe(await emitir(f.motoId)), 'Esta venda já tem a NF 777400')
    assert.equal(payloads.length, 0, 'nada segue para a Nota Gateway')
  })
})

// A trava do "Cancelar venda" bloqueia por qualquer NF viva da venda, mas só o admin geral vê o número e o prazo dela.
test('#536 trava do cancelamento: aux_adm e sócio recebem o bloqueio sem o número nem o prazo de NF de outra Conta; o admin geral vê o número', async () => {
  const f = await cenario()
  const socioId = await semearUsuario(db, f, { papel: 'admin_socio', rotulo: 'socio', comGrupo: true, comConta: true })
  const geralId = await semearUsuario(db, f, { papel: 'admin_geral', rotulo: 'geral', comConta: true })
  const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, data_autorizacao, payload, criado_em)
    values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${outra.grupoId}, ${randomUUID()}, 'Producao', 'Autorizada', '777400', now(), '{}'::jsonb, now())`)
  await db.execute(sql`update vendas set nota_fiscal_saida = '777400' where id = ${f.saleId}`)
  const semNumero = 'Esta venda tem NF registrada. Cancelar venda com nota fiscal fica com os administradores; fale com o Cesar.'
  // A NF 777400 é de outra Conta: sem ela na lista de quem pergunta, o número da venda não casa com NF própria, e o aviso do Bling aparece. Número e prazo dela não saem (#536).
  for (const [rotulo, id] of [['aux_adm', f.operadorId], ['admin_socio', socioId]] as const) {
    logado(id)
    assert.deepEqual(await actions.travaDoCancelamentoDaVendaAction(f.saleId), { ok: true, trava: semNumero, devolucaoQueLibera: null, nfDoBling: true }, `[${rotulo}] bloqueia sem o número nem o prazo da NF alheia`)
  }
  logado(geralId)
  const doGeral = await actions.travaDoCancelamentoDaVendaAction(f.saleId)
  assert.ok(doGeral.ok && doGeral.trava?.includes('777400'), `o admin geral vê o número da NF: ${JSON.stringify(doGeral)}`)
})

// Estado que o servidor não monta: o admin_rede troca a Conta antes, em usuarioDaRede. O teste fixa só que o filtro não lê o grupo ativo.
test('#536 trava do cancelamento: o filtro lê a Conta do usuário, não o cookie de grupo de outra Conta', async () => {
  const f = await cenario()
  const socioId = await semearUsuario(db, f, { papel: 'admin_socio', rotulo: 'socio', comGrupo: true, comConta: true })
  const geralId = await semearUsuario(db, f, { papel: 'admin_geral', rotulo: 'geral', comConta: true })
  const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
  await db.execute(sql`insert into grupos_liberados (usuario_id, grupo_id, liberado_por) values (${socioId}, ${outra.grupoId}, ${geralId})`)
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, data_autorizacao, payload, criado_em)
    values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${outra.grupoId}, ${randomUUID()}, 'Producao', 'Autorizada', '777400', now(), '{}'::jsonb, now())`)
  await db.execute(sql`update vendas set nota_fiscal_saida = '777400' where id = ${f.saleId}`)
  logado(socioId)
  grupoDoCookie = outra.grupoId
  try {
    assert.deepEqual(
      await actions.travaDoCancelamentoDaVendaAction(f.saleId),
      // Mesmo motivo do teste acima: a NF alheia não entra na conta do admin_socio, então o aviso do Bling aparece.
      { ok: true, trava: 'Esta venda tem NF registrada. Cancelar venda com nota fiscal fica com os administradores; fale com o Cesar.', devolucaoQueLibera: null, nfDoBling: true },
      'a Conta de quem pergunta é a da casa: a NF de outra Conta não aparece, mesmo com o grupo dela ativo',
    )
  } finally {
    grupoDoCookie = undefined
  }
})

// Se o log do reenvio falha, o reenvio inteiro cai antes do envio: a NF recusada fica como estava.
test('reenvio com o log da ação falhando: a NF recusada segue Negada, nada sai para a Nota Gateway e a ação recusa', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  const recusada = await notaDaVenda(f.saleId)
  await recusarNota(recusada, 'Negada', '539 - Duplicidade')
  // Rede nova, sem o id já enviado: a consulta não confirma a nota e o reenvio tem de mandar de novo.
  const { payloads } = network()
  const desfazer = await falharInsertQuando(db, 'log_acoes', `new.detalhe->>'etapa' = 'reenvio' and new.detalhe->>'vendaId' = '${f.saleId}'`)
  // Correção de comprador é da administração: o vendedor só corrige a IE, e só na nota negada por 302/303.
  logado(f.operadorId)
  const erros = mock.method(console, 'error', () => {})
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { comprador: compradorDoCenario({ clienteNome: 'Comprador corrigido antes do envio' }) } as CorrecaoNf)
    .finally(async () => {
      erros.mock.restore()
      await desfazer()
    })
  assert.equal(erroDe(r), 'Não foi possível registrar o reenvio. Tente de novo.', 'a tela recebe a frase genérica, sem o SQL nem os params')
  // A falha é o INSERT do log: o motivo do trigger chega ao log do servidor, sem o SQL do Drizzle.
  const registrado = erros.mock.calls.map(c => c.arguments.join(' ')).join('\n')
  assert.ok(registrado.includes(MENSAGEM_DA_FALHA), 'o motivo do INSERT do log vai para o log do servidor')
  assert.ok(!registrado.includes('Failed query'), 'o log do servidor não traz o SQL')
  // A correção roda numa transação própria, antes do envio: o reenvio cair não a desfaz.
  const [venda] = await execRows(sql`select cliente_nome from vendas where id = ${f.saleId}`)
  assert.equal(venda.cliente_nome, 'Comprador corrigido antes do envio', 'a correção gravada antes do envio segue')
  const [aindaNegada] = await execRows(sql`select status, motivo_status from notas_fiscais_saida where id = ${recusada}`)
  assert.equal(aindaNegada.status, 'Negada')
  assert.equal(aindaNegada.motivo_status, '539 - Duplicidade')
  assert.equal(payloads.length, 0, 'nada foi enviado à Nota Gateway')
  assert.equal(await notasGravadas(f.saleId), 1, 'não cria linha nova')
})

// O id de envio é único no banco inteiro: a tentativa 1 do vendedor colide com a NF de outra Conta na mesma venda.
test('#536 emitir: NF de outra Conta com o id de envio da tentativa 1 na venda: a frase é a genérica e nada sai para a Nota Gateway', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
  const [venda] = await execRows(sql`select numero from vendas where id = ${f.saleId}`)
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, payload, criado_em)
    values (${f.saleId}, ${venda.numero}, ${outra.grupoId}, ${idExternoNfe(Number(venda.numero), 1, 'Producao')}, 'Producao', 'Negada', '{}'::jsonb, now())`)
  logado(f.vendedorId)
  const { payloads } = network()
  await comDeployDeProducao(async () => {
    assert.equal(erroDe(await emitir(f.motoId)), 'Não foi possível emitir a NF desta venda. Peça à administração.')
    assert.equal(payloads.length, 0, 'nada segue para a Nota Gateway')
  })
})

// Caminho feliz com o mesmo RENAVE do teste de falha: prova que a validação deixa a ação chegar à gravação.
test('RENAVE válido na emissão de ciclomotor: a NF vai à Nota Gateway e a moto ganha o RENAVE', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update modelos set categoria = 'ciclomotor' where id = (select modelo_id from motos where id = ${f.motoId})`)
  logado(f.vendedorId)
  const { payloads } = network()
  const r = await actions.transmitirNfePropriaAction(f.motoId, RENAVE_DE_TESTE, undefined, null, null, null)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads.length, 1, 'a NF vai à Nota Gateway')
  assert.equal(await notasGravadas(f.saleId), 1, 'a NF fica gravada')
  const renaves = await execRows(sql`select moto_id from motos_renave where moto_id = ${f.motoId}`)
  assert.equal(renaves.length, 1, 'a moto ganha o RENAVE')
})

// A NF e o RENAVE gravam na mesma transação: falha do RENAVE depois do INSERT não deixa NF pendente nem envia.
test('RENAVE que falha depois do INSERT: a linha da NF desfaz junto (atômico), nada fica pendente e nada sai para a Nota Gateway', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update modelos set categoria = 'ciclomotor' where id = (select modelo_id from motos where id = ${f.motoId})`)
  logado(f.vendedorId)
  const { payloads } = network()
  const desfazer = await falharInsertQuando(db, 'motos_renave', `new.moto_id = '${f.motoId}'`)
  try {
    const r = await actions.transmitirNfePropriaAction(f.motoId, RENAVE_DE_TESTE, undefined, null, null, null)
    assert.equal(r.ok, false, `a ação recusa: ${JSON.stringify(r)}`)
  } finally {
    await desfazer()
  }
  assert.equal(await notasGravadas(f.saleId), 0, 'nenhuma NF fica pendente')
  assert.equal(payloads.length, 0, 'nada segue para a Nota Gateway')
  const renaves = await execRows(sql`select moto_id from motos_renave where moto_id = ${f.motoId}`)
  assert.equal(renaves.length, 0, 'a moto não ganha RENAVE')
})

// O número da venda só aparece na guarda quando é de NF da própria Conta: a NF própria, mesmo fora da viva, mostra o número.
test('#536 emitir: vendedor com NF própria, fora da viva, cujo número é o da venda recebe "Esta venda já tem a NF X"; nada é enviado', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, payload, criado_em)
    values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${f.grupoId}, ${randomUUID()}, 'Producao', 'Cancelada', '777500', '{}'::jsonb, now())`)
  await db.execute(sql`update vendas set nota_fiscal_saida = '777500' where id = ${f.saleId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  await comDeployDeProducao(async () => {
    assert.equal(erroDe(await emitir(f.motoId)), 'Esta venda já tem a NF 777500')
    assert.equal(payloads.length, 0, 'nada segue para a Nota Gateway')
  })
})

// Número legado: a venda traz um número que nenhuma NF da Conta tem. Não dá para provar que é da Conta, então a frase é a genérica.
test('#536 emitir: vendedor com número legado na venda, sem NF nenhuma da Conta, recebe a frase genérica; nada é enviado', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  await db.execute(sql`update vendas set nota_fiscal_saida = '777550' where id = ${f.saleId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  await comDeployDeProducao(async () => {
    const r = await emitir(f.motoId)
    assert.equal(erroDe(r), 'Não foi possível emitir a NF desta venda. Peça à administração.')
    assert.equal(JSON.stringify(r).includes('777550'), false, 'o número legado não volta')
    assert.equal(payloads.length, 0, 'nada segue para a Nota Gateway')
  })
})

// A guarda da venda não pode mostrar o número de NF de outra Conta.
test('#536 emitir: venda com número de NF autorizada de outra Conta responde a frase genérica, sem o número, e nada é enviado', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, payload, criado_em)
    values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${outra.grupoId}, ${randomUUID()}, 'Producao', 'Autorizada', '777200', '{}'::jsonb, now())`)
  await db.execute(sql`update vendas set nota_fiscal_saida = '777200' where id = ${f.saleId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  await comDeployDeProducao(async () => {
    const r = await emitir(f.motoId)
    assert.equal(erroDe(r), 'Não foi possível emitir a NF desta venda. Peça à administração.')
    assert.equal(JSON.stringify(r).includes('777200'), false, 'o número da NF alheia não volta')
    assert.equal(payloads.length, 0, 'nada segue para a Nota Gateway')
  })
})

// A NF e o RENAVE gravam juntos, depois do INSERT. A recusa do índice não grava o RENAVE.
test('#536 emitir: ciclomotor com RENAVE válido e NF viva alheia que barra o INSERT: a frase é a genérica, a moto não ganha RENAVE, e nada segue para a Nota Gateway', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update modelos set categoria = 'ciclomotor' where id = (select modelo_id from motos where id = ${f.motoId})`)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  const outra = await semearContaBase(db, { prefixo: 'NF535', nome: randomUUID(), cnpj: cnpjSintetico() })
  // A NF alheia não está na coluna da venda: a recusa vem do índice, não da guarda.
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, payload, criado_em)
    values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${outra.grupoId}, ${randomUUID()}, 'Producao', 'Enviando', '777300', '{}'::jsonb, now())`)
  logado(f.vendedorId)
  const { payloads } = network()
  await comDeployDeProducao(async () => {
    const r = await actions.transmitirNfePropriaAction(f.motoId, RENAVE_DE_TESTE, undefined, null, null, null)
    assert.equal(erroDe(r), 'Não foi possível emitir a NF desta venda. Peça à administração.')
    assert.equal(payloads.length, 0, 'nada segue para a Nota Gateway')
    const renaves = await execRows(sql`select moto_id from motos_renave where moto_id = ${f.motoId}`)
    assert.equal(renaves.length, 0, 'a moto não ganha RENAVE')
  })
})

test('#536 vendedor sem a permissão de NF: transmitir e prévia recusam com a mesma frase, a disponibilidade responde indisponível, e nada é gravado', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update usuarios set emite_nf_saida = false where id = ${f.vendedorId}`)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal(erroDe(await emitir(f.motoId)), 'Sem permissão para emitir NF de saída')
  assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), 'Sem permissão para emitir NF de saída')
  assert.deepEqual(await actions.nfePropriaDisponivelAction(f.motoId), { disponivel: false, ambiente: null, aviso: null, tributacaoEditavel: false })
  assert.equal(payloads.length, 0, 'nada segue para a Nota Gateway')
  assert.equal(await notasGravadas(f.saleId), 0, 'nenhuma NF gravada')
})

const FICHA_DE_TESTE = { xProd: 'DESCRICAO FISCAL TESTE', ncm: '87116000', cest: '', unidade: 'UN', origem: '0' }
test('consultar NF com a configuração do grupo apagada: a frase da NF traz o CNPJ, com a razão social quando ela existe, e o status da nota não muda', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  const notaId = await notaDaVenda(f.saleId)
  const statusDaNota = async () => (await execRows(sql`select status from notas_fiscais_saida where id = ${notaId}`))[0].status
  const statusAntes = await statusDaNota()
  await db.execute(sql`delete from notagateway_config where grupo_id = ${f.grupoId}`)
  assert.equal(erroDe(await actions.consultarNfePropriaAction(notaId)), `Esta NF é do CNPJ ${await cnpjDoCenario(f)}, que está sem empresa na Nota Gateway. Peça à administração.`)
  // Razão gravada no CNPJ da nota: a frase só a traz se a leitura pelo id da nota a achar.
  const [nota] = await execRows(sql`select cnpj_grupo_id from notas_fiscais_saida where id = ${notaId}`)
  await db.execute(sql`update cnpjs_grupo set razao_social = 'Razão da Nota Sintética' where id = ${nota.cnpj_grupo_id}`)
  assert.equal(erroDe(await actions.consultarNfePropriaAction(notaId)), `Esta NF é do CNPJ ${await cnpjDoCenario(f)} (Razão da Nota Sintética), que está sem empresa na Nota Gateway. Peça à administração.`)
  assert.equal(await statusDaNota(), statusAntes)
})

test('moto com NCM vazio na ficha: a prévia recusa com a frase da ficha, e nada sai da Nota Gateway', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update motos_fiscal set ncm = '' where moto_id = ${f.motoId}`)
  logado(f.operadorId)
  const { payloads } = network()
  assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), 'Moto sem ficha fiscal (NCM) — confira a nota de entrada antes de emitir')
  assert.equal(payloads.length, 0)
})

test('correção do comprador junto com a IE na nota denegada 302: aux_adm recebe a frase de só a IE, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Denegada', '302 - Uso Denegado')
  logado(f.operadorId)
  const enviadasAntes = payloads.length
  const correcao = { comprador: compradorDoCenario({ clienteNome: 'Outra Pessoa' }), ieComprador: { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '123456789' } } as CorrecaoNf
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, correcao)), 'Nesta nota só a Inscrição Estadual do cliente se corrige aqui')
  assert.equal(payloads.length, enviadasAntes)
})

test('IE de cliente pessoa física na nota denegada 302: aux_adm recebe a frase de pessoa física, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Denegada', '302 - Uso Denegado')
  logado(f.operadorId)
  const enviadasAntes = payloads.length
  const correcao = { ieComprador: { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '123456789' } } as CorrecaoNf
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, correcao)), 'O cliente é pessoa física: Inscrição Estadual não se aplica. Corrija o documento em Editar venda.')
  assert.equal(payloads.length, enviadasAntes)
})

test('salvar ficha: moto de outra Conta recebe "Moto não encontrada" e nada é gravado na ficha dela', async () => {
  const f = await cenario()
  const g = await cenario()
  logado(f.operadorId)
  assert.equal(erroDe(await actions.salvarFichaMotoAction(g.motoId, FICHA_DE_TESTE)), 'Moto não encontrada')
  const [ficha] = await execRows(sql`select x_prod from motos_fiscal where moto_id = ${g.motoId}`)
  assert.equal(ficha.x_prod, 'DESCRICAO LITERAL TESTE')
})

test('empresa na Nota Gateway sem UF: a prévia recebe a frase da empresa, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.operadorId)
  const rede = network()
  rede.semUf = true
  assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), 'A empresa na Nota Gateway está sem UF no endereço')
  assert.equal(rede.payloads.length, 0)
})

test('reenvio com a nota recusada mudada antes da gravação: gravarEnvio recusa com a frase de atualizar a tela, e não grava linha', async () => {
  const f = await cenario()
  const { gravarEnvio } = await import('@/lib/notagateway/tentativa')
  const escolha = { notaId: naoExiste, idExterno: idExternoNfe(1, 1, 'Homologacao'), tentativa: 1 }
  const v = { vendaId: f.saleId, vendaNumero: 1, grupoId: f.grupoId, cnpjGrupoId: await cnpjIdDoGrupo(db, f.grupoId), ambiente: 'Homologacao' as const, payload: {}, emitidaPor: f.operadorId }
  const erro = await gravarEnvio(db, escolha, v).then(() => null, (e: Error) => e)
  assert.ok(erro instanceof RecusaUsuario, 'a frase vai à tela porque é RecusaUsuario')
  assert.equal(erro?.message, 'A nota recusada mudou enquanto o reenvio era preparado. Atualize a tela e tente de novo.')
  assert.equal(await notasGravadas(f.saleId), 0)
})

const FRASE_DE_ID_FORJADO = 'Moto não encontrada'

test('consultar NF com a rede caída: a tela recebe a frase genérica, e a causa vai ao log', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const rede = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  rede.caida = true
  const erros = capturarErros()
  assert.equal(erroDe(await actions.consultarNfePropriaAction(await notaDaVenda(f.saleId))), GENERICA)
  assert.ok(foiAoLog(erros, 'fetch failed'), 'a causa da rede vai ao log')
})

test('transmitir com a rede caindo no envio: a tela recebe a frase genérica, a causa vai ao log, e a NF fica em Enviando', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const rede = network()
  rede.enviosCaidos = true
  const erros = capturarErros()
  assert.equal(erroDe(await emitir(f.motoId)), GENERICA)
  assert.ok(foiAoLog(erros, 'fetch failed'), 'a causa da rede vai ao log')
  const [nota] = await execRows(sql`select status from notas_fiscais_saida where venda_id = ${f.saleId}`)
  assert.equal(nota.status, 'Enviando')
})

test('prévia com a rede caída ao ler a empresa na Nota Gateway: a tela recebe a frase genérica, e a causa vai ao log', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.operadorId)
  const rede = network()
  rede.caida = true
  const erros = capturarErros()
  assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), GENERICA)
  assert.ok(foiAoLog(erros, 'fetch failed'), 'a causa da rede vai ao log')
})

test('descartar tentativa com a rede caída na reconsulta: a frase genérica, a causa no log, e nada é descartado', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const rede = network()
  rede.enviosCaidos = true
  await emitir(f.motoId)
  const notaId = await notaDaVenda(f.saleId)
  await db.execute(sql`update notas_fiscais_saida set criado_em = now() - interval '1 hour' where id = ${notaId}`)
  rede.enviosCaidos = false
  rede.caida = true
  logado(f.operadorId)
  const erros = capturarErros()
  assert.equal(erroDe(await actions.descartarTentativaAction(notaId)), GENERICA)
  assert.ok(foiAoLog(erros, 'fetch failed'), 'a causa da rede vai ao log')
  const [nota] = await execRows(sql`select status from notas_fiscais_saida where id = ${notaId}`)
  assert.equal(nota.status, 'Enviando')
})

test('salvar ficha com falha do banco: a tela recebe a frase genérica, a causa do banco vai ao log, e o SQL não vai à tela', async () => {
  const f = await cenario()
  logado(f.operadorId)
  const desfazer = await falharInsertQuando(db, 'motos_fiscal', `new.moto_id = '${f.motoId}'`)
  try {
    const erros = capturarErros()
    const resposta = await actions.salvarFichaMotoAction(f.motoId, FICHA_DE_TESTE)
    assert.deepEqual(resposta, { ok: false, error: GENERICA })
    assert.ok(foiAoLog(erros, MENSAGEM_DA_FALHA), 'a causa do banco vai ao log')
  } finally {
    await desfazer()
  }
})

test('sem número de controle livre em 50 tentativas: a tela recebe a frase genérica, e a causa vai ao log', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const rede = network()
  rede.achaTudo = true
  const erros = capturarErros()
  const r = await emitir(f.motoId)
  assert.equal(r.ok, false)
  assert.equal(erroDe(r), GENERICA)
  assert.ok(foiAoLog(erros, 'Não achei um número de controle livre para esta nota'), 'a causa vai ao log')
  assert.equal(await notasGravadas(f.saleId), 0)
})

test('moto com id que não é UUID recebe a mesma frase da moto de outra Conta, nas ações de prévia, corrigir, transmitir, ficha e CEST', async () => {
  const f = await cenario()
  const g = await cenario()
  await ligarChave(f.grupoId)
  logado(f.operadorId)
  const rede = network()
  for (const id of ['nao-e-um-uuid', naoExiste, g.motoId]) {
    assert.equal(erroDe(await actions.previsualizarNfePropriaAction(id)), SEM_VENDA, `prévia: ${id}`)
    assert.equal(erroDe(await actions.transmitirNfePropriaAction(id, null, undefined, null, null, null)), SEM_VENDA, `transmitir: ${id}`)
    assert.equal(erroDe(await actions.corrigirEReenviarNfAction(id, {} as CorrecaoNf)), SEM_VENDA, `corrigir: ${id}`)
    assert.equal(erroDe(await actions.salvarFichaMotoAction(id, FICHA_DE_TESTE)), FRASE_DE_ID_FORJADO, `ficha: ${id}`)
    assert.equal(erroDe(await actions.salvarCestMotoAction(id, '2600100')), FRASE_DE_ID_FORJADO, `CEST: ${id}`)
  }
  assert.equal(rede.chamadas, 0, 'nada chega à Nota Gateway')
})

test('descartar com id de nota que não é UUID: a tela recebe "Nota não encontrada", igual à do id inexistente, sem chegar à Nota Gateway', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.operadorId)
  const rede = network()
  const forjado = await actions.descartarTentativaAction('nao-e-um-uuid')
  assert.equal(erroDe(forjado), 'Nota não encontrada')
  assert.deepEqual(forjado, await actions.descartarTentativaAction(naoExiste))
  assert.equal(rede.chamadas, 0)
})

test('nota de outra Conta com a rede caída, e id de nota que não é UUID: a Conta B recebe "Nota não encontrada", nunca a genérica', async () => {
  const f = await cenario()
  const g = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const rede = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  const notaDeA = await notaDaVenda(f.saleId)
  rede.caida = true
  logado(g.vendedorId)
  assert.equal(erroDe(await actions.consultarNfePropriaAction(notaDeA)), 'Nota não encontrada')
  assert.equal(erroDe(await actions.consultarNfePropriaAction('nao-e-um-uuid')), 'Nota não encontrada')
})

test('disponibilidade com a sessão que o banco não reconhece: o aviso fixo vai à tela, e a causa do banco vai ao log', async () => {
  const f = await cenario()
  logado('')
  const erros = capturarErros()
  const r = await actions.nfePropriaDisponivelAction(f.motoId)
  assert.equal(r.aviso, 'Não deu para conferir a emissão pelo MOVA agora. Feche e abra de novo.')
  // A causa vem no idioma do Postgres do teste; o que importa é o log ter a etiqueta e o motivo do banco (uuid).
  assert.ok(erros.some(args => args[0] === '[nf-disponivel]' && String(args[1]).includes('uuid')), 'a causa do banco vai ao log')
})

test('correção pela administração que deixa pendência de cadastro: a tela recebe a frase da pendência, e o NCM da correção não fica gravado', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  await db.execute(sql`update vendas set cliente_nome = '' where id = ${f.saleId}`)
  logado(f.operadorId)
  const enviadasAntes = payloads.length
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '12345678', cest: '' } })), 'Nome do cliente — edite a venda')
  const [ficha] = await execRows(sql`select ncm from motos_fiscal where moto_id = ${f.motoId}`)
  assert.equal(ficha.ncm, '87116000')
  assert.equal(payloads.length, enviadasAntes)
})

test('pagamentos que não fecham com o valor da venda: a prévia lista a soma como pendência, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update vendas set pagamentos = '[{"tipo":"dinheiro","valor":900}]'::jsonb where id = ${f.saleId}`)
  logado(f.operadorId)
  const rede = network()
  const previa = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(previa.ok, JSON.stringify(previa))
  assert.deepEqual(previa.pendencias, ['Os pagamentos somam R$ 900.00 e a venda é R$ 1000.00 — edite a venda'])
  assert.equal(rede.payloads.length, 0)
})

test('ambiente de produção fora do deploy na prévia: quem administra a NF (aux_adm) vê onde trocar o ambiente, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  logado(f.operadorId)
  const rede = network()
  assert.match(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), /Fora da produção, a Nota Gateway só roda em homologação: troque o ambiente do grupo em Admin → Notas fiscais/)
  assert.equal(rede.chamadas, 0)
})

test('ambiente de produção fora do deploy na prévia: o vendedor recebe a frase neutra, sem o caminho da tela de Admin, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  logado(f.vendedorId)
  const rede = network()
  const erro = erroDe(await actions.previsualizarNfePropriaAction(f.motoId))
  assert.match(erro, /Fora da produção, a Nota Gateway só roda em homologação\. Peça à administração\./)
  assert.doesNotMatch(erro, /Admin/)
  assert.equal(rede.chamadas, 0)
})

// Sem configuração válida, a prévia mostra a frase das faltas (sem empresa): faltasParaEmitir barra antes de
// configNotaGatewayDoCnpj, e os dois usam o mesmo critério (empresa preenchida).
test('grupo sem configuração de emissão, ou com a linha sem empresa: a prévia recebe a frase de "sem empresa", e nada sai', async () => {
  for (const apagar of [true, false]) {
    const f = await cenario()
    await ligarChave(f.grupoId)
    if (apagar) await db.execute(sql`delete from notagateway_config where grupo_id = ${f.grupoId}`)
    else await db.execute(sql`update notagateway_config set empresa_id = null where grupo_id = ${f.grupoId}`)
    logado(f.vendedorId)
    const rede = network()
    assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), `A NF desta moto sai pelo CNPJ ${await cnpjDoCenario(f)}, que ainda não está pronto para emitir: sem empresa na Nota Gateway. Peça à administração.`, `apagar=${apagar}`)
    assert.equal(rede.chamadas, 0, `apagar=${apagar}`)
  }
})

test('correção pela administração com a regra fiscal do CNPJ faltando: a tela recebe a frase da falta, e nada é gravado', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  await db.execute(sql`delete from regras_fiscais_saida where grupo_id = ${f.grupoId}`)
  logado(f.operadorId)
  const enviadasAntes = payloads.length
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '12345678', cest: '' } })), await fraseSemRegra(f, 'Peça à administração'))
  const [ficha] = await execRows(sql`select ncm from motos_fiscal where moto_id = ${f.motoId}`)
  assert.equal(ficha.ncm, '87116000')
  assert.equal(await notasGravadas(f.saleId), 1)
  assert.equal(payloads.length, enviadasAntes)
})

test('correção pela administração de venda interestadual a não contribuinte sem alíquota interna: a tela recebe a frase do DIFAL, e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  const { payloads } = network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  await db.execute(sql`update vendas set cliente_estado = 'SP' where id = ${f.saleId}`)
  await db.execute(sql`update regras_fiscais_saida set aliquota_icms_interestadual = '4.00' where grupo_id = ${f.grupoId}`)
  logado(f.operadorId)
  const enviadasAntes = payloads.length
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, {} as CorrecaoNf)), SEM_ALIQUOTA_INTERNA)
  assert.equal(payloads.length, enviadasAntes)
})

test('correção de NCM com menos de 8 dígitos pela administração: a tela recebe a frase do NCM, e o NCM fica como estava', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  logado(f.operadorId)
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '1234', cest: '' } })), 'NCM precisa ter 8 dígitos')
  const [ficha] = await execRows(sql`select ncm from motos_fiscal where moto_id = ${f.motoId}`)
  assert.equal(ficha.ncm, '87116000')
})

test('correção de CEST com 8 dígitos pela administração: a tela recebe a frase do CEST, e o CEST fica como estava', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  logado(f.operadorId)
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '87116000', cest: '12345678' } })), 'CEST precisa ter 7 dígitos (ou ficar vazio)')
  const [ficha] = await execRows(sql`select cest from motos_fiscal where moto_id = ${f.motoId}`)
  assert.equal(ficha.cest, null)
})

// A action barra antes com `!e.ficha` (mesma linha de motos_fiscal); a recusa só dispara se a linha some depois da leitura.
test('correção com a ficha da moto sumida depois da leitura: a função recusa com "Moto sem ficha fiscal", como RecusaUsuario', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.vendedorId)
  network()
  assert.equal((await emitir(f.motoId)).ok, true)
  await recusarNota(await notaDaVenda(f.saleId), 'Negada', '539 - Duplicidade')
  await db.execute(sql`delete from motos_fiscal where moto_id = ${f.motoId}`)
  const usuario = await lerUsuario(f.operadorId) as Parameters<typeof correcaoNf.gravarCorrecaoDaNf>[1]
  const erro = await correcaoNf.gravarCorrecaoDaNf(db, usuario, f.motoId, 'Homologacao', { moto: { ncm: '87116000', cest: '' } }, true).then(() => null, (e: unknown) => e)
  assert.ok(erro instanceof RecusaUsuario)
  assert.equal(erro.message, 'Moto sem ficha fiscal')
})

/** Moto que entrou pelo 2º CNPJ do grupo (B); a loja da venda é a do 1º (A). A config é uma só por grupo (PK), a do 1º. */
async function motoDoSegundoCnpj(f: Cenario) {
  const cnpjB = await semearSegundoCnpj(db, f.grupoId)
  await db.execute(sql`update motos set cnpj_entrada_id = ${cnpjB} where id = ${f.motoId}`)
  return cnpjB
}

test('S12: moto de B sem config e loja de A com config: a recusa diz o CNPJ de B, nada sai e a Nota Gateway não é chamada', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const cnpjB = await motoDoSegundoCnpj(f)
  const cnpj = await cnpjDoId(db, cnpjB)
  logado(f.operadorId)
  const rede = network()
  const erro = erroDe(await emitir(f.motoId))
  assert.equal(erro, `A NF desta moto sai pelo CNPJ ${formatarCpfCnpj(cnpj)}, que ainda não está pronto para emitir: sem certificado A1 válido, sem empresa na Nota Gateway e sem regra fiscal. Peça à administração.`)
  assert.equal(await notasGravadas(f.saleId), 0, 'nenhuma linha em notas_fiscais_saida')
  assert.equal(rede.chamadas, 0, 'a Nota Gateway não é chamada')
})

test('S12: a disponibilidade da moto de B sai com a opção e sem ambiente, porque não há config de B', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await motoDoSegundoCnpj(f)
  logado(f.operadorId)
  const d = await actions.nfePropriaDisponivelAction(f.motoId)
  assert.equal(d.disponivel, true)
  assert.equal(d.ambiente, null)
})

test('S14: vendedor, na mesma situação da moto de B sem config: recebe "Peça à administração" e nada sai', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const cnpjB = await motoDoSegundoCnpj(f)
  logado(f.vendedorId)
  const rede = network()
  assert.equal(erroDe(await emitir(f.motoId)), `A NF desta moto sai pelo CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjB))}, que ainda não está pronto para emitir: sem certificado A1 válido, sem empresa na Nota Gateway e sem regra fiscal. Peça à administração.`)
  assert.equal(await notasGravadas(f.saleId), 0)
  assert.equal(rede.chamadas, 0)
})

test('S15: a prévia e a transmissão da moto de B sem config recebem a mesma frase', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await motoDoSegundoCnpj(f)
  logado(f.operadorId)
  const previa = erroDe(await actions.previsualizarNfePropriaAction(f.motoId))
  const transmissao = erroDe(await emitir(f.motoId))
  assert.notEqual(previa, '')
  assert.equal(transmissao, previa)
})

test('S06 e S16: moto de B vendida na loja de A, com só a config, a regra e o A1 de B prontos: sai pela empresa de B e a NF grava o CNPJ de B', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const cnpjB = await motoDoSegundoCnpj(f)
  await db.execute(sql`update notagateway_config set cnpj_grupo_id = ${cnpjB} where grupo_id = ${f.grupoId}`)
  await db.execute(sql`update regras_fiscais_saida set cnpj_grupo_id = ${cnpjB} where grupo_id = ${f.grupoId}`)
  await db.execute(sql`update certificados_digitais set cnpj_grupo_id = ${cnpjB} where grupo_id = ${f.grupoId}`)
  await db.execute(sql`update cnpjs_grupo set razao_social = 'Razão Sintética de B' where id = ${cnpjB}`)
  logado(f.operadorId)
  const rede = network()
  const previa = await actions.previsualizarNfePropriaAction(f.motoId)
  if (!previa.ok) assert.fail(previa.error)
  assert.equal(previa.avisoEmissor, `A NF desta moto sai pelo CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjB))} (Razão Sintética de B)`)
  const r = await emitir(f.motoId)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(rede.empresas, [f.empresa])
  const [nf] = await execRows(sql`select cnpj_grupo_id from notas_fiscais_saida where venda_id = ${f.saleId}`)
  assert.equal(nf.cnpj_grupo_id, cnpjB, 'a NF grava o CNPJ que emitiu')
})

/** O 2º CNPJ do grupo pronto por conta própria: empresa na Nota Gateway, A1 e regra com natureza própria (a do 1º é 'Venda'). */
async function prontoOSegundoCnpj(f: Cenario) {
  const { cifrar } = await import('@/lib/cripto')
  const cnpjB = await semearSegundoCnpj(db, f.grupoId)
  const empresaB = `empresa-sintetica-b-${f.suffix}`
  await db.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, token, empresa_id, ambiente)
    values (${f.grupoId}, ${cnpjB}, ${cifrar('credencial-sintetica')}, ${empresaB}, 'Homologacao')`)
  await db.execute(sql`insert into certificados_digitais (grupo_id, cnpj_grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
    values (${f.grupoId}, ${cnpjB}, 'x', 'x', '0', 'T', 'MG', now() + interval '30 days')`)
  await db.execute(sql`insert into regras_fiscais_saida (grupo_id, cnpj_grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
    cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, class_trib_ibscbs)
    values (${f.grupoId}, ${cnpjB}, 'Venda de B', '5102', '00', '6102', '00', '49', '49', '000001')`)
  return { cnpjB, empresaB }
}

test('pronto nos dois CNPJs: a NF da moto de B sai pela empresa e pela regra de B, e grava o CNPJ de B', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const b = await prontoOSegundoCnpj(f)
  await db.execute(sql`update motos set cnpj_entrada_id = ${b.cnpjB} where id = ${f.motoId}`)
  logado(f.operadorId)
  const rede = network<{ id: string; naturezaOperacao: string }>()
  const r = await emitir(f.motoId)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(rede.empresas, [b.empresaB])
  assert.equal(rede.payloads.at(-1)?.naturezaOperacao, 'Venda de B')
  const [nf] = await execRows(sql`select cnpj_grupo_id from notas_fiscais_saida where venda_id = ${f.saleId}`)
  assert.equal(nf.cnpj_grupo_id, b.cnpjB)
})

test('pronto nos dois CNPJs: a NF da moto de A segue pela empresa e pela regra de A, com o 2º CNPJ também pronto', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const cnpjA = await cnpjIdDoGrupo(db, f.grupoId) // antes do 2º CNPJ: o helper só serve a grupo de 1 CNPJ
  await prontoOSegundoCnpj(f)
  logado(f.operadorId)
  const rede = network<{ id: string; naturezaOperacao: string }>()
  const r = await emitir(f.motoId)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(rede.empresas, [f.empresa])
  assert.equal(rede.payloads.at(-1)?.naturezaOperacao, 'Venda')
  const [nf] = await execRows(sql`select cnpj_grupo_id from notas_fiscais_saida where venda_id = ${f.saleId}`)
  assert.equal(nf.cnpj_grupo_id, cnpjA)
})

test('moto do CNPJ da loja: a prévia abre sem aviso de outro CNPJ (avisoEmissor nulo)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  logado(f.operadorId)
  network()
  const previa = await actions.previsualizarNfePropriaAction(f.motoId)
  if (!previa.ok) assert.fail(previa.error)
  assert.equal(previa.avisoEmissor, null)
})

test('prévia: o servidor manda podeGravarNumeracao verdadeiro só ao Admin Geral; o sócio configura o fiscal mas não grava a numeração, e o aux_adm e o vendedor também não', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const socioId = await semearUsuario(db, f, { papel: 'admin_socio', rotulo: 'socio', comGrupo: true, comConta: true })
  const geralId = await semearUsuario(db, f, { papel: 'admin_geral', rotulo: 'geral', comConta: true })
  network()
  const porPapel: Record<string, { podeConfigurarFiscal: boolean; podeGravarNumeracao: boolean }> = {}
  for (const [papel, id] of [['admin_geral', geralId], ['admin_socio', socioId], ['aux_adm', f.operadorId], ['vendedor', f.vendedorId]] as const) {
    logado(id)
    const previa = await actions.previsualizarNfePropriaAction(f.motoId)
    if (!previa.ok) assert.fail(`${papel}: ${previa.error}`)
    porPapel[papel] = { podeConfigurarFiscal: previa.podeConfigurarFiscal, podeGravarNumeracao: previa.podeGravarNumeracao }
  }
  assert.deepEqual(porPapel, {
    admin_geral: { podeConfigurarFiscal: true, podeGravarNumeracao: true },
    admin_socio: { podeConfigurarFiscal: true, podeGravarNumeracao: false },
    aux_adm: { podeConfigurarFiscal: false, podeGravarNumeracao: false },
    vendedor: { podeConfigurarFiscal: false, podeGravarNumeracao: false },
  })
})

test('vendedor sem config do CNPJ: o aviso do botão é a mesma frase da prévia, com o CNPJ da loja e com o 2º CNPJ', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`delete from notagateway_config where grupo_id = ${f.grupoId}`)
  logado(f.vendedorId)
  network()
  const previaDaLoja = erroDe(await actions.previsualizarNfePropriaAction(f.motoId))
  const botaoDaLoja = await actions.nfePropriaDisponivelAction(f.motoId)
  assert.equal(botaoDaLoja.disponivel, false)
  assert.equal(botaoDaLoja.aviso, previaDaLoja)
  assert.equal(botaoDaLoja.aviso, `A NF desta moto sai pelo CNPJ ${await cnpjDoCenario(f)}, que ainda não está pronto para emitir: sem empresa na Nota Gateway. Peça à administração.`)

  const cnpjB = await motoDoSegundoCnpj(f)
  const previaDoSegundo = erroDe(await actions.previsualizarNfePropriaAction(f.motoId))
  const botaoDoSegundo = await actions.nfePropriaDisponivelAction(f.motoId)
  // Moto de outro CNPJ da Conta (#552): a opção aparece mesmo sem config, e o vendedor ouve a mesma frase da prévia.
  assert.equal(botaoDoSegundo.disponivel, true)
  assert.equal(botaoDoSegundo.aviso, previaDoSegundo)
  assert.equal(botaoDoSegundo.aviso, `A NF desta moto sai pelo CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjB))}, que ainda não está pronto para emitir: sem certificado A1 válido, sem empresa na Nota Gateway e sem regra fiscal. Peça à administração.`)
})

test('CNPJ B com config e sem regra própria (a regra é a de A): a prévia e a transmissão recusam com a falta da regra, e a regra de A fica igual', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  const cnpjA = await cnpjIdDoGrupo(db, f.grupoId)
  const cnpjB = await motoDoSegundoCnpj(f)
  await db.execute(sql`update notagateway_config set cnpj_grupo_id = ${cnpjB} where grupo_id = ${f.grupoId}`)
  await db.execute(sql`update certificados_digitais set cnpj_grupo_id = ${cnpjB} where grupo_id = ${f.grupoId}`)
  logado(f.operadorId)
  const rede = network()
  const frase = `A NF desta moto sai pelo CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjB))}, que ainda não está pronto para emitir: sem regra fiscal. Peça à administração.`
  assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), frase)
  assert.equal(erroDe(await emitir(f.motoId)), frase)
  assert.equal(await notasGravadas(f.saleId), 0)
  assert.equal(rede.chamadas, 0, 'nada chega à Nota Gateway')
  const [regraDeA] = await execRows(sql`select cnpj_grupo_id, natureza_operacao from regras_fiscais_saida where grupo_id = ${f.grupoId}`)
  assert.deepEqual({ cnpj: regraDeA.cnpj_grupo_id, natureza: regraDeA.natureza_operacao }, { cnpj: cnpjA, natureza: 'Venda' })
})

test('a frase de recusa leva a razão social do CNPJ entre parênteses, e sem razão leva só o número', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`delete from regras_fiscais_saida where grupo_id = ${f.grupoId}`)
  const cnpjId = await cnpjIdDoGrupo(db, f.grupoId)
  const cnpj = await cnpjDoCenario(f)
  logado(f.vendedorId)
  network()
  await db.execute(sql`update cnpjs_grupo set razao_social = 'Exemplo Motos Ltda' where id = ${cnpjId}`)
  assert.equal(erroDe(await emitir(f.motoId)), `A NF desta moto sai pelo CNPJ ${cnpj} (Exemplo Motos Ltda), que ainda não está pronto para emitir: sem regra fiscal. Peça à administração.`)
  await db.execute(sql`update cnpjs_grupo set razao_social = null where id = ${cnpjId}`)
  assert.equal(erroDe(await emitir(f.motoId)), `A NF desta moto sai pelo CNPJ ${cnpj}, que ainda não está pronto para emitir: sem regra fiscal. Peça à administração.`)
})

test('a frase de recusa não traz a razão social de CNPJ de outra Conta', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`delete from regras_fiscais_saida where grupo_id = ${f.grupoId}`)
  const alheia = await semearContaBase(db, { prefixo: 'NF535', nome: `${f.suffix}-alheia`, cnpj: cnpjDeTeste() })
  const cnpjAlheio = await cnpjIdDoGrupo(db, alheia.grupoId)
  await db.execute(sql`update cnpjs_grupo set razao_social = 'Razao Alheia Sintetica' where id = ${cnpjAlheio}`)
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update motos set grupo_entrada_id = ${alheia.grupoId}, cnpj_entrada_id = ${cnpjAlheio} where id = ${f.motoId}`)
  logado(f.vendedorId)
  const erro = erroDe(await emitir(f.motoId))
  assert.notEqual(erro, '')
  assert.equal(erro, `A NF desta moto sai pelo CNPJ ${await cnpjDoCenario(f)}, que ainda não está pronto para emitir: sem regra fiscal. Peça à administração.`)
  assert.doesNotMatch(erro, /Razao Alheia/)
})

test('NF viva de A com o 2º CNPJ emitindo, sem config de A: a segunda emissão recusa e não consulta a NF na empresa de B (#628)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  logado(f.operadorId)
  const rede = network()
  await comDeployDeProducao(async () => {
    const primeira = await emitir(f.motoId)
    assert.equal(primeira.ok, true, JSON.stringify(primeira))
    const cnpjB = await motoDoSegundoCnpj(f)
    await db.execute(sql`update notagateway_config set cnpj_grupo_id = ${cnpjB} where grupo_id = ${f.grupoId}`)
    await db.execute(sql`update regras_fiscais_saida set cnpj_grupo_id = ${cnpjB} where grupo_id = ${f.grupoId}`)
    await db.execute(sql`update certificados_digitais set cnpj_grupo_id = ${cnpjB} where grupo_id = ${f.grupoId}`)
    await db.execute(sql`update vendas set nota_fiscal_saida = null where id = ${f.saleId}`)
    const consultasAntes = rede.consultas.length
    const segunda = erroDe(await emitir(f.motoId))
    assert.equal(rede.consultas.length, consultasAntes, 'a NF de A não é consultada na empresa de B')
    assert.ok(segunda.includes('NF anterior por outro CNPJ da Conta, sem emissão configurada para consultá-la'), segunda)
  })
  assert.equal(await notasGravadas(f.saleId), 1)
})

// A config é uma por grupo (PK de notagateway_config): o positivo entre CNPJs se monta entre dois grupos da mesma Conta.
test('NF Descartada de outro grupo da mesma Conta: a consulta do id vai à empresa desse grupo, e a NF volta sem nova emissão (#628)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  const outro = await outroGrupo(f.contaId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${outro.grupoId}`)
  const idDaNf = randomUUID()
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, payload, criado_em)
    values (${f.saleId}, (select numero from vendas where id = ${f.saleId}), ${outro.grupoId}, ${idDaNf}, 'Producao', 'Descartada', '777003', '{}'::jsonb, now())`)
  logado(f.vendedorId)
  const rede = network()
  rede.achaTudo = true
  const caminhosDaNf: string[] = []
  rede.responder = (metodo, caminho) => {
    if (metodo === 'GET' && caminho.includes(idDaNf)) caminhosDaNf.push(caminho)
    return undefined
  }
  const r = await comDeployDeProducao(() => emitir(f.motoId))
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(caminhosDaNf, [`/v2/empresas/${outro.empresa}/nf-e/${idDaNf}`])
  assert.equal(rede.payloads.length, 0, 'nenhum envio à Nota Gateway')
  assert.equal(await notasGravadas(f.saleId), 1)
})

test('NF viva de outro grupo da mesma Conta: o acompanhamento vai à empresa desse grupo, e a venda não ganha outra NF (#628)', async () => {
  const f = await cenario()
  await ligarChave(f.grupoId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  const outro = await outroGrupo(f.contaId)
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${outro.grupoId}`)
  await notaDeProducao(f.saleId, outro.grupoId, 'Processando')
  const [{ idExterno }] = await execRows(sql`select id_externo as "idExterno" from notas_fiscais_saida where venda_id = ${f.saleId}`)
  logado(f.vendedorId)
  const rede = network()
  rede.achaTudo = true
  const caminhosDaNf: string[] = []
  rede.responder = (metodo, caminho) => {
    if (metodo === 'GET' && caminho.includes(idExterno)) caminhosDaNf.push(caminho)
    return undefined
  }
  const r = await comDeployDeProducao(() => emitir(f.motoId))
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(caminhosDaNf, [`/v2/empresas/${outro.empresa}/nf-e/${idExterno}`])
  assert.equal(rede.payloads.length, 0, 'nenhum envio à Nota Gateway')
  assert.equal(await notasGravadas(f.saleId), 1)
})

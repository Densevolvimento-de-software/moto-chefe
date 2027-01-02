// Teste de banco da edição da tributação só na nota (#842, ADR-0031): chave `nf_tributacao_editavel`, servidor, ficha e regra intactas.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearContaBase, semearGrupo, semearUsuario } from '@/test/semear-conta'
import { lerLinhaDoUsuario } from '@/test/sessao'
import { RENAVE_COMPLETO_FATURAMENTO_DIRETO } from '@/test/renave-completo'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { comDeployDeProducao } from '@/test/deploy-de-producao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { erroDe, foiAoLog, network } from '@/test/nota-gateway-rede'
import { formatarCpfCnpj } from '@/lib/documento'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { CHAVE_NF_TRIBUTACAO_EDITAVEL } from '@/lib/liberacao-gradual-lista'
import { SEM_VENDA } from '@/lib/renave-da-moto'
import { FRASE_CLASSIFICACAO_IBSCBS_FORMATO } from './ibscbs'
import { idExternoNfe } from '@/lib/notagateway/venda'
import type { DadosTransporte } from './transporte'
import type { EntradaDifal } from './difal'
import type { montarNfeVendaMoto } from './payload'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'a'.repeat(64)
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

type Db = typeof import('@/lib/db')
type Payload = ReturnType<typeof montarNfeVendaMoto>
let db: Db['db']
let execRows: Db['execRows']
let actions: typeof import('@/app/(dashboard)/vendas/nfe-propria-actions')
let devolucao: typeof import('@/app/(dashboard)/vendas/devolucao-actions')
let soltarTrava: () => Promise<void>
let user: object
// `temPapel` é o da folha, que o cenário de comissão (#1037) calcula.
const authMock = mock.module('@/lib/auth', { namedExports: {
  getUsuarioLogado: async () => user,
  temPapel: (u: { papel: string; papeisExtras?: string[] | null }, p: string) => u.papel === p || (u.papeisExtras ?? []).includes(p),
} })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })
// Sem cookie de grupo: o sócio com a Conta lê o grupo ativo do cookie, e o teste roda fora de requisição.
const cookiesMock = mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })

const CHAVE = CHAVE_NF_TRIBUTACAO_EDITAVEL
/** Grupos com a chave ligada: `ligarLiberacao` troca a lista inteira, então ela acumula aqui. Só `escolhidos`, nunca `todos`. */
const gruposComChave = new Set<string>()
const ligarChave = async (grupoId: string) => {
  gruposComChave.add(grupoId)
  await ligarLiberacao(db, CHAVE, 'escolhidos', [...gruposComChave])
}
const CHAVES_DO_ARQUIVO = [CHAVE, 'nf_ano_revisao']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('@/app/(dashboard)/vendas/nfe-propria-actions')
  // Importada aqui: depois do primeiro `mock.restoreAll` os módulos falsos já não valem para um import novo.
  devolucao = await import('@/app/(dashboard)/vendas/devolucao-actions')
  soltarTrava = await travarChaveDeTeste()
})
beforeEach(async () => {
  gruposComChave.clear()
  await desligarLiberacao(db, ...CHAVES_DO_ARQUIVO)
})
afterEach(() => mock.restoreAll())
after(async () => {
  await desligarLiberacao(db, ...CHAVES_DO_ARQUIVO)
  await soltarTrava()
  authMock.restore()
  cacheMock.restore()
  cookiesMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows
}
const insertId = async (query: ReturnType<typeof sql>) => (await rows<{ id: string }>(query))[0].id

const CINCO = { naturezaOperacao: 'Venda de moto elétrica', cfop: '5101', ncm: '87116010', cest: '2100100', origem: '2' }
const transporte: DadosTransporte = {
  modalidade: 'TransporteProprioPorContaDoDestinatario',
  enderecoEntrega: { tipoPessoaDestinatario: 'F', cpfCnpjDestinatario: '35281765043',
    logradouro: 'Rua Entrega', numero: '20', bairro: 'Centro', cidade: '4106902', uf: 'PR' },
}
const DIFAL = { aliquotaInterna: '18', fcp: '2' }

/** O que a regra do CNPJ tem de PIS, COFINS, IPI e IBPT; sem dizer, a regra leva CST 49 e nada mais (a nota de hoje). */
type RegraTributos = {
  cstPis?: string; aliquotaPis?: string; cstCofins?: string; aliquotaCofins?: string; cstIpi?: string; ibptFederal?: string; ibptEstadual?: string
}
type Opcoes = {
  chave?: boolean; uf?: string; categoria?: string; semFicha?: boolean; origemFixa?: string; natureza?: string; contribuinte?: boolean; regra?: RegraTributos
  /** O CST do IBS/CBS da regra; sem dizer, a regra guarda só a classificação (000001) e o CST fica nulo. */
  cstIbsCbs?: string
  /** O CNPJ que emite não tem regra fiscal (#848): o resto (A1, empresa) fica pronto. */
  semRegra?: boolean
}

/** Grupo que emite: credencial, empresa, A1 válido e a regra fiscal (CFOP 5102 e 6102, CST 00); a chave só quando pedida. */
async function prontoParaEmitir(grupoId: string, empresa: string, o: Opcoes) {
  const { cifrar } = await import('@/lib/cripto')
  await db.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente)
    values (${grupoId}, ${cifrar('credencial-sintetica')}, ${empresa}, 'Homologacao')`)
  await db.execute(sql`insert into certificados_digitais (grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
    values (${grupoId}, 'x', 'x', '0', 'T', 'MG', now() + interval '30 days')`)
  const t = o.regra ?? {}
  if (!o.semRegra) await db.execute(sql`insert into regras_fiscais_saida (grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
    cfop_interestadual, cst_icms_interestadual, aliquota_icms_interestadual, cst_pis, aliquota_pis, cst_cofins, aliquota_cofins,
    cst_ipi, ibpt_federal, ibpt_estadual, cst_ibscbs, class_trib_ibscbs, origem_fixa)
    values (${grupoId}, ${o.natureza ?? 'Venda'}, '5102', '00', '6102', '00', '4.00', ${t.cstPis ?? '49'}, ${t.aliquotaPis ?? null},
    ${t.cstCofins ?? '49'}, ${t.aliquotaCofins ?? null}, ${t.cstIpi ?? null}, ${t.ibptFederal ?? null}, ${t.ibptEstadual ?? null},
    ${o.cstIbsCbs ?? null}, '000001', ${o.origemFixa ?? null})`)
  if (o.chave) await ligarChave(grupoId)
}

/** Uma Conta com uma moto vendida, pronta para a NF, e a ficha (NCM 87116000, sem CEST, origem 0). */
async function fixture(o: Opcoes = {}) {
  const suffix = randomUUID()
  const empresa = `empresa-sintetica-${suffix}`
  const base = await semearContaBase(db, { prefixo: 'TE842', nome: suffix, cnpj: cnpjDeTeste() })
  const id = await semearUsuario(db, base, { papel: 'aux_adm', comConta: true })
  await prontoParaEmitir(base.grupoId, empresa, o)
  const modelId = await insertId(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('Teste', ${suffix}, ${o.categoria ?? 'autopropelido'}, '1000W', 'Brushless', '45') returning id`)
  const motoId = await insertId(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status)
    values (${suffix}, ${modelId}, ${base.lojaId}, 'PRETA', '1', 'vendida') returning id`)
  if (!o.semFicha) await db.execute(sql`insert into motos_fiscal (moto_id, emitente_cnpj, ncm, x_prod, origem)
    values (${motoId}, '00000000000000', '87116000', 'DESCRICAO LITERAL TESTE', '0')`)
  const orderId = await insertId(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${base.lojaId}, ${id}) returning id`)
  const saleId = await insertId(sql`insert into vendas
    (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf,
      cliente_logradouro, cliente_numero, cliente_bairro, cliente_cidade, cliente_estado, cliente_cep,
      cliente_indicador_ie, cliente_inscricao_estadual, valor, forma_pagamento, pagamentos, nf_liberada_em)
    values (${orderId}, ${motoId}, ${base.lojaId}, ${id}, ${id}, 'Comprador sintético', '35281765043',
      'Rua Comprador', '10', 'Centro', 'Varginha', ${o.uf ?? 'MG'}, '37000000',
      ${o.contribuinte ? 'contribuinte' : null}, ${o.contribuinte ? '110042490114' : null}, 1000, 'dinheiro',
      '[{"tipo":"dinheiro","valor":1000}]'::jsonb, now()) returning id`)
  const sessao = { id, papel: 'aux_adm', lojaId: base.lojaId, contaId: base.contaId, gruposAcesso: [] }
  return { ...base, suffix, empresa, motoId, saleId, user: sessao }
}
type Cenario = Awaited<ReturnType<typeof fixture>>

/** Outro usuário da loja, com o papel pedido (o vendedor com a permissão de NF). */
async function entrar(f: Cenario, papel: string) {
  const id = await semearUsuario(db, f, { papel, comConta: true })
  if (papel !== 'vendedor') return { id, papel, lojaId: f.lojaId, contaId: f.contaId, gruposAcesso: [] }
  await db.execute(sql`update usuarios set emite_nf_saida = true where id = ${id}`)
  return { ...(await lerLinhaDoUsuario(execRows, id)), gruposLiberados: [] }
}

/** Outro grupo da mesma Conta (o que comprou a moto, #552), pronto para emitir. */
async function outroGrupo(contaId: string, o: Opcoes) {
  const empresa = `empresa-sintetica-${randomUUID()}`
  const { grupoId, lojaId } = await semearGrupo(db, contaId, { prefixo: 'TE842', nome: randomUUID(), cnpj: cnpjDeTeste() })
  await prontoParaEmitir(grupoId, empresa, o)
  return { grupoId, lojaId, empresa }
}

const transmitir = (f: Cenario, tributacao?: unknown, difal: EntradaDifal | null = null) =>
  actions.transmitirNfePropriaAction(f.motoId, null, undefined, null, difal, null, tributacao)
const notas = (f: Cenario) =>
  rows<{ id: string; id_externo: string; grupo_id: string; status: string; payload: Payload }>(
    sql`select id, id_externo, grupo_id, status, payload from notas_fiscais_saida where venda_id = ${f.saleId}`)
/** O que a ficha e a regra guardam: a edição da nota nunca os muda. */
const fichaERegra = async (f: Cenario) => ({
  regra: await rows(sql`select * from regras_fiscais_saida where grupo_id = ${f.grupoId}`),
  ficha: await rows(sql`select * from motos_fiscal where moto_id = ${f.motoId}`),
})
/** Os 5 campos que a edição mexe, como a nota os carrega. */
const daNota = (p: Payload) => ({
  naturezaOperacao: p.naturezaOperacao, cfop: p.itens[0].cfop, ncm: p.itens[0].ncm, cest: p.itens[0].cest, origem: p.itens[0].impostos.icms.origem,
})
/** PIS, COFINS, IPI e IBPT como a nota os carrega (campo ausente fica `undefined`). */
const tributosDaNota = (p: Payload) => {
  const i = p.itens[0].impostos
  return { pis: i.pis, cofins: i.cofins, ipi: i.ipi, ibpt: i.percentualAproximadoTributos?.detalhado }
}
/** O payload sem o que muda de uma fixture para outra (o id de envio e o sufixo da moto). */
const semIdentidade = (p: Payload, f: Cenario) => JSON.parse(JSON.stringify(p).replaceAll(f.suffix, 'SUFIXO').replaceAll(p.id, 'ID'))
/** Tentativa recusada gravada, a que "Tentar de novo" e "Salvar e reenviar" reaproveitam. */
async function recusar(f: Cenario, motivo = '539: Duplicidade de NF-e') {
  const [{ numero }] = await rows<{ numero: number }>(sql`select numero from vendas where id = ${f.saleId}`)
  const idExterno = idExternoNfe(numero, 1, 'Homologacao')
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, motivo_status, payload)
    values (${f.saleId}, ${numero}, ${f.grupoId}, ${idExterno}, 'Homologacao', 'Negada', ${motivo}, '{}'::jsonb)`)
  return idExterno
}

test('chave desligada e chave ligada sem edição emitem a mesma nota, com a regra e a ficha (cenários 6 e 7)', async () => {
  const { payloads } = network<Payload>()
  const desligada = await fixture()
  const ligada = await fixture({ chave: true })
  for (const f of [desligada, ligada]) {
    user = f.user
    assert.equal((await transmitir(f)).ok, true)
  }
  assert.deepEqual(daNota(payloads[1]), { naturezaOperacao: 'Venda', cfop: '5102', ncm: '87116000', cest: undefined, origem: 0 })
  assert.deepEqual(semIdentidade(payloads[1], ligada), semIdentidade(payloads[0], desligada))
  assert.deepEqual((await notas(ligada))[0].payload, payloads[1])
})

test('chave desligada com edição no pedido: recusa com a frase única, sem nota, sem chamar a Nota Gateway (cenário 8)', async () => {
  const f = await fixture()
  user = f.user
  const net = network<Payload>()
  assert.equal(erroDe(await transmitir(f, { ncm: CINCO.ncm })), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.equal(erroDe(await transmitir(f, 'não é objeto')), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.deepEqual([net.payloads.length, net.chamadas, (await notas(f)).length], [0, 0, 0])
})

test('chave desligada: "Salvar e reenviar" com edição recusa antes de gravar a correção do cadastro (cenário 21)', async () => {
  const f = await fixture()
  user = f.user
  const net = network<Payload>()
  await recusar(f)
  const antes = await fichaERegra(f)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '87119000', cest: '' } }, null, undefined, null, null, null, { ncm: CINCO.ncm })
  assert.equal(erroDe(r), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.deepEqual(await fichaERegra(f), antes)
  assert.equal(net.chamadas, 0)
})

test('chave desligada: "Editar CEST" grava na ficha, como hoje (cenário 9)', async () => {
  const f = await fixture()
  user = f.user
  assert.deepEqual(await actions.salvarCestMotoAction(f.motoId, CINCO.cest), { ok: true })
  assert.deepEqual((await rows(sql`select cest from motos_fiscal where moto_id = ${f.motoId}`)), [{ cest: CINCO.cest }])
})

for (const papel of ['aux_adm', 'admin_socio', 'admin_geral']) {
  test(`chave ligada: ${papel} edita os 5 campos e a nota leva os 5; regra e ficha ficam como estavam (cenário 10)`, async () => {
    const f = await fixture({ chave: true })
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    const { payloads } = network<Payload>()
    const antes = await fichaERegra(f)
    const r = await transmitir(f, CINCO)
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual(daNota(payloads[0]), { ...CINCO, origem: 2 })
    // Só os 5 mudam: o CST do ICMS e do PIS seguem a regra.
    assert.deepEqual([payloads[0].itens[0].impostos.icms.situacaoTributaria, payloads[0].itens[0].impostos.pis.situacaoTributaria], ['00', '49'])
    assert.deepEqual((await notas(f))[0].payload, payloads[0])
    assert.deepEqual(await fichaERegra(f), antes)
  })
}

test('chave ligada: o servidor recusa natureza vazia ou de mais de 60 caracteres, NCM, CEST e CFOP inválidos antes de gravar o RENAVE, a nota ou chamar a NG (cenário 11)', async () => {
  const f = await fixture({ chave: true, categoria: 'ciclomotor' })
  user = f.user
  const net = network<Payload>()
  const bloqueios: [object, string][] = [
    [{ naturezaOperacao: '   ' }, 'Informe a natureza da operação'],
    [{ naturezaOperacao: 'x'.repeat(61) }, 'A natureza da operação aceita no máximo 60 caracteres.'],
    [{ ncm: '8711601' }, 'NCM precisa ter 8 dígitos'],
    [{ cest: '260010' }, 'CEST precisa ter 7 dígitos (ou ficar vazio)'],
    [{ cfop: '1102' }, 'O CFOP de venda começa com 5 ou 6'],
    [{ cfop: '510' }, 'CFOP precisa ter 4 números'],
  ]
  for (const [edicao, frase] of bloqueios) {
    const r = await actions.transmitirNfePropriaAction(f.motoId, RENAVE_COMPLETO_FATURAMENTO_DIRETO, transporte, null, null, null, edicao)
    assert.equal(erroDe(r), frase, JSON.stringify(edicao))
  }
  assert.deepEqual([net.payloads.length, net.chamadas, (await notas(f)).length], [0, 0, 0])
  assert.deepEqual(await rows(sql`select moto_id from motos_renave where moto_id = ${f.motoId}`), [])
})

test('CFOP 5 com comprador de outro estado só avisa na tela: a nota sai com o CFOP editado e o DIFAL segue na nota (cenário 12)', async () => {
  const f = await fixture({ chave: true, uf: 'SP' })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, { cfop: '5102' }, DIFAL)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads[0].itens[0].cfop, '5102')
  assert.equal(payloads[0].itens[0].impostos.icms.aliquotaUFDestinoDifal, 18)
})

test('campo fora da lista no pedido forjado não chega à nota: sai o NCM editado, o resto é da regra (cenário 13)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  const outroGrupoId = randomUUID()
  const r = await transmitir(f, { ncm: CINCO.ncm, aliquotaCbs: '9', grupoId: outroGrupoId })
  assert.equal(r.ok, true, JSON.stringify(r))
  const { ibsCbs } = payloads[0].itens[0].impostos
  assert.deepEqual([payloads[0].itens[0].ncm, ibsCbs], [CINCO.ncm, { classificacaoTributaria: '000001' }])
  assert.deepEqual((await notas(f)).map(n => n.grupo_id), [f.grupoId])
})

test('a prévia traz o padrão da nota, de onde vem a origem e quem edita; chave desligada não traz nada (cenário 14)', async () => {
  network<Payload>()
  const desligada = await fixture()
  user = desligada.user
  const semChave = await actions.previsualizarNfePropriaAction(desligada.motoId)
  assert.ok(semChave.ok)
  assert.equal(semChave.tributacao, null)

  const f = await fixture({ chave: true, origemFixa: '4' })
  const padrao = {
    naturezaOperacao: 'Venda', cfop: '5102', ncm: '87116000', cest: '', origem: '4', cstIcms: '00', aliquotaIcms: '',
    cstPis: '49', aliquotaPis: '', cstCofins: '49', aliquotaCofins: '', cstIpi: '', aliquotaIpi: '0', ibptFederal: '', ibptEstadual: '',
    cstIbsCbs: '', classTribIbsCbs: '000001',
  }
  // Venda dentro do estado: o padrão do destino interno é o próprio padrão; o interestadual vem junto (#847).
  const padraoPorDestino = { interno: padrao, interestadual: { ...padrao, cfop: '6102', aliquotaIcms: '4.00' } }
  // A Nota Gateway não disse o regime da empresa: a prévia também não (cenário 20 do #843).
  user = f.user
  const admin = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(admin.ok)
  assert.deepEqual(admin.tributacao, { padrao, padraoPorDestino, origemDaRegra: true, editavel: true, regime: null, semRegra: false })
  user = await entrar(f, 'vendedor')
  const vendedor = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(vendedor.ok)
  assert.deepEqual(vendedor.tributacao, { padrao, padraoPorDestino, origemDaRegra: true, editavel: false, regime: null, semRegra: false })

  const daFicha = await fixture({ chave: true })
  user = daFicha.user
  const previa = await actions.previsualizarNfePropriaAction(daFicha.motoId)
  assert.ok(previa.ok)
  const daFichaPadrao = { ...padrao, origem: '0' }
  assert.deepEqual(previa.tributacao, {
    padrao: daFichaPadrao, padraoPorDestino: { interno: daFichaPadrao, interestadual: { ...padraoPorDestino.interestadual, origem: '0' } },
    origemDaRegra: false, editavel: true, regime: null, semRegra: false,
  })
})

test('vendedor com edição forjada é recusado sem nota; igual ao padrão não conta e sem edição emite como hoje (cenário 15)', async () => {
  const f = await fixture({ chave: true })
  user = await entrar(f, 'vendedor')
  const net = network<Payload>()
  const r = await transmitir(f, { ncm: CINCO.ncm })
  assert.equal(erroDe(r), 'A tributação da nota é alterada pela administração.')
  assert.deepEqual([net.payloads.length, (await notas(f)).length], [0, 0])
  assert.equal((await transmitir(f, { cfop: '5102', ncm: '87116000' })).ok, true)
  assert.deepEqual(daNota(net.payloads[0]), { naturezaOperacao: 'Venda', cfop: '5102', ncm: '87116000', cest: undefined, origem: 0 })
})

test('vendedor com edição forjada inválida recebe a frase da administração, não a do campo; o admin segue com a frase do campo (cenário 15)', async () => {
  const f = await fixture({ chave: true })
  user = await entrar(f, 'vendedor')
  const net = network<Payload>()
  for (const forjada of [{ ncm: '8711601' }, { cfop: '1102' }, { naturezaOperacao: '   ' }, 'texto solto']) {
    assert.equal(erroDe(await transmitir(f, forjada)), 'A tributação da nota é alterada pela administração.', JSON.stringify(forjada))
  }
  assert.deepEqual([net.payloads.length, net.chamadas, (await notas(f)).length], [0, 0, 0])

  user = f.user
  assert.equal(erroDe(await transmitir(f, { ncm: '8711601' })), 'NCM precisa ter 8 dígitos')
})

test('#552: moto comprada pelo grupo com a chave e vendida por loja de grupo sem ela: edição aceita, com a regra do emissor (cenário 16)', async () => {
  const f = await fixture()
  const entrada = await outroGrupo(f.contaId, { chave: true, natureza: 'Venda pelo emissor' })
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update motos set grupo_entrada_id = ${entrada.grupoId}, cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${entrada.grupoId}) where id = ${f.motoId}`)
  user = f.user
  const { payloads, empresas } = network<Payload>()
  const r = await transmitir(f, { ncm: CINCO.ncm })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(empresas, [entrada.empresa])
  assert.deepEqual([payloads[0].naturezaOperacao, payloads[0].itens[0].ncm], ['Venda pelo emissor', CINCO.ncm])
})

test('#552, o inverso: moto comprada sem a chave e vendida pela loja de grupo com ela: a edição é recusada (cenário 16)', async () => {
  const f = await fixture()
  const outra = await outroGrupo(f.contaId, { chave: true })
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update vendas set loja_id = ${outra.lojaId} where id = ${f.saleId}`)
  await db.execute(sql`update pedidos_venda set loja_id = ${outra.lojaId} where moto_id = ${f.motoId}`)
  await db.execute(sql`update motos set loja_id = ${outra.lojaId} where id = ${f.motoId}`)
  user = { ...f.user, lojaId: outra.lojaId }
  const net = network<Payload>()
  assert.equal(erroDe(await transmitir(f, { ncm: CINCO.ncm })), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.deepEqual([net.payloads.length, (await notas(f)).length], [0, 0])
})

test('Conta B com edição na moto da Conta A recebe a resposta de moto inexistente e nada muda na A (cenário 17)', async () => {
  const a = await fixture({ chave: true })
  const b = await fixture({ chave: true })
  user = b.user
  const net = network<Payload>()
  const inexistente = { ...a, motoId: randomUUID() }
  const edicao = { ncm: CINCO.ncm }
  assert.equal(erroDe(await transmitir(a, edicao)), SEM_VENDA)
  assert.deepEqual(await transmitir(a, edicao), await transmitir(inexistente, edicao))
  assert.deepEqual(await actions.previsualizarNfePropriaAction(a.motoId), await actions.previsualizarNfePropriaAction(inexistente.motoId))
  assert.deepEqual([net.payloads.length, (await notas(a)).length], [0, 0])
})

test('chave ligada: "Editar CEST" recusa e a ficha fica como estava (cenário 18)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const antes = await fichaERegra(f)
  const r = await actions.salvarCestMotoAction(f.motoId, CINCO.cest)
  assert.deepEqual(r, { ok: false, error: 'Com a tributação editável, o CEST muda só nesta nota: use Editar tributação.' })
  assert.deepEqual(await fichaERegra(f), antes)
})

test('chave ligada: moto sem ficha ainda grava a ficha, como hoje (cenário 19)', async () => {
  const f = await fixture({ chave: true, semFicha: true })
  user = f.user
  const ficha = { xProd: 'descricao da nota de entrada', ncm: '87116000', cest: '', unidade: 'UN', origem: '0' }
  assert.deepEqual(await actions.salvarFichaMotoAction(f.motoId, ficha), { ok: true })
  assert.deepEqual(await rows(sql`select ncm, x_prod from motos_fiscal where moto_id = ${f.motoId}`), [{ ncm: '87116000', x_prod: 'DESCRICAO DA NOTA DE ENTRADA' }])
})

test('"Tentar de novo" na recusa leva a edição no mesmo id e na mesma linha (cenário 21)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  const idExterno = await recusar(f)
  const r = await transmitir(f, CINCO)
  assert.equal(r.ok, true, JSON.stringify(r))
  const gravadas = await notas(f)
  assert.deepEqual(gravadas.map(n => n.id_externo), [idExterno])
  assert.deepEqual([payloads[0].id, daNota(gravadas[0].payload)], [idExterno, { ...CINCO, origem: 2 }])
})

test('"Salvar e reenviar" leva a edição no mesmo id e na mesma linha; o vendedor reenvia sem edição, e a forjada é recusada (cenário 21)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  const idExterno = await recusar(f)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, null, null, null, CINCO)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual([payloads[0].id, daNota(payloads[0])], [idExterno, { ...CINCO, origem: 2 }])
  assert.deepEqual((await notas(f)).map(n => n.id_externo), [idExterno])

  const v = await fixture({ chave: true })
  user = await entrar(v, 'vendedor')
  await recusar(v)
  const forjada = await actions.corrigirEReenviarNfAction(v.motoId, {}, null, undefined, null, null, null, { ncm: CINCO.ncm })
  assert.equal(erroDe(forjada), 'A tributação da nota é alterada pela administração.')
  assert.deepEqual((await notas(v)).map(n => n.status), ['Negada'])
  assert.equal((await actions.corrigirEReenviarNfAction(v.motoId, {})).ok, true)
  assert.deepEqual(daNota(payloads[1]), { naturezaOperacao: 'Venda', cfop: '5102', ncm: '87116000', cest: undefined, origem: 0 })
})

// ICMS editado (#843, PR2): o código e a alíquota da nota, e o DIFAL conferido pela alíquota da NOTA.
const icmsDaNota = (p: Payload) => p.itens[0].impostos.icms
const DIFAL_INTERNA_6 = { aliquotaInterna: '6', fcp: '0' }
/** A correção do comprador para outro estado, como a tela da recusa a manda. */
const COMPRADOR_EM_SP = {
  clienteNome: 'Comprador sintético', clienteCpf: '35281765043', clienteCep: '01000000', clienteLogradouro: 'Rua Comprador', clienteNumero: '10',
  clienteComplemento: null, clienteBairro: 'Centro', clienteCidade: 'São Paulo', clienteEstado: 'SP', clienteIndicadorIe: null, clienteInscricaoEstadual: null,
}
const NEGOU_AO_VENDEDOR = 'A tributação da nota é alterada pela administração.'

for (const papel of ['aux_adm', 'admin_socio', 'admin_geral']) {
  test(`#843 chave ligada: ${papel} edita código e alíquota do ICMS na venda interna; a nota leva os dois e a regra fica como estava (cenário 10)`, async () => {
    const f = await fixture({ chave: true })
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    const { payloads } = network<Payload>()
    const antes = await fichaERegra(f)
    const r = await transmitir(f, { cstIcms: '00', aliquotaIcms: '18' })
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual(icmsDaNota(payloads[0]), { situacaoTributaria: '00', origem: 0, aliquota: 18, baseCalculo: 1000 })
    assert.deepEqual(await fichaERegra(f), antes)
  })
}

test('#843 interestadual com DIFAL: a alíquota editada é a interestadual da nota e a do DIFAL (cenário 11)', async () => {
  const f = await fixture({ chave: true, uf: 'SP' })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, { aliquotaIcms: '7' }, DIFAL)
  assert.equal(r.ok, true, JSON.stringify(r))
  const icms = icmsDaNota(payloads[0])
  assert.deepEqual([icms.aliquota, icms.aliquotaInterestadualDifal, icms.valorUFDestinoDifal], [7, 7, 110])
})

test('#843 o DIFAL é conferido pela alíquota da nota: interna 6 com alíquota editada 7 recusa, sem nota e sem envio (cenário 12)', async () => {
  const f = await fixture({ chave: true, uf: 'SP' })
  user = f.user
  const net = network<Payload>()
  const r = await transmitir(f, { aliquotaIcms: '7' }, DIFAL_INTERNA_6)
  assert.equal(erroDe(r), 'A alíquota interna (6%) é menor que a interestadual da nota (7%): confira o valor.')
  assert.deepEqual([net.payloads.length, (await notas(f)).length], [0, 0])
})

test('#843 código que não pede alíquota, sem DIFAL, sai sem alíquota e sem base: CST 40 na interna e CST 60 na interestadual a contribuinte (cenários 13 e 13b)', async () => {
  const { payloads } = network<Payload>()
  const obtidos: unknown[] = []
  for (const [cst, opcoes] of [['40', {}], ['60', { uf: 'SP', contribuinte: true }]] as const) {
    const f = await fixture({ chave: true, ...opcoes })
    user = f.user
    const r = await transmitir(f, { cstIcms: cst })
    obtidos.push(r.ok ? icmsDaNota(payloads[payloads.length - 1]) : erroDe(r))
  }
  assert.deepEqual(obtidos, [{ situacaoTributaria: '40', origem: 0 }, { situacaoTributaria: '60', origem: 0 }])
})

test('#843 o servidor recusa o ICMS que não fecha, antes de gravar a nota ou chamar a Nota Gateway (cenário 14)', async () => {
  const interna = await fixture({ chave: true })
  const interestadual = await fixture({ chave: true, uf: 'SP' })
  const net = network<Payload>()
  const bloqueios: [Cenario, unknown, EntradaDifal | null, string][] = [
    [interna, { cstIcms: '00' }, null, 'Informe a alíquota do ICMS: o CST 00 pede.'],
    [interna, { aliquotaIcms: '101' }, null, 'Alíquota do ICMS precisa ser um número de 0 a 100'],
    [interna, { cstIcms: '20' }, null, 'Código do ICMS inválido: escolha um da lista'],
    [interestadual, { aliquotaIcms: '' }, DIFAL, 'Informe a alíquota do ICMS: o CST 00 pede.'],
    [interestadual, { cstIcms: '40', aliquotaIcms: '' }, DIFAL, 'Informe a alíquota do ICMS: a venda leva DIFAL.'],
  ]
  const obtidas: string[] = []
  for (const [f, edicao, difal] of bloqueios) {
    user = f.user
    obtidas.push(erroDe(await transmitir(f, edicao, difal)))
  }
  assert.deepEqual(obtidas, bloqueios.map(b => b[3]))
  assert.deepEqual([net.payloads.length, (await notas(interna)).length, (await notas(interestadual)).length], [0, 0, 0])
})

test('#843 editar outro campo não mexe no ICMS: a interestadual de CST 00 segue com 4% e base, como hoje (cenário 15)', async () => {
  const f = await fixture({ chave: true, uf: 'SP', contribuinte: true })
  user = f.user
  const { payloads } = network<Payload>()
  assert.equal((await transmitir(f, { ncm: CINCO.ncm })).ok, true)
  assert.deepEqual(icmsDaNota(payloads[0]), { situacaoTributaria: '00', origem: 0, aliquota: 4, baseCalculo: 1000 })
})

test('#843 o CFOP editado não liga nem desliga o DIFAL: a UF decide (cenário 16)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, { cfop: '6102' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads[0].itens[0].cfop, '6102')
  assert.equal(icmsDaNota(payloads[0]).aliquotaUFDestinoDifal, undefined)
})

test('#843 chave desligada: o código do ICMS no pedido recusa com a frase única, sem nota e sem envio (cenário 17)', async () => {
  const f = await fixture()
  user = f.user
  const net = network<Payload>()
  assert.equal(erroDe(await transmitir(f, { cstIcms: '40' })), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.deepEqual([net.payloads.length, (await notas(f)).length], [0, 0])
})

test('#843 vendedor: o código do ICMS forjado é recusado; a alíquota igual ao padrão não conta e a nota sai (cenário 18)', async () => {
  const f = await fixture({ chave: true, uf: 'SP', contribuinte: true })
  user = await entrar(f, 'vendedor')
  const net = network<Payload>()
  assert.equal(erroDe(await transmitir(f, { cstIcms: '40' })), NEGOU_AO_VENDEDOR)
  assert.equal(net.payloads.length, 0)
  const r = await transmitir(f, { aliquotaIcms: '4' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(icmsDaNota(net.payloads[0]).aliquota, 4)
})

test('#843 "Salvar e reenviar": a correção do comprador para outro estado com a alíquota editada acima da interna recusa e desfaz a correção (cenário 19)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const net = network<Payload>()
  await recusar(f)
  const antes = await rows(sql`select cliente_estado, cliente_cidade from vendas where id = ${f.saleId}`)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { comprador: COMPRADOR_EM_SP }, null, undefined, null, DIFAL_INTERNA_6, null, { aliquotaIcms: '7' })
  assert.equal(erroDe(r), 'A alíquota interna (6%) é menor que a interestadual da nota (7%): confira o valor.')
  assert.deepEqual(await rows(sql`select cliente_estado, cliente_cidade from vendas where id = ${f.saleId}`), antes)
  assert.equal(net.payloads.length, 0)
})

test('#843 a prévia diz o regime da empresa na Nota Gateway: Simples, normal, ou nada quando ela não diz (cenário 20)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const rede = network<Payload>()
  const regimeDaPrevia = async () => {
    const previa = await actions.previsualizarNfePropriaAction(f.motoId)
    assert.ok(previa.ok && previa.tributacao)
    return previa.tributacao.regime
  }
  assert.equal(await regimeDaPrevia(), null)
  rede.optante = true
  assert.equal(await regimeDaPrevia(), 'simples')
  rede.optante = false
  assert.equal(await regimeDaPrevia(), 'normal')
})

test('#843 código de outro regime só avisa na tela: o servidor emite CST 00 com a empresa do Simples (cenário 21)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const rede = network<Payload>()
  rede.optante = true
  const r = await transmitir(f, { cstIcms: '00', aliquotaIcms: '18' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(icmsDaNota(rede.payloads[0]).situacaoTributaria, '00')
})

test('#843 Conta B com edição de ICMS na moto da Conta A recebe a resposta de moto inexistente e nada é gravado nem enviado (cenário 22)', async () => {
  const a = await fixture({ chave: true })
  const b = await fixture({ chave: true })
  user = b.user
  const net = network<Payload>()
  const edicao = { cstIcms: '00', aliquotaIcms: '18' }
  assert.equal(erroDe(await transmitir(a, edicao)), SEM_VENDA)
  assert.deepEqual(await transmitir(a, edicao), await transmitir({ ...a, motoId: randomUUID() }, edicao))
  assert.deepEqual([net.payloads.length, (await notas(a)).length], [0, 0])
})

// ─── #844 PR1: PIS, COFINS, IPI e IBPT editáveis ─────────────────────────────────────────────────────────────────────

const REGRA_COM_TRIBUTOS: RegraTributos = {
  cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '3.0000', cstIpi: '99', ibptFederal: '13.45', ibptEstadual: '18.00',
}
const TRIBUTOS = {
  cstPis: '01', aliquotaPis: '1,65', cstCofins: '01', aliquotaCofins: '7,6', cstIpi: '50', aliquotaIpi: '5', ibptFederal: '20', ibptEstadual: '10',
}

for (const papel of ['aux_adm', 'admin_socio', 'admin_geral']) {
  test(`chave ligada: ${papel} edita PIS, COFINS, IPI e IBPT e a nota leva os valores; regra e ficha ficam como estavam (cenários 8 e P6)`, async () => {
    const f = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS })
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    const { payloads } = network<Payload>()
    const antes = await fichaERegra(f)
    const r = await transmitir(f, TRIBUTOS)
    assert.equal(r.ok, true, JSON.stringify(r))
    // O IBPT sai sobre o valor da venda (R$ 1.000): 20% e 10%.
    assert.deepEqual(tributosDaNota(payloads[0]), {
      pis: { situacaoTributaria: '01', porAliquota: { aliquota: 1.65 } },
      cofins: { situacaoTributaria: '01', porAliquota: { aliquota: 7.6 } },
      ipi: { situacaoTributaria: '50', porAliquota: { aliquota: 5 } },
      ibpt: {
        percentualFederal: 20, valorFederal: 200, percentualEstadual: 10, valorEstadual: 100, percentualMunicipal: 0, valorMunicipal: 0, valorTotal: 300,
      },
    })
    assert.deepEqual((await notas(f))[0].payload, payloads[0])
    assert.deepEqual(await fichaERegra(f), antes)
  })
}

test('chave ligada: código de PIS e COFINS sem alíquota sai sem porAliquota, mesmo com a regra tendo alíquota (cenário P7)', async () => {
  const f = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, { cstPis: '07', cstCofins: '09' })
  assert.equal(r.ok, true, JSON.stringify(r))
  const { pis, cofins, ipi } = tributosDaNota(payloads[0])
  assert.deepEqual([pis, cofins], [{ situacaoTributaria: '07' }, { situacaoTributaria: '09' }])
  assert.deepEqual(ipi, { situacaoTributaria: '99', porAliquota: { aliquota: 0 } }, 'o IPI não foi editado: sai como a regra manda')
})

test('chave ligada: "Sem IPI" tira o bloco do IPI da nota (cenário 9)', async () => {
  const f = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS })
  user = f.user
  const { payloads } = network<Payload>()
  assert.equal((await transmitir(f, { cstIpi: '' })).ok, true)
  assert.equal('ipi' in payloads[0].itens[0].impostos, false)
})

test('chave ligada: IPI 53 com alíquota forjada e IPI 50 com alíquota vazia saem com porAliquota 0 (cenário 10)', async () => {
  const f = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS })
  user = f.user
  const { payloads } = network<Payload>()
  assert.equal((await transmitir(f, { cstIpi: '53', aliquotaIpi: '5' })).ok, true)
  assert.deepEqual(payloads[0].itens[0].impostos.ipi, { situacaoTributaria: '53', porAliquota: { aliquota: 0 } })
  // Uma venda para cada caso.
  const g = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS })
  user = g.user
  const r = await transmitir(g, { cstIpi: '50', aliquotaIpi: '' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(payloads[1].itens[0].impostos.ipi, { situacaoTributaria: '50', porAliquota: { aliquota: 0 } })
})

test('chave ligada: código que pede alíquota trocado sem a alíquota no pedido é recusado, não herda a da regra; com a alíquota a nota sai (cenário 10b)', async () => {
  const f = await fixture({ chave: true, categoria: 'ciclomotor', regra: REGRA_COM_TRIBUTOS })
  user = f.user
  const net = network<Payload>()
  // Só o código, como um cliente do servidor que não é a tela: o '0' fixo do IPI e a alíquota do PIS 01 eram do código antigo.
  const trocas: [object, string][] = [
    [{ cstIpi: '50' }, 'Informe a alíquota do IPI: o CST 50 pede.'],
    [{ cstPis: '02' }, 'Informe a alíquota do PIS: o CST 02 pede.'],
    [{ cstCofins: '02' }, 'Informe a alíquota da COFINS: o CST 02 pede.'],
  ]
  for (const [edicao, frase] of trocas) {
    const r = await actions.transmitirNfePropriaAction(f.motoId, RENAVE_COMPLETO_FATURAMENTO_DIRETO, transporte, null, null, null, edicao)
    assert.equal(erroDe(r), frase, JSON.stringify(edicao))
  }
  assert.deepEqual([net.payloads.length, (await notas(f)).length], [0, 0])
  assert.deepEqual(await rows(sql`select moto_id from motos_renave where moto_id = ${f.motoId}`), [])
  // O mesmo código, repetido da regra, não é troca; com a alíquota dita, a nota sai com ela.
  const g = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS })
  user = g.user
  assert.equal((await transmitir(g, { cstPis: '01', cstIpi: '50', aliquotaIpi: '5', cstCofins: '02', aliquotaCofins: '7,6' })).ok, true)
  const { pis, cofins, ipi } = tributosDaNota(net.payloads[0])
  assert.deepEqual([pis, cofins, ipi], [
    { situacaoTributaria: '01', porAliquota: { aliquota: 0.65 } },
    { situacaoTributaria: '02', porAliquota: { aliquota: 7.6 } },
    { situacaoTributaria: '50', porAliquota: { aliquota: 5 } },
  ])
})

test('chave ligada: o servidor recusa IPI, IBPT, PIS e COFINS inválidos antes de gravar o RENAVE, a nota ou chamar a NG (cenários 11 e P8)', async () => {
  const f = await fixture({ chave: true, categoria: 'ciclomotor', regra: REGRA_COM_TRIBUTOS })
  user = f.user
  const net = network<Payload>()
  const bloqueios: [object, string][] = [
    [{ aliquotaIpi: '101' }, 'Alíquota do IPI precisa ser um número de 0 a 100'],
    [{ ibptFederal: '-1' }, 'IBPT federal precisa ser um número de 0 a 100'],
    [{ ibptEstadual: '100,5' }, 'IBPT estadual precisa ser um número de 0 a 100'],
    [{ cstIpi: '52' }, 'CST do IPI fora da lista'],
    [{ cstPis: '' }, 'Informe o CST do PIS'],
    [{ cstCofins: '50' }, 'CST da COFINS fora da lista'],
    [{ aliquotaPis: '101' }, 'Alíquota do PIS precisa ser um número de 0 a 100'],
    [{ aliquotaCofins: 'abc' }, 'Alíquota da COFINS precisa ser um número de 0 a 100'],
  ]
  for (const [edicao, frase] of bloqueios) {
    const r = await actions.transmitirNfePropriaAction(f.motoId, RENAVE_COMPLETO_FATURAMENTO_DIRETO, transporte, null, null, null, edicao)
    assert.equal(erroDe(r), frase, JSON.stringify(edicao))
  }
  assert.deepEqual([net.payloads.length, net.chamadas, (await notas(f)).length], [0, 0, 0])
  assert.deepEqual(await rows(sql`select moto_id from motos_renave where moto_id = ${f.motoId}`), [])
})

test('chave desligada com IPI, PIS ou IBPT no pedido: recusa com a frase única, sem nota, sem chamar a NG (cenário 12)', async () => {
  const f = await fixture({ regra: REGRA_COM_TRIBUTOS })
  user = f.user
  const net = network<Payload>()
  for (const edicao of [{ cstIpi: '50' }, { cstPis: '07' }, { ibptFederal: '20' }]) assert.equal(erroDe(await transmitir(f, edicao)), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.deepEqual([net.payloads.length, net.chamadas, (await notas(f)).length], [0, 0, 0])
})

test('vendedor com IPI, PIS, COFINS ou IBPT forjado é recusado sem nota; o padrão em outro formato não conta e emite (cenários 13 e P9)', async () => {
  const f = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS })
  user = await entrar(f, 'vendedor')
  const net = network<Payload>()
  for (const forjada of [{ cstIpi: '50', aliquotaIpi: '5' }, { cstPis: '07' }, { cstCofins: '' }, { ibptFederal: '20' }, { aliquotaPis: '1,65' }]) {
    assert.equal(erroDe(await transmitir(f, forjada)), 'A tributação da nota é alterada pela administração.', JSON.stringify(forjada))
  }
  assert.deepEqual([net.payloads.length, (await notas(f)).length], [0, 0])
  // O mesmo valor que a regra dá, digitado de outro jeito: 13,45 = 13.45; 0,65 = 0.6500; IPI 99 e alíquota 0.
  const r = await transmitir(f, { ibptFederal: '13,45', ibptEstadual: '18', aliquotaPis: '0,65', aliquotaCofins: '3', cstIpi: '99', aliquotaIpi: '0,0' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(tributosDaNota(net.payloads[0]).ipi, { situacaoTributaria: '99', porAliquota: { aliquota: 0 } })
})

test('a prévia traz os 17 campos do padrão: código, alíquota, IBPT e IBS/CBS da regra; regra sem IPI vem como "Sem IPI" (cenário 14)', async () => {
  network<Payload>()
  const f = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS, cstIbsCbs: '000' })
  user = f.user
  const comTributos = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(comTributos.ok && comTributos.tributacao)
  assert.deepEqual(comTributos.tributacao.padrao, {
    naturezaOperacao: 'Venda', cfop: '5102', ncm: '87116000', cest: '', origem: '0', cstIcms: '00', aliquotaIcms: '',
    cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '3.0000', cstIpi: '99', aliquotaIpi: '0', ibptFederal: '13.45', ibptEstadual: '18.00',
    cstIbsCbs: '000', classTribIbsCbs: '000001',
  })
  const g = await fixture({ chave: true })
  user = g.user
  const semIpi = await actions.previsualizarNfePropriaAction(g.motoId)
  assert.ok(semIpi.ok && semIpi.tributacao)
  assert.deepEqual([semIpi.tributacao.padrao.cstIpi, semIpi.tributacao.padrao.ibptFederal, semIpi.tributacao.padrao.ibptEstadual], ['', '', ''])
})

test('chave ligada sem edição: a nota leva o IPI 53 com alíquota 0 e o IBPT da regra, igual à da chave desligada (cenário 15)', async () => {
  const { payloads } = network<Payload>()
  const regra = { ...REGRA_COM_TRIBUTOS, cstIpi: '53' }
  const desligada = await fixture({ regra })
  const ligada = await fixture({ chave: true, regra })
  for (const f of [desligada, ligada]) {
    user = f.user
    assert.equal((await transmitir(f)).ok, true)
  }
  assert.deepEqual(payloads[1].itens[0].impostos.ipi, { situacaoTributaria: '53', porAliquota: { aliquota: 0 } })
  assert.deepEqual(semIdentidade(payloads[1], ligada), semIdentidade(payloads[0], desligada))
})

test('"Tentar de novo" na recusa leva o IPI e o IBPT editados no mesmo id e na mesma linha (cenário 16)', async () => {
  const f = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS })
  user = f.user
  const { payloads } = network<Payload>()
  const idExterno = await recusar(f)
  const r = await transmitir(f, { cstIpi: '50', aliquotaIpi: '5', ibptFederal: '20' })
  assert.equal(r.ok, true, JSON.stringify(r))
  const gravadas = await notas(f)
  assert.deepEqual(gravadas.map(n => n.id_externo), [idExterno])
  assert.equal(payloads[0].id, idExterno)
  const { ipi, ibpt } = tributosDaNota(gravadas[0].payload)
  assert.deepEqual([ipi, ibpt?.percentualFederal, ibpt?.percentualEstadual], [{ situacaoTributaria: '50', porAliquota: { aliquota: 5 } }, 20, 18])
})

// ─── #851 PR1: CST e classificação do IBS/CBS editáveis (D2: sem alíquota) ────────────────────────────────────────────

const ibsCbsDaNota = (p: Payload) => p.itens[0].impostos.ibsCbs
const IBS_CBS = { cstIbsCbs: '011', classTribIbsCbs: '011003' }
const FRASE_CLASSIFICACAO_VAZIA = 'Informe a classificação tributária do IBS/CBS'

for (const papel of ['aux_adm', 'admin_socio', 'admin_geral']) {
  test(`#851 chave ligada: ${papel} edita o CST e a classificação do IBS/CBS; a nota leva os dois, sem alíquota, e a regra fica como estava (cenário 5)`, async () => {
    const f = await fixture({ chave: true })
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    const { payloads } = network<Payload>()
    const antes = await fichaERegra(f)
    const r = await transmitir(f, IBS_CBS)
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual(ibsCbsDaNota(payloads[0]), { situacaoTributaria: '011', classificacaoTributaria: '011003' })
    assert.deepEqual((await notas(f))[0].payload, payloads[0])
    assert.deepEqual(await fichaERegra(f), antes)
  })
}

test('#851 a regra com CST 000: só a classificação trocada sai sem CST; com o CST no pedido ele vai; só o CST trocado mantém a classificação (cenário 6)', async () => {
  const { payloads } = network<Payload>()
  const obtidas: unknown[] = []
  for (const edicao of [{ classTribIbsCbs: '200001' }, { classTribIbsCbs: '200001', cstIbsCbs: '200' }, { cstIbsCbs: '200' }]) {
    const f = await fixture({ chave: true, cstIbsCbs: '000' })
    user = f.user
    const r = await transmitir(f, edicao)
    obtidas.push(r.ok ? ibsCbsDaNota(payloads[payloads.length - 1]) : erroDe(r))
  }
  assert.deepEqual(obtidas, [
    { classificacaoTributaria: '200001' },
    { situacaoTributaria: '200', classificacaoTributaria: '200001' },
    { situacaoTributaria: '200', classificacaoTributaria: '000001' },
  ])
})

test('#851 sem edição do IBS/CBS a nota leva o CST e a classificação da regra, e a classificação igual à da regra não tira o CST (cenário 11)', async () => {
  const { payloads } = network<Payload>()
  for (const edicao of [undefined, { classTribIbsCbs: '000001' }]) {
    const f = await fixture({ chave: true, cstIbsCbs: '000' })
    user = f.user
    assert.equal((await transmitir(f, edicao)).ok, true)
  }
  const daRegra = { situacaoTributaria: '000', classificacaoTributaria: '000001' }
  assert.deepEqual(payloads.map(ibsCbsDaNota), [daRegra, daRegra])
})

test('#851 classificação vazia ou fora do formato e CST fora de 3 números: recusa com a frase, sem RENAVE, sem nota e sem chamar a NG (cenário 7)', async () => {
  const f = await fixture({ chave: true, categoria: 'ciclomotor' })
  user = f.user
  const net = network<Payload>()
  const bloqueios: [object, string][] = [
    [{ classTribIbsCbs: '' }, FRASE_CLASSIFICACAO_VAZIA],
    [{ classTribIbsCbs: '   ' }, FRASE_CLASSIFICACAO_VAZIA],
    [{ classTribIbsCbs: '12345' }, FRASE_CLASSIFICACAO_IBSCBS_FORMATO],
    [{ classTribIbsCbs: 'abc123' }, FRASE_CLASSIFICACAO_IBSCBS_FORMATO],
    [{ cstIbsCbs: '01' }, 'CST do IBS/CBS: use 3 números ou deixe em branco'],
    [{ cstIbsCbs: '0110' }, 'CST do IBS/CBS: use 3 números ou deixe em branco'],
  ]
  for (const [edicao, frase] of bloqueios) {
    const r = await actions.transmitirNfePropriaAction(f.motoId, RENAVE_COMPLETO_FATURAMENTO_DIRETO, transporte, null, null, null, edicao)
    assert.equal(erroDe(r), frase, JSON.stringify(edicao))
  }
  assert.deepEqual([net.payloads.length, net.chamadas, (await notas(f)).length], [0, 0, 0])
  assert.deepEqual(await rows(sql`select moto_id from motos_renave where moto_id = ${f.motoId}`), [])
})

test('#851 vendedor com o CST ou a classificação do IBS/CBS forjados é recusado sem nota; o padrão em outro formato não conta e a nota sai (cenário 9)', async () => {
  const f = await fixture({ chave: true, cstIbsCbs: '000' })
  user = await entrar(f, 'vendedor')
  const net = network<Payload>()
  for (const forjada of [{ classTribIbsCbs: '200001' }, { cstIbsCbs: '200' }, { cstIbsCbs: '' }, { classTribIbsCbs: '' }]) {
    assert.equal(erroDe(await transmitir(f, forjada)), NEGOU_AO_VENDEDOR, JSON.stringify(forjada))
  }
  assert.deepEqual([net.payloads.length, (await notas(f)).length], [0, 0])
  const r = await transmitir(f, { classTribIbsCbs: ' 000001 ', cstIbsCbs: '000' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(ibsCbsDaNota(net.payloads[0]), { situacaoTributaria: '000', classificacaoTributaria: '000001' })
})

test('#851 chave desligada com o CST ou a classificação do IBS/CBS no pedido: recusa com a frase única, sem nota, sem chamar a NG (cenário 10)', async () => {
  const f = await fixture()
  user = f.user
  const net = network<Payload>()
  for (const edicao of [{ classTribIbsCbs: '200001' }, { cstIbsCbs: '200' }]) assert.equal(erroDe(await transmitir(f, edicao)), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.deepEqual([net.payloads.length, net.chamadas, (await notas(f)).length], [0, 0, 0])
})

test('#851 "Tentar de novo" na recusa leva o CST e a classificação do IBS/CBS editados no mesmo id e na mesma linha (cenário 14)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  const idExterno = await recusar(f)
  const r = await transmitir(f, IBS_CBS)
  assert.equal(r.ok, true, JSON.stringify(r))
  const gravadas = await notas(f)
  assert.deepEqual(gravadas.map(n => n.id_externo), [idExterno])
  assert.equal(payloads[0].id, idExterno)
  assert.deepEqual(ibsCbsDaNota(gravadas[0].payload), { situacaoTributaria: '011', classificacaoTributaria: '011003' })
})

/** O que a janela da NF lê para escolher a forma: a chave do grupo que emite, só quando a emissão pelo MOVA está disponível. */
const FORMA_DA_JANELA = (tributacaoEditavel: boolean) => ({ disponivel: true, ambiente: 'Homologacao', aviso: null, tributacaoEditavel })

test('a disponibilidade diz se a janela da NF vira painel: só com a chave ligada no grupo que emite e com a emissão disponível (cenário 22b)', async () => {
  const desligada = await fixture()
  user = desligada.user
  assert.deepEqual(await actions.nfePropriaDisponivelAction(desligada.motoId), FORMA_DA_JANELA(false))

  const ligada = await fixture({ chave: true })
  user = ligada.user
  assert.deepEqual(await actions.nfePropriaDisponivelAction(ligada.motoId), FORMA_DA_JANELA(true))

  // Chave ligada, mas o CNPJ que emite não tem configuração na Nota Gateway: a opção some e a janela não vira painel.
  await db.execute(sql`delete from notagateway_config where grupo_id = ${ligada.grupoId}`)
  assert.deepEqual(await actions.nfePropriaDisponivelAction(ligada.motoId), { disponivel: false, ambiente: null, aviso: null, tributacaoEditavel: false })
})

test('#552: a forma da janela segue o grupo que comprou a moto, nos dois sentidos (cenário 22b)', async () => {
  const f = await fixture()
  const entrada = await outroGrupo(f.contaId, { chave: true })
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update motos set grupo_entrada_id = ${entrada.grupoId}, cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${entrada.grupoId}) where id = ${f.motoId}`)
  user = f.user
  assert.deepEqual(await actions.nfePropriaDisponivelAction(f.motoId), FORMA_DA_JANELA(true))

  // O inverso: a loja da venda é de um grupo com a chave, mas a moto foi comprada por um grupo sem ela.
  const g = await fixture()
  const outra = await outroGrupo(g.contaId, { chave: true })
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${g.contaId}`)
  await db.execute(sql`update vendas set loja_id = ${outra.lojaId} where id = ${g.saleId}`)
  await db.execute(sql`update pedidos_venda set loja_id = ${outra.lojaId} where moto_id = ${g.motoId}`)
  await db.execute(sql`update motos set loja_id = ${outra.lojaId} where id = ${g.motoId}`)
  user = { ...g.user, lojaId: outra.lojaId }
  assert.deepEqual(await actions.nfePropriaDisponivelAction(g.motoId), FORMA_DA_JANELA(false))
})

test('Conta B pedindo a disponibilidade da moto da Conta A recebe o mesmo que para moto inexistente, sem a chave (cenário 22b)', async () => {
  const a = await fixture({ chave: true })
  const b = await fixture({ chave: true })
  user = b.user
  const daOutraConta = await actions.nfePropriaDisponivelAction(a.motoId)
  assert.deepEqual(daOutraConta, await actions.nfePropriaDisponivelAction(randomUUID()))
  assert.deepEqual(daOutraConta, { disponivel: false, ambiente: null, aviso: null, tributacaoEditavel: false })
})

// Recusa com a tributação editável (#847, PR A): o servidor não grava NCM e CEST na ficha, a chave vale com ou sem venda e a prévia dá o padrão dos dois destinos.
const M678 = '678 - Rejeição: CFOP não combina com a tributação configurada'
const M806 = '806 - Rejeição: Operação com ICMS-ST sem informação do CEST'
const FICHA_SO_NA_NOTA = 'Com a tributação editável, NCM e CEST mudam só nesta nota: corrija na Tributação.'
const CEST_SO_NA_NOTA = 'Com a tributação editável, o CEST muda só nesta nota: use Editar tributação.'
const FICHA_JA_EXISTE = 'A ficha desta moto já existe: com a tributação editável, mude só nesta nota.'
const FICHA_NOVA = { xProd: 'descricao da nota de entrada', ncm: '87119000', cest: '', unidade: 'UN', origem: '0' }
const doComprador = (f: Cenario) => rows(sql`select cliente_estado, cliente_cidade from vendas where id = ${f.saleId}`)
/** Tira a venda da moto: ela segue na loja, com a ficha, mas sem pedido nem venda. */
async function semVenda(f: Cenario) {
  await db.execute(sql`delete from vendas where id = ${f.saleId}`)
  await db.execute(sql`delete from pedidos_venda where moto_id = ${f.motoId}`)
}

test('#847 recusa de CFOP: "Salvar e reenviar" leva o CFOP editado, no mesmo número e na mesma linha; ficha e regra ficam como estavam (cenário 4)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  const idExterno = await recusar(f, M678)
  const antes = await fichaERegra(f)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, null, null, null, { cfop: CINCO.cfop })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual([payloads[0].id, payloads[0].itens[0].cfop], [idExterno, CINCO.cfop])
  assert.deepEqual((await notas(f)).map(n => n.id_externo), [idExterno])
  assert.deepEqual(await fichaERegra(f), antes)
})

test('#847 chave ligada: "Salvar e reenviar" com NCM ou CEST na correção recusa antes de gravar, sem a ficha, sem o comprador e sem chamar a Nota Gateway (cenário 5)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const net = network<Payload>()
  await recusar(f, M806)
  const antes = await fichaERegra(f)
  const compradorAntes = await doComprador(f)
  for (const moto of [{ ncm: '87119000', cest: CINCO.cest }, { ncm: '87116000', cest: CINCO.cest }, { ncm: '87119000', cest: '' }]) {
    // O DIFAL vai junto: sem a frase nova, a correção do comprador para SP passaria e a nota sairia.
    const r = await actions.corrigirEReenviarNfAction(f.motoId, { comprador: COMPRADOR_EM_SP, moto }, null, undefined, null, DIFAL)
    assert.equal(erroDe(r), FICHA_SO_NA_NOTA, JSON.stringify(moto))
  }
  assert.deepEqual(await fichaERegra(f), antes)
  assert.deepEqual(await doComprador(f), compradorAntes)
  assert.deepEqual([net.chamadas, (await notas(f)).map(n => n.status)], [0, ['Negada']])
})

test('#847 chave ligada: "Salvar e reenviar" do vendedor com `moto` igual à ficha recebe a frase da administração; quem edita segue com "corrija na Tributação" (cenário 5)', async () => {
  const f = await fixture({ chave: true })
  const net = network<Payload>()
  await recusar(f, M806)
  const antes = await fichaERegra(f)
  // Igual ao que a ficha guarda: a recusa de NCM/CEST do vendedor não pega, e a da chave é a que responde.
  const moto = { ncm: '87116000', cest: '' }
  user = f.user
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, { moto })), FICHA_SO_NA_NOTA)
  user = await entrar(f, 'vendedor')
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, { moto })), NEGOU_AO_VENDEDOR)
  assert.deepEqual(await fichaERegra(f), antes)
  assert.deepEqual([net.chamadas, (await notas(f)).map(n => n.status)], [0, ['Negada']])
})

test('#847 recusa de CEST: sem `moto` na correção e com o CEST na edição, a nota leva o CEST e a ficha fica como estava (cenário 6)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  await recusar(f, M806)
  const antes = await fichaERegra(f)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, null, null, null, { cest: CINCO.cest })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads[0].itens[0].cest, CINCO.cest)
  assert.deepEqual(await fichaERegra(f), antes)
})

test('#847 chave desligada: "Salvar e reenviar" com NCM e CEST grava na ficha e a nota sai com eles, como hoje (cenário 7)', async () => {
  const f = await fixture()
  user = f.user
  const { payloads } = network<Payload>()
  await recusar(f, M806)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { moto: { ncm: '87119000', cest: CINCO.cest } })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(await rows(sql`select ncm, cest from motos_fiscal where moto_id = ${f.motoId}`), [{ ncm: '87119000', cest: CINCO.cest }])
  assert.deepEqual([payloads[0].itens[0].ncm, payloads[0].itens[0].cest], ['87119000', CINCO.cest])
})

test('#847 chave ligada: "Editar CEST" numa moto sem venda também recusa, pelo grupo que emite a moto; desligada, grava como hoje (cenário 8)', async () => {
  const ligada = await fixture({ chave: true })
  await semVenda(ligada)
  user = ligada.user
  const antes = await fichaERegra(ligada)
  assert.deepEqual(await actions.salvarCestMotoAction(ligada.motoId, CINCO.cest), { ok: false, error: CEST_SO_NA_NOTA })
  assert.deepEqual(await fichaERegra(ligada), antes)

  const desligada = await fixture()
  await semVenda(desligada)
  user = desligada.user
  assert.deepEqual(await actions.salvarCestMotoAction(desligada.motoId, CINCO.cest), { ok: true })
  assert.deepEqual(await rows(sql`select cest from motos_fiscal where moto_id = ${desligada.motoId}`), [{ cest: CINCO.cest }])
})

/** Moto sem venda, comprada por `entrada` (outro grupo da Conta, #552) e guardada na loja de `daLoja`: quem emite é o grupo que comprou. */
async function motoSemVendaComprada(f: Cenario, entrada: { grupoId: string }, daLoja: { lojaId: string }) {
  await semVenda(f)
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update motos set loja_id = ${daLoja.lojaId}, grupo_entrada_id = ${entrada.grupoId},
    cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${entrada.grupoId}) where id = ${f.motoId}`)
  user = { ...f.user, lojaId: daLoja.lojaId }
}

test('#847, #552: moto sem venda comprada por grupo com a chave e guardada em loja de grupo sem ela: "Editar CEST" e "Salvar ficha" recusam, a ficha fica como estava (cenário 8b)', async () => {
  const f = await fixture()
  const compradora = await outroGrupo(f.contaId, { chave: true })
  await motoSemVendaComprada(f, compradora, f)
  const antes = await fichaERegra(f)
  assert.deepEqual(await actions.salvarCestMotoAction(f.motoId, CINCO.cest), { ok: false, error: CEST_SO_NA_NOTA })
  assert.deepEqual(await actions.salvarFichaMotoAction(f.motoId, FICHA_NOVA), { ok: false, error: FICHA_JA_EXISTE })
  assert.deepEqual(await fichaERegra(f), antes)
})

test('#847, #552, o inverso: moto sem venda comprada por grupo sem a chave e guardada em loja de grupo com ela: "Editar CEST" e "Salvar ficha" gravam como hoje (cenário 8b)', async () => {
  const f = await fixture()
  const guardadora = await outroGrupo(f.contaId, { chave: true })
  await motoSemVendaComprada(f, f, guardadora)
  assert.deepEqual(await actions.salvarCestMotoAction(f.motoId, CINCO.cest), { ok: true })
  assert.deepEqual(await rows(sql`select cest from motos_fiscal where moto_id = ${f.motoId}`), [{ cest: CINCO.cest }])
  assert.deepEqual(await actions.salvarFichaMotoAction(f.motoId, FICHA_NOVA), { ok: true })
  assert.deepEqual(await rows(sql`select ncm from motos_fiscal where moto_id = ${f.motoId}`), [{ ncm: '87119000' }])
})

test('#847 chave ligada: "Salvar ficha" numa moto que já tem ficha recusa e a ficha fica como estava, com ou sem venda (cenário 9)', async () => {
  const comVenda = await fixture({ chave: true })
  const sem = await fixture({ chave: true })
  await semVenda(sem)
  for (const f of [comVenda, sem]) {
    user = f.user
    const antes = await fichaERegra(f)
    assert.deepEqual(await actions.salvarFichaMotoAction(f.motoId, FICHA_NOVA), { ok: false, error: FICHA_JA_EXISTE })
    assert.deepEqual(await fichaERegra(f), antes)
  }
})

test('#847 chave desligada: "Salvar ficha" numa moto que já tem ficha sobrescreve, como hoje (cenário 9)', async () => {
  const f = await fixture()
  user = f.user
  assert.deepEqual(await actions.salvarFichaMotoAction(f.motoId, FICHA_NOVA), { ok: true })
  assert.deepEqual(await rows(sql`select ncm, x_prod from motos_fiscal where moto_id = ${f.motoId}`), [{ ncm: '87119000', x_prod: 'DESCRICAO DA NOTA DE ENTRADA' }])
})

test('#847 a prévia dá o padrão dos dois destinos: o CFOP interno e o interestadual da regra; chave desligada não traz nada (cenário 10)', async () => {
  network<Payload>()
  const f = await fixture({ chave: true, uf: 'SP' })
  user = f.user
  const previa = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(previa.ok && previa.tributacao)
  const { padrao, padraoPorDestino } = previa.tributacao
  assert.deepEqual([padraoPorDestino.interno.cfop, padraoPorDestino.interestadual.cfop], ['5102', '6102'])
  assert.deepEqual([padraoPorDestino.interno.aliquotaIcms, padraoPorDestino.interestadual.aliquotaIcms], ['', '4.00'])
  // O destino do comprador desta venda (SP, de fora de MG) continua sendo o `padrao`.
  assert.deepEqual(padrao, padraoPorDestino.interestadual)

  const desligada = await fixture({ uf: 'SP' })
  user = desligada.user
  const semChave = await actions.previsualizarNfePropriaAction(desligada.motoId)
  assert.ok(semChave.ok)
  assert.equal(semChave.tributacao, null)
})

test('#847 Conta B em "Editar CEST" e "Salvar ficha" da moto da Conta A recebe a resposta de moto inexistente e a ficha da A não muda (cenário 11)', async () => {
  const a = await fixture({ chave: true })
  const b = await fixture({ chave: true })
  user = b.user
  const antes = await fichaERegra(a)
  const daA = await actions.salvarCestMotoAction(a.motoId, CINCO.cest)
  assert.deepEqual(daA, { ok: false, error: 'Moto não encontrada' })
  assert.deepEqual(daA, await actions.salvarCestMotoAction(randomUUID(), CINCO.cest))
  const fichaDaA = await actions.salvarFichaMotoAction(a.motoId, FICHA_NOVA)
  assert.deepEqual(fichaDaA, { ok: false, error: 'Moto não encontrada' })
  assert.deepEqual(fichaDaA, await actions.salvarFichaMotoAction(randomUUID(), FICHA_NOVA))
  assert.deepEqual(await fichaERegra(a), antes)
})

// #845: o registro "Emitiu NF" de cada envio lista o que a nota levou de diferente do padrão da regra e da ficha.
type RegistroDoEnvio = { usuario_id: string; grupo_id: string; conta_id: string; detalhe: Record<string, unknown> }
/** Os registros nf_emitida da venda, do mais antigo ao mais novo (cada um grava numa transação própria). */
const registrosDoEnvio = (f: Cenario) =>
  rows<RegistroDoEnvio>(sql`select usuario_id, grupo_id, conta_id, detalhe from log_acoes
    where tipo = 'nf_emitida' and detalhe->>'vendaId' = ${f.saleId} order by criado_em, id`)
const idDe = (u: object) => (u as { id: string }).id
/** Os 5 campos de `CINCO` contra o que a regra e a ficha da fixture dão (Venda, 5102, 87116000, sem CEST, origem 0). */
const DOS_CINCO = [
  { campo: 'naturezaOperacao', de: 'Venda', para: 'Venda de moto elétrica' },
  { campo: 'cfop', de: '5102', para: '5101' },
  { campo: 'ncm', de: '87116000', para: '87116010' },
  { campo: 'cest', de: '', para: '2100100' },
  { campo: 'origem', de: '0', para: '2' },
]
const SO_O_NCM = [{ campo: 'ncm', de: '87116000', para: CINCO.ncm }]

for (const papel of ['aux_adm', 'admin_socio', 'admin_geral']) {
  test(`#845: ${papel} emite com os 5 campos editados e o registro do envio traz os 5, com o padrão e o valor da nota (cenário 1)`, async () => {
    const f = await fixture({ chave: true })
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    network<Payload>()
    const r = await transmitir(f, CINCO)
    assert.equal(r.ok, true, JSON.stringify(r))
    const registros = await registrosDoEnvio(f)
    assert.equal(registros.length, 1)
    assert.deepEqual([registros[0].usuario_id, registros[0].grupo_id, registros[0].conta_id], [idDe(user), f.grupoId, f.contaId])
    assert.deepEqual(registros[0].detalhe.alteracoes, DOS_CINCO)
  })
}

test('#845: natureza da operação de 60 caracteres vai à nota e ao registro; a de 61 não passa (limite do natOp, achado do bot)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  const sessenta = 'N'.repeat(60)
  assert.equal(erroDe(await transmitir(f, { naturezaOperacao: `${sessenta}N` })), 'A natureza da operação aceita no máximo 60 caracteres.')
  assert.deepEqual([payloads.length, (await notas(f)).length], [0, 0])
  const r = await transmitir(f, { naturezaOperacao: ` ${sessenta} ` })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(payloads[0].naturezaOperacao, sessenta)
  assert.deepEqual((await registrosDoEnvio(f)).map(x => x.detalhe.alteracoes), [[{ campo: 'naturezaOperacao', de: 'Venda', para: sessenta }]])
})

test('#845: campo igual ao padrão não entra no registro; só o que difere (cenário 2)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  network<Payload>()
  assert.equal((await transmitir(f, { cfop: '5102', ncm: CINCO.ncm })).ok, true)
  assert.deepEqual((await registrosDoEnvio(f)).map(r => r.detalhe.alteracoes), [SO_O_NCM])
})

test('#845: sem edição, com a chave ligada ou desligada, o registro do envio é o de hoje, sem a lista (cenário 3)', async () => {
  network<Payload>()
  for (const chave of [false, true]) {
    const f = await fixture({ chave })
    user = f.user
    assert.equal((await transmitir(f)).ok, true)
    const [{ numero }] = await rows<{ numero: number }>(sql`select numero from vendas where id = ${f.saleId}`)
    const [{ id: notaId }] = await notas(f)
    const registros = await registrosDoEnvio(f)
    assert.equal(registros.length, 1)
    assert.deepEqual(registros[0].detalhe,
      { origem: 'mova', notaId, vendaId: f.saleId, numeroVenda: numero, numeroNf: '9001', ambiente: 'Homologacao', status: 'Autorizada', motivoStatus: null }, `chave ${chave}`)
  }
})

test('#845: a recusa 4xx da Nota Gateway também registra o que a nota levou de diferente (cenário 4)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  network<Payload>({ status: 400, corpo: 'corpo de teste' })
  const r = await transmitir(f, { ncm: CINCO.ncm })
  assert.equal(r.ok, false)
  const registros = await registrosDoEnvio(f)
  assert.deepEqual(registros.map(r => [r.detalhe.status, r.detalhe.alteracoes]), [['Negada', SO_O_NCM]])
})

test('#845: no reenvio, cada envio guarda a sua lista, com o padrão da regra daquele momento; o registro do reenvio fica sem lista (cenário 5)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const net = network<Payload>()
  net.responder = (metodo, caminho) => (metodo === 'POST' && caminho.endsWith('/nf-e') ? new Response('corpo de teste', { status: 400 }) : undefined)
  assert.equal((await transmitir(f, { ncm: CINCO.ncm })).ok, false)
  // A regra muda no meio do caminho: o "de" do 2º envio é o CFOP novo da regra.
  net.responder = undefined
  await db.execute(sql`update regras_fiscais_saida set cfop_interno = '5405' where grupo_id = ${f.grupoId}`)
  const r = await transmitir(f, { cfop: '6102' })
  assert.equal(r.ok, true, JSON.stringify(r))
  const registros = await registrosDoEnvio(f)
  assert.deepEqual(registros.map(r => [r.detalhe.etapa ?? null, r.detalhe.status ?? null, r.detalhe.alteracoes ?? null]), [
    [null, 'Negada', SO_O_NCM],
    ['reenvio', null, null],
    [null, 'Autorizada', [{ campo: 'cfop', de: '5405', para: '6102' }]],
  ])
})

test('#845: o vendedor emite sem edição, ou com edição igual ao padrão, e o registro sai sem lista, no nome dele (cenário 6)', async () => {
  network<Payload>()
  for (const tributacao of [undefined, { cfop: '5102' }]) {
    const f = await fixture({ chave: true })
    user = await entrar(f, 'vendedor')
    assert.equal((await transmitir(f, tributacao)).ok, true, JSON.stringify(tributacao))
    const registros = await registrosDoEnvio(f)
    assert.deepEqual(registros.map(r => [r.usuario_id, 'alteracoes' in r.detalhe]), [[idDe(user), false]], JSON.stringify(tributacao))
  }
})

test('#845: edição recusada (NCM inválido, ou forjada pelo vendedor) não registra envio, porque nada foi enviado (cenário 7)', async () => {
  const f = await fixture({ chave: true })
  const net = network<Payload>()
  user = f.user
  assert.equal(erroDe(await transmitir(f, { ncm: '8711601' })), 'NCM precisa ter 8 dígitos')
  user = await entrar(f, 'vendedor')
  assert.equal(erroDe(await transmitir(f, { ncm: CINCO.ncm })), 'A tributação da nota é alterada pela administração.')
  assert.deepEqual([net.payloads.length, (await registrosDoEnvio(f)).length], [0, 0])
})

test('#845: o registro do envio fica na Conta da nota, e a tela de outra Conta não o traz (cenário 9)', async () => {
  const { listarLog } = await import('@/lib/queries/log-acoes')
  const a = await fixture({ chave: true })
  const b = await fixture({ chave: true })
  network<Payload>()
  user = a.user
  assert.equal((await transmitir(a, { ncm: CINCO.ncm })).ok, true)
  user = b.user
  assert.equal((await transmitir(b, { cfop: '6102' })).ok, true)
  const periodo = { de: '2000-01-01', ate: '2999-12-31' }
  const vendasNoLog = async (contaId: string) =>
    (await listarLog({ contaId, ...periodo })).filter(e => e.tipo === 'nf_emitida').map(e => [e.detalhe?.vendaId, e.contaId, e.detalhe?.alteracoes])
  assert.deepEqual(await vendasNoLog(a.contaId), [[a.saleId, a.contaId, SO_O_NCM]])
  assert.deepEqual(await vendasNoLog(b.contaId), [[b.saleId, b.contaId, [{ campo: 'cfop', de: '5102', para: '6102' }]]])
})

test('#845, #552: moto comprada por outro grupo da Conta: o registro leva o padrão da regra do grupo que emite, na mesma Conta (cenário 10)', async () => {
  const f = await fixture()
  const entrada = await outroGrupo(f.contaId, { chave: true, natureza: 'Venda pelo emissor' })
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update motos set grupo_entrada_id = ${entrada.grupoId}, cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${entrada.grupoId}) where id = ${f.motoId}`)
  user = f.user
  network<Payload>()
  const r = await transmitir(f, { naturezaOperacao: 'Venda de moto elétrica' })
  assert.equal(r.ok, true, JSON.stringify(r))
  const registros = await registrosDoEnvio(f)
  assert.deepEqual(registros.map(r => [r.grupo_id, r.conta_id, r.detalhe.alteracoes]),
    [[entrada.grupoId, f.contaId, [{ campo: 'naturezaOperacao', de: 'Venda pelo emissor', para: 'Venda de moto elétrica' }]]])
})

test('#845, #843: código do ICMS sem alíquota (CST 40) com alíquota no pedido: a nota sai sem alíquota e o registro traz a alíquota zerada, não a enviada (rebase sobre o PR2 da #843)', async () => {
  // Interestadual a contribuinte: o padrão da regra é CST 00 com 4%, e sem DIFAL o CST 40 não pede alíquota.
  const f = await fixture({ chave: true, uf: 'SP', contribuinte: true })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, { cstIcms: '40', aliquotaIcms: '12' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(icmsDaNota(payloads[0]), { situacaoTributaria: '40', origem: 0 })
  assert.deepEqual((await registrosDoEnvio(f)).map(r => r.detalhe.alteracoes), [[
    { campo: 'cstIcms', de: '00', para: '40' },
    { campo: 'aliquotaIcms', de: '4.00', para: '' },
  ]])
})

// #846: a nota recusada reabre com o que foi editado. A edição mora na coluna `tributacao_editada` da NF: só os campos que o envio levou diferentes do padrão.
type Rede = ReturnType<typeof network<Payload>>
/** A Nota Gateway recusa o envio (4xx) sem guardar o id: o reenvio da mesma linha não o acha lá e segue. Conta os envios recusados. */
const recusarNaNg = (net: Rede) => {
  const recusados = { envios: 0 }
  net.responder = (metodo, caminho) => {
    if (metodo !== 'POST' || !caminho.endsWith('/nf-e')) return undefined
    recusados.envios++
    return new Response('corpo de teste', { status: 400 })
  }
  return recusados
}
const aceitarNaNg = (net: Rede) => { net.responder = undefined }
/** A coluna de cada NF da venda, da mais antiga à mais nova. */
const colunasDaEdicao = async (f: Cenario) =>
  (await rows<{ tributacao_editada: unknown }>(sql`select tributacao_editada from notas_fiscais_saida where venda_id = ${f.saleId} order by criado_em, id`)).map(r => r.tributacao_editada)
async function previaOk(f: Cenario) {
  const previa = await actions.previsualizarNfePropriaAction(f.motoId)
  assert.ok(previa.ok, JSON.stringify(previa))
  return previa
}
/** A nota da regra e da ficha da fixture, sem edição: o que sai quando nada da recusa volta. */
const DO_PADRAO = { naturezaOperacao: 'Venda', cfop: '5102', ncm: '87116000', cest: undefined, origem: 0 }
const SO_O_NCM_EDITADO = { ncm: CINCO.ncm }
/** Uma NF mais nova na venda, com o `criado_em` da anterior recuado: a ordem não depende do relógio. */
async function nfMaisNova(f: Cenario, status: string, o: { grupoId?: string; coluna?: object | null; motivo?: string } = {}) {
  const [{ numero }] = await rows<{ numero: number }>(sql`select numero from vendas where id = ${f.saleId}`)
  await db.execute(sql`update notas_fiscais_saida set criado_em = '2026-12-01T10:00:00Z' where venda_id = ${f.saleId}`)
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, motivo_status, payload, tributacao_editada)
    values (${f.saleId}, ${numero}, ${o.grupoId ?? f.grupoId}, ${idExternoNfe(numero, 2, 'Homologacao')}, 'Homologacao', ${status}, ${o.motivo ?? null}, '{}'::jsonb,
      ${o.coluna ? JSON.stringify(o.coluna) : null}::jsonb)`)
}

for (const papel of ['aux_adm', 'admin_socio', 'admin_geral']) {
  test(`#846: ${papel} emite com os 5 campos editados e a nota é recusada: a coluna guarda os 5 e a prévia os devolve (cenário 1)`, async () => {
    const f = await fixture({ chave: true })
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    network<Payload>({ status: 400, corpo: 'corpo de teste' })
    assert.equal((await transmitir(f, CINCO)).ok, false)
    assert.deepEqual(await colunasDaEdicao(f), [CINCO])
    assert.deepEqual((await previaOk(f)).tributacaoAnterior, CINCO)
  })
}

test('#846: campo igual ao padrão não vai para a coluna, só o que difere (cenário 2)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  network<Payload>({ status: 400, corpo: 'corpo de teste' })
  assert.equal((await transmitir(f, { cfop: '5102', ncm: CINCO.ncm })).ok, false)
  assert.deepEqual(await colunasDaEdicao(f), [SO_O_NCM_EDITADO])
  assert.deepEqual((await previaOk(f)).tributacaoAnterior, SO_O_NCM_EDITADO)
})

test('#846: a regra corrigida depois da recusa vale nos campos não editados, e o NCM editado volta (cenário 3)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const net = network<Payload>()
  recusarNaNg(net)
  assert.equal((await transmitir(f, SO_O_NCM_EDITADO)).ok, false)
  await db.execute(sql`update regras_fiscais_saida set cfop_interno = '5405' where grupo_id = ${f.grupoId}`)
  const previa = await previaOk(f)
  assert.deepEqual([previa.tributacaoAnterior, previa.tributacao?.padrao.cfop], [SO_O_NCM_EDITADO, '5405'])
  aceitarNaNg(net)
  assert.equal((await transmitir(f, previa.tributacaoAnterior)).ok, true)
  assert.deepEqual(daNota(net.payloads[0]), { ...DO_PADRAO, cfop: '5405', ncm: CINCO.ncm })
})

const OUTRA_NF_NA_VENDA = [
  ['uma Cancelada mais nova', (f: Cenario) => nfMaisNova(f, 'Cancelada')],
  ['uma Descartada mais nova', (f: Cenario) => nfMaisNova(f, 'Descartada')],
  ['a recusa gravada em Produção, com a configuração em Homologação', async (f: Cenario) => {
    const [{ numero }] = await rows<{ numero: number }>(sql`select numero from vendas where id = ${f.saleId}`)
    await db.execute(sql`update notas_fiscais_saida set ambiente = 'Producao', id_externo = ${idExternoNfe(numero, 1, 'Producao')} where venda_id = ${f.saleId}`)
  }],
] as const
for (const [nome, preparar] of OUTRA_NF_NA_VENDA) {
  for (const papel of ['aux_adm', 'vendedor']) {
    test(`#846: ${nome}: a edição da recusa não volta para ${papel}, e o vendedor emite pelo padrão (cenário 4)`, async () => {
      const f = await fixture({ chave: true })
      user = f.user
      const net = network<Payload>()
      recusarNaNg(net)
      assert.equal((await transmitir(f, CINCO)).ok, false)
      await preparar(f)
      user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
      assert.equal((await previaOk(f)).tributacaoAnterior, null)
      if (papel === 'aux_adm') return
      aceitarNaNg(net)
      assert.equal((await transmitir(f)).ok, true)
      assert.deepEqual(daNota(net.payloads[0]), DO_PADRAO)
    })
  }
}

test('#846: a Denegada devolve a edição, e a tentativa nova (linha nova) a grava de novo (cenário 5)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const net = network<Payload>()
  recusarNaNg(net)
  assert.equal((await transmitir(f, SO_O_NCM_EDITADO)).ok, false)
  await db.execute(sql`update notas_fiscais_saida set status = 'Denegada', motivo_status = '301 - Uso Denegado' where venda_id = ${f.saleId}`)
  const previa = await previaOk(f)
  assert.deepEqual(previa.tributacaoAnterior, SO_O_NCM_EDITADO)
  aceitarNaNg(net)
  assert.equal((await transmitir(f, previa.tributacaoAnterior)).ok, true)
  assert.deepEqual(await colunasDaEdicao(f), [SO_O_NCM_EDITADO, SO_O_NCM_EDITADO])
})

for (const via of ['"Salvar e reenviar"', '"Tentar de novo"']) {
  test(`#846: o vendedor reenvia por ${via} a recusa editada pela administração sem perder a edição (cenário 6)`, async () => {
    const f = await fixture({ chave: true })
    user = f.user
    const net = network<Payload>()
    recusarNaNg(net)
    assert.equal((await transmitir(f, CINCO)).ok, false)
    user = await entrar(f, 'vendedor')
    aceitarNaNg(net)
    const r = via === '"Salvar e reenviar"' ? await actions.corrigirEReenviarNfAction(f.motoId, {}) : await transmitir(f)
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual(daNota(net.payloads[0]), { ...CINCO, origem: 2 })
    assert.deepEqual(await colunasDaEdicao(f), [CINCO])
  })
}

// #851: a classificação do IBS/CBS trocada leva o CST que o pedido trouxe (igual ao da regra ou não) à recusa, e dela ao reenvio do vendedor.
// O CST vazio que a troca da classificação deriva não é guardado: a releitura o deriva de novo, e guardado viraria "digitado" na recusa reaberta.
for (const [pedido, guardadaEsperada, nota] of [
  [{ classTribIbsCbs: '200001', cstIbsCbs: '000' }, { classTribIbsCbs: '200001', cstIbsCbs: '000' }, { situacaoTributaria: '000', classificacaoTributaria: '200001' }],
  [{ classTribIbsCbs: '200001', cstIbsCbs: '200' }, { classTribIbsCbs: '200001', cstIbsCbs: '200' }, { situacaoTributaria: '200', classificacaoTributaria: '200001' }],
  [{ classTribIbsCbs: '200001' }, { classTribIbsCbs: '200001' }, { classificacaoTributaria: '200001' }],
] as const) {
  test(`#851: o vendedor reenvia a recusa editada pela administração com ${JSON.stringify(pedido)}: a nota leva ${JSON.stringify(nota)}, como no 1º envio`, async () => {
    const f = await fixture({ chave: true, cstIbsCbs: '000' })
    user = f.user
    const net = network<Payload>()
    recusarNaNg(net)
    assert.equal((await transmitir(f, pedido)).ok, false)
    const guardada = (await colunasDaEdicao(f))[0]
    assert.deepEqual(guardada, guardadaEsperada)
    const previa = await previaOk(f)
    assert.deepEqual(previa.tributacaoAnterior, guardada)
    user = await entrar(f, 'vendedor')
    aceitarNaNg(net)
    const r = await transmitir(f)
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual(ibsCbsDaNota(net.payloads[net.payloads.length - 1]), nota)
  })
}

// #844: a alíquota vazia que o código trocado deriva (ICMS, PIS, COFINS, IPI) não vai para a coluna: a releitura a deriva de novo, e guardada ela
// reabriria na recusa como digitada. O vendedor reenvia sem mandar a edição, e a nota sai sem alíquota, como no 1º envio (o IPI, com porAliquota 0).
for (const [nome, edicao, naNota, esperado] of [
  ['ICMS 40', { cstIcms: '40' }, (p: Payload) => icmsDaNota(p), { situacaoTributaria: '40', origem: 0 }],
  ['PIS 07 e COFINS 09', { cstPis: '07', cstCofins: '09' }, (p: Payload) => [tributosDaNota(p).pis, tributosDaNota(p).cofins], [{ situacaoTributaria: '07' }, { situacaoTributaria: '09' }]],
  ['IPI 53', { cstIpi: '53' }, (p: Payload) => tributosDaNota(p).ipi, { situacaoTributaria: '53', porAliquota: { aliquota: 0 } }],
] as const) {
  test(`#844: ${nome} sem alíquota: a coluna guarda só o código, e o vendedor reenvia a recusa com a nota sem alíquota (o IPI, com 0)`, async () => {
    const f = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS })
    user = f.user
    const net = network<Payload>()
    recusarNaNg(net)
    assert.equal((await transmitir(f, edicao)).ok, false)
    assert.deepEqual(await colunasDaEdicao(f), [edicao])
    assert.deepEqual((await previaOk(f)).tributacaoAnterior, edicao)
    user = await entrar(f, 'vendedor')
    aceitarNaNg(net)
    const r = await transmitir(f)
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual(naNota(net.payloads[0]), esperado)
    assert.deepEqual(await colunasDaEdicao(f), [edicao])
  })
}

test('#846: o vendedor com a recusa editada: a forjada e o "igual ao padrão" num campo editado recusam; o igual à guardada passa (cenário 7)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const net = network<Payload>()
  const recusados = recusarNaNg(net)
  assert.equal((await transmitir(f, SO_O_NCM_EDITADO)).ok, false)
  user = await entrar(f, 'vendedor')
  assert.equal(erroDe(await transmitir(f, { ncm: '87119000' })), NEGOU_AO_VENDEDOR)
  // Desfazer a edição é da administração: o vendedor mandar o NCM do padrão é mudar a nota de hoje.
  assert.equal(erroDe(await transmitir(f, { ncm: '87116000' })), NEGOU_AO_VENDEDOR)
  assert.deepEqual([recusados.envios, (await notas(f)).length, await colunasDaEdicao(f)], [1, 1, [SO_O_NCM_EDITADO]])
  aceitarNaNg(net)
  assert.equal((await transmitir(f, SO_O_NCM_EDITADO)).ok, true)
  assert.equal(net.payloads[0].itens[0].ncm, CINCO.ncm)
})

for (const papel of ['aux_adm', 'vendedor']) {
  test(`#846: chave desligada entre a recusa e o reenvio: ${papel} vê a prévia sem a edição e emite pelo padrão; a coluna grava null (cenário 8)`, async () => {
    const f = await fixture({ chave: true })
    user = f.user
    const net = network<Payload>()
    recusarNaNg(net)
    assert.equal((await transmitir(f, CINCO)).ok, false)
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    await desligarLiberacao(db, CHAVE)
    const previa = await previaOk(f)
    assert.deepEqual([previa.tributacao, previa.tributacaoAnterior], [null, null])
    aceitarNaNg(net)
    assert.equal((await transmitir(f)).ok, true)
    assert.deepEqual(daNota(net.payloads[0]), DO_PADRAO)
    assert.deepEqual(await colunasDaEdicao(f), [null])
  })
}

for (const papel of ['aux_adm', 'vendedor']) {
  test(`#846: NF recusada de antes da migração (coluna nula): ${papel} reabre sem edição e reenvia como hoje (cenário 9)`, async () => {
    const f = await fixture({ chave: true })
    const net = network<Payload>()
    await recusar(f)
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    assert.equal((await previaOk(f)).tributacaoAnterior, null)
    assert.equal((await transmitir(f)).ok, true)
    assert.deepEqual(daNota(net.payloads[0]), DO_PADRAO)
    assert.deepEqual(await colunasDaEdicao(f), [null])
  })
}

test('#846: o admin reenvia sem edição depois da recusa editada: a nota sai pelo padrão, a coluna limpa e a reabertura seguinte vem limpa (cenário 10)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  recusarNaNg(network<Payload>())
  assert.equal((await transmitir(f, CINCO)).ok, false)
  assert.equal((await transmitir(f)).ok, false)
  assert.deepEqual((await notas(f)).map(n => daNota(n.payload)), [DO_PADRAO])
  assert.deepEqual(await colunasDaEdicao(f), [null])
  assert.equal((await previaOk(f)).tributacaoAnterior, null)
})

test('#846: a recusa mais nova de grupo de outra Conta não vira a recusa aberta: a edição dela não volta nem é reaplicada (cenário 11)', async () => {
  const a = await fixture({ chave: true })
  const b = await fixture({ chave: true })
  const net = network<Payload>()
  await recusar(a)
  await nfMaisNova(a, 'Negada', { grupoId: b.grupoId, coluna: { cfop: '6102' }, motivo: '539: Duplicidade de NF-e' })
  user = a.user
  assert.equal((await previaOk(a)).tributacaoAnterior, null)
  user = await entrar(a, 'vendedor')
  assert.equal((await transmitir(a)).ok, true)
  assert.deepEqual(daNota(net.payloads[0]), DO_PADRAO)
  // A Conta B pedindo a prévia da moto da A recebe o mesmo que para moto inexistente (cenário 17 da #842).
  user = b.user
  assert.deepEqual(await actions.previsualizarNfePropriaAction(a.motoId), await actions.previsualizarNfePropriaAction(randomUUID()))
})

test('#846, #552: moto comprada por outro grupo da Conta: a edição grava e volta pela Conta do emissor (cenário 12)', async () => {
  const f = await fixture()
  const entrada = await outroGrupo(f.contaId, { chave: true })
  await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
  await db.execute(sql`update motos set grupo_entrada_id = ${entrada.grupoId}, cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${entrada.grupoId}) where id = ${f.motoId}`)
  user = f.user
  network<Payload>({ status: 400, corpo: 'corpo de teste' })
  assert.equal((await transmitir(f, SO_O_NCM_EDITADO)).ok, false)
  assert.deepEqual(await rows(sql`select grupo_id, tributacao_editada from notas_fiscais_saida where venda_id = ${f.saleId}`),
    [{ grupo_id: entrada.grupoId, tributacao_editada: SO_O_NCM_EDITADO }])
  assert.deepEqual((await previaOk(f)).tributacaoAnterior, SO_O_NCM_EDITADO)
})

test('#846: coluna que a leitura não aceita mais é ignorada, com o motivo no log do servidor: a prévia vem sem edição e o vendedor emite pelo padrão (decidido no plano)', async () => {
  const f = await fixture({ chave: true })
  const net = network<Payload>()
  await recusar(f)
  await db.execute(sql`update notas_fiscais_saida set tributacao_editada = '{"ncm":"1"}'::jsonb where venda_id = ${f.saleId}`)
  const erros = mock.method(console, 'error', () => {})
  user = await entrar(f, 'vendedor')
  assert.equal((await previaOk(f)).tributacaoAnterior, null)
  assert.equal((await transmitir(f)).ok, true)
  assert.deepEqual(daNota(net.payloads[0]), DO_PADRAO)
  assert.ok(erros.mock.callCount() > 0, 'o motivo vai ao log do servidor')
})

// Achado do bot no PR da #846: o código trocado com a alíquota igual à da regra ("0.65" é o "0.6500" do PIS). A coluna só guardava o código, e o
// servidor, ao reaplicá-la no reenvio do vendedor, a recusava: o código que pede alíquota, trocado sem ela, não herda a do código antigo.
const COM_ALIQUOTA_DA_REGRA = [
  ['PIS', { cstPis: '02', aliquotaPis: '0.65' }, 'pis', { situacaoTributaria: '02', porAliquota: { aliquota: 0.65 } }],
  ['COFINS', { cstCofins: '02', aliquotaCofins: '3' }, 'cofins', { situacaoTributaria: '02', porAliquota: { aliquota: 3 } }],
  ['IPI', { cstIpi: '50', aliquotaIpi: '0' }, 'ipi', { situacaoTributaria: '50', porAliquota: { aliquota: 0 } }],
] as const
for (const [tributo, edicao, naNota, esperado] of COM_ALIQUOTA_DA_REGRA) {
  test(`#846: ${tributo} com o código trocado e a alíquota igual à da regra: a coluna guarda a alíquota do par, e o vendedor reenvia a recusa sem ser barrado (achado do bot)`, async () => {
    const f = await fixture({ chave: true, regra: REGRA_COM_TRIBUTOS })
    user = f.user
    const net = network<Payload>()
    recusarNaNg(net)
    assert.equal((await transmitir(f, edicao)).ok, false)
    assert.deepEqual(await colunasDaEdicao(f), [edicao])
    assert.deepEqual((await previaOk(f)).tributacaoAnterior, edicao)
    // O vendedor não manda a edição: o servidor reaplica a da coluna e a confere de novo, como a administração a enviou.
    user = await entrar(f, 'vendedor')
    aceitarNaNg(net)
    const r = await transmitir(f)
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual(tributosDaNota(net.payloads[0])[naNota], esperado)
    assert.deepEqual(await colunasDaEdicao(f), [edicao])
  })
}

// #848: CNPJ sem regra fiscal. Com a chave, quem edita emite com a tributação preenchida na nota; o vendedor para na frase de sempre.
const OK = { naturezaOperacao: 'Venda de moto elétrica', cfop: '5102', cstIcms: '40', cstPis: '49', cstCofins: '49', classTribIbsCbs: '000001' }
const SEM_REGRA = { chave: true, semRegra: true }
const OBRIGATORIOS: [keyof typeof OK, string][] = [
  ['naturezaOperacao', 'Natureza da operação'], ['cfop', 'CFOP'], ['cstIcms', 'Código do ICMS'], ['cstPis', 'CST do PIS'], ['cstCofins', 'CST da COFINS'],
  ['classTribIbsCbs', 'Classificação tributária do IBS/CBS'],
]
const TODOS_OS_SEIS = 'Preencha a tributação desta nota: Natureza da operação, CFOP, Código do ICMS, CST do PIS, CST da COFINS e Classificação tributária do IBS/CBS.'
const semCampo = (edicao: object, campo: string) => Object.fromEntries(Object.entries(edicao).filter(([k]) => k !== campo))
/** A frase de "CNPJ não pronto" para quem não configura o fiscal (vendedor e aux_adm), com o que o servidor diz que falta. */
async function naoPronto(f: Cenario, faltam: string) {
  const [{ cnpj }] = await rows<{ cnpj: string }>(sql`select cnpj from cnpjs_grupo where grupo_id = ${f.grupoId} limit 1`)
  return `A NF desta moto sai pelo CNPJ ${formatarCpfCnpj(cnpj)}, que ainda não está pronto para emitir: ${faltam}. Peça à administração.`
}

for (const papel of ['aux_adm', 'admin_socio', 'admin_geral']) {
  test(`#848 CNPJ sem regra: ${papel} preenche os 6 obrigatórios e a nota sai com eles e com o NCM da ficha; nenhuma regra é gravada (cenário 4)`, async () => {
    const f = await fixture(SEM_REGRA)
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    const { payloads } = network<Payload>()
    const r = await transmitir(f, OK)
    assert.equal(r.ok, true, JSON.stringify(r))
    const item = payloads[0].itens[0]
    assert.deepEqual(
      [payloads[0].naturezaOperacao, item.cfop, item.ncm, item.impostos.icms.situacaoTributaria, item.impostos.pis, item.impostos.cofins, item.impostos.ibsCbs],
      ['Venda de moto elétrica', '5102', '87116000', '40', { situacaoTributaria: '49' }, { situacaoTributaria: '49' }, { classificacaoTributaria: '000001' }],
    )
    assert.deepEqual((await fichaERegra(f)).regra, [])
  })
}

test('#848 falta um dos 6 obrigatórios, ou a edição inteira: recusa dizendo o que falta, sem nota e sem chamar a Nota Gateway (cenário 5)', async () => {
  const f = await fixture(SEM_REGRA)
  user = f.user
  const net = network<Payload>()
  for (const [campo, rotulo] of OBRIGATORIOS) {
    assert.equal(erroDe(await transmitir(f, semCampo(OK, campo))), `Preencha a tributação desta nota: ${rotulo}.`, campo)
  }
  for (const vazia of [undefined, null, {}, { ncm: '87116010' }]) assert.equal(erroDe(await transmitir(f, vazia)), TODOS_OS_SEIS, JSON.stringify(vazia))
  // "Salvar e reenviar" também confere antes de gravar a correção do cadastro.
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, null, null, null, semCampo(OK, 'cfop'))), 'Preencha a tributação desta nota: CFOP.')
  assert.deepEqual([net.payloads.length, net.chamadas, (await notas(f)).length], [0, 0, 0])
})

test('#848 CST 00 sem alíquota, e venda com DIFAL com ICMS 40 sem alíquota: recusa pela alíquota do ICMS, sem nota e sem envio (cenário 6)', async () => {
  const interna = await fixture(SEM_REGRA)
  const interestadual = await fixture({ ...SEM_REGRA, uf: 'SP' })
  const net = network<Payload>()
  user = interna.user
  assert.equal(erroDe(await transmitir(interna, { ...OK, cstIcms: '00' })), 'Informe a alíquota do ICMS: o CST 00 pede.')
  user = interestadual.user
  assert.equal(erroDe(await transmitir(interestadual, { ...OK, cfop: '6102' }, DIFAL)), 'Informe a alíquota do ICMS: a venda leva DIFAL.')
  assert.deepEqual([net.payloads.length, (await notas(interna)).length, (await notas(interestadual)).length], [0, 0, 0])
})

test('#848 venda com DIFAL: a alíquota digitada na nota é a interestadual e a do DIFAL (cenário 7)', async () => {
  const f = await fixture({ ...SEM_REGRA, uf: 'SP' })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, { ...OK, cfop: '6102', cstIcms: '00', aliquotaIcms: '12' }, DIFAL)
  assert.equal(r.ok, true, JSON.stringify(r))
  const icms = icmsDaNota(payloads[0])
  assert.deepEqual([icms.aliquota, icms.aliquotaInterestadualDifal, icms.valorUFDestinoDifal], [12, 12, 60])
})

test('#848 IBS/CBS da nota sem regra: o CST digitado vai com a classificação; sem CST a nota sai só com a classificação (cenário 8)', async () => {
  const { payloads } = network<Payload>()
  for (const edicao of [{ ...OK, cstIbsCbs: '011' }, OK]) {
    const f = await fixture(SEM_REGRA)
    user = f.user
    assert.equal((await transmitir(f, edicao)).ok, true)
  }
  assert.deepEqual(payloads.map(ibsCbsDaNota), [{ situacaoTributaria: '011', classificacaoTributaria: '000001' }, { classificacaoTributaria: '000001' }])
})

test('#848 vendedor com a chave ligada e o CNPJ sem regra: prévia, transmitir (sem edição e com tudo forjado) e "Salvar e reenviar" param na frase de sempre (cenário 10)', async () => {
  const f = await fixture(SEM_REGRA)
  user = await entrar(f, 'vendedor')
  const net = network<Payload>()
  const frase = await naoPronto(f, 'sem regra fiscal')
  assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), frase)
  assert.equal(erroDe(await transmitir(f)), frase)
  assert.equal(erroDe(await transmitir(f, OK)), frase)
  assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, null, null, null, OK)), frase)
  assert.deepEqual([net.payloads.length, (await notas(f)).length], [0, 0])
})

test('#848 sem A1 ou sem empresa na Nota Gateway, mesmo com a chave, ninguém emite, e a frase cita só o que para, não a regra (cenário 11)', async () => {
  const semA1 = await fixture(SEM_REGRA)
  await db.execute(sql`delete from certificados_digitais where grupo_id = ${semA1.grupoId}`)
  const semEmpresa = await fixture(SEM_REGRA)
  await db.execute(sql`delete from notagateway_config where grupo_id = ${semEmpresa.grupoId}`)
  const semOsDois = await fixture(SEM_REGRA)
  await db.execute(sql`delete from certificados_digitais where grupo_id = ${semOsDois.grupoId}`)
  await db.execute(sql`delete from notagateway_config where grupo_id = ${semOsDois.grupoId}`)
  const net = network<Payload>()
  for (const [f, faltam] of [[semA1, 'sem certificado A1 válido'], [semEmpresa, 'sem empresa na Nota Gateway'], [semOsDois, 'sem certificado A1 válido e sem empresa na Nota Gateway']] as const) {
    user = f.user
    assert.equal(erroDe(await transmitir(f, OK)), await naoPronto(f, faltam), faltam)
    assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), await naoPronto(f, faltam), faltam)
  }
  assert.deepEqual([net.payloads.length, (await notas(semA1)).length], [0, 0])
})

test('#848 chave desligada: o CNPJ sem regra segue parando quem edita, com a frase de hoje, e a prévia não abre (cenário 12)', async () => {
  const f = await fixture({ semRegra: true })
  user = f.user
  const net = network<Payload>()
  assert.equal(erroDe(await transmitir(f, OK)), await naoPronto(f, 'sem regra fiscal'))
  assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), await naoPronto(f, 'sem regra fiscal'))
  assert.deepEqual([net.payloads.length, (await notas(f)).length], [0, 0])
})

test('#848 chave ligada e regra sem a classificação do IBS/CBS (#907): quem edita segue parado com a frase de hoje, que cita a classificação junto do que mais falta; sem nota e sem envio', async () => {
  const soClassificacao = await fixture({ chave: true })
  const comA1Ausente = await fixture({ chave: true })
  for (const f of [soClassificacao, comA1Ausente]) await db.execute(sql`update regras_fiscais_saida set class_trib_ibscbs = null where grupo_id = ${f.grupoId}`)
  await db.execute(sql`delete from certificados_digitais where grupo_id = ${comA1Ausente.grupoId}`)
  const net = network<Payload>()
  const frases = [[soClassificacao, 'sem classificação tributária do IBS/CBS na regra fiscal'], [comA1Ausente, 'sem certificado A1 válido e sem classificação tributária do IBS/CBS na regra fiscal']] as const
  for (const [f, faltam] of frases) {
    user = f.user
    const frase = await naoPronto(f, faltam)
    assert.equal(erroDe(await transmitir(f, OK)), frase, faltam)
    assert.equal(erroDe(await actions.previsualizarNfePropriaAction(f.motoId)), frase, faltam)
    assert.equal(erroDe(await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, null, null, null, OK)), frase, faltam)
    assert.deepEqual((await notas(f)).length, 0, faltam)
  }
  assert.deepEqual([net.payloads.length, net.chamadas], [0, 0])
})

test('#848 recusada (4xx) e "Tentar de novo": a coluna guarda o que foi preenchido, a prévia o devolve e o reenvio usa o mesmo id e a mesma linha (cenário 13)', async () => {
  const f = await fixture(SEM_REGRA)
  user = f.user
  const net = network<Payload>()
  recusarNaNg(net)
  assert.equal((await transmitir(f, OK)).ok, false)
  assert.deepEqual(await colunasDaEdicao(f), [OK])
  const previa = await previaOk(f)
  assert.deepEqual(previa.tributacaoAnterior, OK)
  aceitarNaNg(net)
  const r = await transmitir(f, previa.tributacaoAnterior)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal((await notas(f)).length, 1)
  assert.deepEqual(await fichaERegra(f).then(x => x.regra), [])
  // O vendedor também só reenvia o que a administração preencheu: a coluna volta pela mesma conferência. Mas a frase dele é a de CNPJ sem regra.
  user = await entrar(f, 'vendedor')
  assert.equal(erroDe(await transmitir(f)), await naoPronto(f, 'sem regra fiscal'))
})

test('#848 a prévia do CNPJ sem regra diz que a nota está em branco: os 6 obrigatórios vazios, NCM e origem da ficha, e a edição é de quem edita (cenário 14)', async () => {
  network<Payload>()
  const f = await fixture(SEM_REGRA)
  user = f.user
  const padrao = {
    naturezaOperacao: '', cfop: '', ncm: '87116000', cest: '', origem: '0', cstIcms: '', aliquotaIcms: '',
    cstPis: '', aliquotaPis: '', cstCofins: '', aliquotaCofins: '', cstIpi: '', aliquotaIpi: '0', ibptFederal: '', ibptEstadual: '',
    cstIbsCbs: '', classTribIbsCbs: '',
  }
  const previa = await previaOk(f)
  assert.deepEqual(previa.tributacao, { padrao, padraoPorDestino: { interno: padrao, interestadual: padrao }, origemDaRegra: false, editavel: true, regime: null, semRegra: true })
})

test('#848 Conta B transmitindo na moto da Conta A sem regra recebe a resposta de moto inexistente, e nada é gravado (cenário 15)', async () => {
  const a = await fixture(SEM_REGRA)
  const b = await fixture({ chave: true })
  user = b.user
  const net = network<Payload>()
  const inexistente = { ...a, motoId: randomUUID() }
  assert.equal(erroDe(await transmitir(a, OK)), SEM_VENDA)
  assert.deepEqual(await transmitir(a, OK), await transmitir(inexistente, OK))
  assert.deepEqual(await actions.previsualizarNfePropriaAction(a.motoId), await actions.previsualizarNfePropriaAction(inexistente.motoId))
  assert.deepEqual([net.payloads.length, (await notas(a)).length], [0, 0])
})

test('#848, #552: vale o CNPJ que emite, não o da loja da venda: emissor sem regra abre a nota em branco, e emissor com regra emite pela regra dele (cenário 16)', async () => {
  const { payloads, empresas } = network<Payload>()
  const comprada = async (f: Cenario, emissor: { grupoId: string }) => {
    await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
    await db.execute(sql`update motos set grupo_entrada_id = ${emissor.grupoId}, cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${emissor.grupoId}) where id = ${f.motoId}`)
  }
  // A loja da venda tem regra e chave; quem comprou a moto não tem regra.
  const f = await fixture({ chave: true, natureza: 'Venda da loja' })
  const semRegra = await outroGrupo(f.contaId, SEM_REGRA)
  await comprada(f, semRegra)
  user = f.user
  assert.equal(erroDe(await transmitir(f)), TODOS_OS_SEIS)
  assert.equal((await transmitir(f, OK)).ok, true)
  assert.deepEqual([empresas[0], payloads[0].naturezaOperacao], [semRegra.empresa, 'Venda de moto elétrica'])
  // O inverso: a loja da venda não tem regra e quem comprou tem; a nota sai sem edição, pela regra do emissor.
  const g = await fixture(SEM_REGRA)
  const comRegra = await outroGrupo(g.contaId, { chave: true, natureza: 'Venda pelo emissor' })
  await comprada(g, comRegra)
  user = g.user
  assert.equal((await transmitir(g)).ok, true)
  assert.deepEqual([empresas[1], payloads[1].naturezaOperacao], [comRegra.empresa, 'Venda pelo emissor'])
})

test('#848 a lista de CNPJs traz a chave de cada grupo na linha, e o selo diz o mesmo com ela ou sem ela (cenário 17)', async () => {
  const { linhasDosGrupos } = await import('./notas-fiscais-tela')
  const comChave = await fixture(SEM_REGRA)
  const semChave = await fixture({ semRegra: true })
  const linhaDe = async (f: Cenario) => (await linhasDosGrupos([f.grupoId], f.contaId))[0].cnpjs[0]
  const [a, b] = [await linhaDe(comChave), await linhaDe(semChave)]
  assert.deepEqual([a.tributacaoEditavel, b.tributacaoEditavel], [true, false])
  assert.deepEqual([a.faltas, b.faltas], [['sem regra fiscal'], ['sem regra fiscal']])
})

// #1037: valor do item e pagamentos editados só na nota, em `valores`, junto da tributação. A venda e o caixa não mudam.
const pix = (valor: number) => ({ tipo: 'pix', valor })
const dinheiro = (valor: number) => ({ tipo: 'dinheiro', valor })
const OS_EDITADOS = { valor: 800, pagamentos: [pix(500), dinheiro(300)] }
const EDITADA = { valores: OS_EDITADOS }
const IGUAIS_A_VENDA = { valores: { valor: 1000, pagamentos: [dinheiro(1000)] } }
/** O que a nota leva de valor: o item e as formas, no nome que a Nota Gateway recebe. */
const valoresDaNota = (p: Payload) => ({ item: p.itens[0].valorUnitario, formas: p.pedido.pagamento.formas.map(x => [x.tipo, x.valor]) })
const NA_NOTA_EDITADA = { item: 800, formas: [['PagamentoInstantaneoPix', 500], ['Dinheiro', 300]] }
const NA_NOTA_DA_VENDA = { item: 1000, formas: [['Dinheiro', 1000]] }
const REGISTRO_DOS_VALORES = [
  { campo: 'valor', de: '1000', para: '800' },
  { campo: 'pagamentos', de: 'Dinheiro R$ 1.000,00', para: 'PIX R$ 500,00 + Dinheiro R$ 300,00' },
]
/** A lista do que o envio registrou como diferente; `at(-1)` é o envio mais recente. */
const alteracoesDe = (r: RegistroDoEnvio | undefined) => (r?.detalhe.alteracoes ?? []) as unknown[]
const vendaECaixa = async (f: Cenario) => ({
  venda: await rows(sql`select * from vendas where id = ${f.saleId}`),
  caixa: await rows(sql`select * from lancamentos_caixa where venda_id = ${f.saleId}`),
})
/** Um lançamento de caixa da venda e uma comissão de 1% sobre as motos da loja para quem vendeu. */
async function semearCaixaEComissao(f: Cenario) {
  await db.execute(sql`insert into lancamentos_caixa (loja_id, usuario_id, tipo, categoria, valor, data, venda_id)
    values (${f.lojaId}, ${f.user.id}, 'entrada', 'Venda', 1000, current_date, ${f.saleId})`)
  await db.execute(sql`insert into folha_regras_comissao (usuario_id, tipo, base, percentual) values (${f.user.id}, 'comissao', 'loja_motos', 1)`)
}
/** Não há coluna de comissão: a folha a calcula de `vendas.valor`. */
async function comissaoDaVenda(f: Cenario) {
  const { buscarDadosFolha, agregarFolha } = await import('@/lib/queries/folha')
  const [{ mes }] = await rows<{ mes: string }>(sql`select to_char(data_venda at time zone 'America/Sao_Paulo', 'YYYY-MM') as mes from vendas where id = ${f.saleId}`)
  const folha = agregarFolha(await buscarDadosFolha({ mes, lojaIds: [f.lojaId], grupoId: f.grupoId }))
  return folha.ativos.find(p => p.id === f.user.id)?.comissao
}

for (const papel of ['aux_adm', 'admin_socio', 'admin_geral']) {
  test(`#1037: ${papel} edita o valor, as formas e o CFOP: a nota leva os três; venda, caixa e comissão ficam iguais (cenário 4)`, async () => {
    const f = await fixture({ chave: true })
    await semearCaixaEComissao(f)
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    const { payloads } = network<Payload>()
    const antes = await vendaECaixa(f)
    assert.deepEqual([antes.caixa.length, await comissaoDaVenda(f)], [1, 10])
    const r = await transmitir(f, { cfop: CINCO.cfop, ...EDITADA })
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual([valoresDaNota(payloads[0]), payloads[0].itens[0].cfop], [NA_NOTA_EDITADA, CINCO.cfop])
    assert.deepEqual((await notas(f))[0].payload, payloads[0])
    assert.deepEqual(await vendaECaixa(f), antes)
    assert.equal(await comissaoDaVenda(f), 10)
  })
}

test('#1037: só `valores` no pedido, sem tributação: a nota leva os editados, não os da venda (cenário 5)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, EDITADA)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(valoresDaNota(payloads[0]), NA_NOTA_EDITADA)
})

test('#1037: só as formas mudam, no mesmo valor: a nota leva PIX e o registro traz só os pagamentos (cenário 6)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, { valores: { valor: 1000, pagamentos: [pix(1000)] } })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(valoresDaNota(payloads[0]), { item: 1000, formas: [['PagamentoInstantaneoPix', 1000]] })
  assert.deepEqual((await registrosDoEnvio(f)).map(x => x.detalhe.alteracoes), [[{ campo: 'pagamentos', de: 'Dinheiro R$ 1.000,00', para: 'PIX R$ 1.000,00' }]])
})

test('#1037: chave ligada com `valores` iguais à venda: a mesma nota de sempre, coluna nula e registro sem lista (cenário 3)', async () => {
  const { payloads } = network<Payload>()
  const sem = await fixture({ chave: true })
  const iguais = await fixture({ chave: true })
  user = sem.user
  assert.equal((await transmitir(sem)).ok, true)
  user = iguais.user
  assert.equal((await transmitir(iguais, IGUAIS_A_VENDA)).ok, true)
  assert.deepEqual(semIdentidade(payloads[1], iguais), semIdentidade(payloads[0], sem))
  assert.deepEqual(await colunasDaEdicao(iguais), [null])
  assert.deepEqual((await registrosDoEnvio(iguais)).map(x => 'alteracoes' in x.detalhe), [false])
})

test('#1037: chave desligada com `valores` no pedido: recusa com a frase única, sem nota, sem envio e sem chamar a Nota Gateway (cenário 2)', async () => {
  const f = await fixture()
  user = f.user
  const net = network<Payload>()
  for (const pedido of [EDITADA, IGUAIS_A_VENDA, { valores: 'não é objeto' }]) {
    assert.equal(erroDe(await transmitir(f, pedido)), MENSAGEM_LIBERACAO_DESLIGADA, JSON.stringify(pedido))
  }
  assert.deepEqual([net.chamadas, (await notas(f)).length, (await registrosDoEnvio(f)).length], [0, 0, 0])
  await recusar(f)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, null, null, null, EDITADA)
  assert.equal(erroDe(r), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.deepEqual([net.chamadas, (await notas(f)).map(n => n.status)], [0, ['Negada']])
})

const FRASE_DA_SOMA = (soma: string) => `Os pagamentos somam R$\u00a0${soma} e o valor da nota é R$\u00a0800,00`

test('#1037: soma 1 centavo a menos, 1 a mais e 100 a menos recusa antes de gravar o RENAVE, a nota ou chamar a NG (cenário 7)', async () => {
  const f = await fixture({ chave: true, categoria: 'ciclomotor' })
  user = f.user
  const net = network<Payload>()
  for (const [segundo, soma] of [[299.99, '799,99'], [300.01, '800,01'], [200, '700,00']] as const) {
    const pedido = { valores: { valor: 800, pagamentos: [pix(500), dinheiro(segundo)] } }
    const r = await actions.transmitirNfePropriaAction(f.motoId, RENAVE_COMPLETO_FATURAMENTO_DIRETO, transporte, null, null, null, pedido)
    assert.equal(erroDe(r), FRASE_DA_SOMA(soma), String(segundo))
  }
  assert.deepEqual([net.chamadas, (await notas(f)).length, (await registrosDoEnvio(f)).length], [0, 0, 0])
  assert.deepEqual(await rows(sql`select moto_id from motos_renave where moto_id = ${f.motoId}`), [])
})

test('#1037: valor ou pagamento inválido, lista vazia e forma desconhecida recusam, sem nota e sem envio (cenário 8)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const net = network<Payload>()
  const bloqueios: [unknown, string][] = [
    [{ valor: 0, pagamentos: [pix(800)] }, 'O valor da nota precisa ser maior que zero, com no máximo 2 casas'],
    [{ valor: -1, pagamentos: [pix(800)] }, 'O valor da nota precisa ser maior que zero, com no máximo 2 casas'],
    [{ valor: 0.001, pagamentos: [pix(800)] }, 'O valor da nota precisa ser maior que zero, com no máximo 2 casas'],
    [{ valor: '800', pagamentos: [pix(800)] }, 'O valor da nota precisa ser maior que zero, com no máximo 2 casas'],
    [{ valor: 800, pagamentos: [pix(900), dinheiro(-100)] }, 'Cada pagamento precisa ser maior que zero, com no máximo 2 casas'],
    [{ valor: 800, pagamentos: [pix(800), dinheiro(0)] }, 'Cada pagamento precisa ser maior que zero, com no máximo 2 casas'],
    [{ valor: 800, pagamentos: [] }, 'Informe ao menos uma forma de pagamento'],
    [{ valor: 800, pagamentos: [{ tipo: 'constructor', valor: 800 }] }, 'Forma de pagamento inválida'],
    ['800', 'Valor e pagamentos da nota inválidos'],
  ]
  for (const [valores, frase] of bloqueios) assert.equal(erroDe(await transmitir(f, { valores })), frase, JSON.stringify(valores))
  assert.deepEqual([net.chamadas, (await notas(f)).length, (await registrosDoEnvio(f)).length], [0, 0, 0])
})

test('#1037: campo a mais em `valores` e no pagamento não chega à nota nem à coluna (cenário 9)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, { valores: {
    valor: 800, lojaId: f.lojaId, vendaId: 'outra',
    pagamentos: [{ ...pix(500), descricao: 'forjada', operadora: 'x' }, { ...dinheiro(300), lojaId: 'outra' }],
  } })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(payloads[0].pedido.pagamento.formas, [{ tipo: 'PagamentoInstantaneoPix', valor: 500 }, { tipo: 'Dinheiro', valor: 300 }])
  assert.deepEqual(await colunasDaEdicao(f), [EDITADA])
})

test('#1037: na venda interna, a base do ICMS e o IBPT em reais saem sobre o valor da nota (cenário 11)', async () => {
  const f = await fixture({ chave: true, regra: { ibptFederal: '13.45', ibptEstadual: '18' } })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, { aliquotaIcms: '12', ...EDITADA })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(icmsDaNota(payloads[0]), { situacaoTributaria: '00', origem: 0, aliquota: 12, baseCalculo: 800 })
  assert.deepEqual(tributosDaNota(payloads[0]).ibpt,
    { percentualFederal: 13.45, valorFederal: 107.6, percentualEstadual: 18, valorEstadual: 144, percentualMunicipal: 0, valorMunicipal: 0, valorTotal: 251.6 })
})

test('#1037: outro estado, não contribuinte: as bases e os valores de DIFAL e FCP saem sobre o valor da nota (cenário 12)', async () => {
  const f = await fixture({ chave: true, uf: 'SP' })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, EDITADA, DIFAL)
  assert.equal(r.ok, true, JSON.stringify(r))
  const icms = icmsDaNota(payloads[0])
  assert.deepEqual(
    [icms.aliquota, icms.baseCalculo, icms.baseCalculoUFDestinoDifal, icms.valorUFDestinoDifal, icms.baseCalculoFundoCombatePobrezaDifal, icms.valorFCPDifal],
    [4, 800, 800, 112, 800, 16],
  )
})

test('#1037: IBS/CBS: o CST e a classificação ficam os da regra, e o item leva o valor da nota (cenário 13)', async () => {
  const f = await fixture({ chave: true, cstIbsCbs: '000' })
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, EDITADA)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual([payloads[0].itens[0].valorUnitario, payloads[0].itens[0].impostos.ibsCbs],
    [800, { situacaoTributaria: '000', classificacaoTributaria: '000001' }])
})

test('#1037: CNPJ sem regra fiscal: a tributação preenchida mais `valores` sai com os editados (cenário 14)', async () => {
  const f = await fixture(SEM_REGRA)
  user = f.user
  const { payloads } = network<Payload>()
  const r = await transmitir(f, { ...OK, ...EDITADA })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(valoresDaNota(payloads[0]), NA_NOTA_EDITADA)
  assert.deepEqual(alteracoesDe((await registrosDoEnvio(f))[0]).slice(-2), REGISTRO_DOS_VALORES)
})

for (const papel of ['aux_adm', 'admin_socio', 'admin_geral']) {
  test(`#1037: o registro do envio de ${papel} guarda o valor da venda, o da nota e quem emitiu (cenário 15)`, async () => {
    const f = await fixture({ chave: true })
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    network<Payload>()
    const r = await transmitir(f, { ...CINCO, ...EDITADA })
    assert.equal(r.ok, true, JSON.stringify(r))
    const registros = await registrosDoEnvio(f)
    assert.deepEqual(registros.map(x => [x.usuario_id, x.grupo_id, x.conta_id]), [[idDe(user), f.grupoId, f.contaId]])
    assert.deepEqual(registros[0].detalhe.alteracoes, [...DOS_CINCO, ...REGISTRO_DOS_VALORES])
  })
}

test('#1037: envio sem resposta, ou consulta que cai depois do envio: o valor diferente fica no registro; sem edição, o registro é o de hoje (cenário 15)', async () => {
  const net = network<Payload>()
  const doRegistro = async (f: Cenario) => (await registrosDoEnvio(f)).map(x => [x.usuario_id, x.detalhe.status, x.detalhe.alteracoes])

  const envio = await fixture({ chave: true })
  user = envio.user
  net.enviosCaidos = true
  assert.equal((await transmitir(envio, EDITADA)).ok, false)
  assert.deepEqual(await doRegistro(envio), [[idDe(user), 'Enviando', REGISTRO_DOS_VALORES]])

  const semEdicao = await fixture({ chave: true })
  user = semEdicao.user
  assert.equal((await transmitir(semEdicao)).ok, false)
  assert.deepEqual(await doRegistro(semEdicao), [])

  const consulta = await fixture({ chave: true })
  user = consulta.user
  net.enviosCaidos = false
  let enviada = false
  net.responder = (metodo, caminho) => {
    if (metodo === 'POST') enviada = true
    else if (enviada && caminho.includes('/nf-e/')) throw new TypeError('fetch failed')
    return undefined
  }
  assert.equal((await transmitir(consulta, EDITADA)).ok, false)
  assert.deepEqual(await doRegistro(consulta), [[idDe(user), 'Processando', REGISTRO_DOS_VALORES]])
})

test('#1037: a nota recusada reabre com o valor e as formas editados; a prévia traz os pagamentos da venda no tipo do MOVA (cenário 16)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  recusarNaNg(network<Payload>())
  assert.equal((await transmitir(f, { ncm: CINCO.ncm, ...EDITADA })).ok, false)
  assert.deepEqual(await colunasDaEdicao(f), [{ ncm: CINCO.ncm, ...EDITADA }])
  const previa = await previaOk(f)
  assert.deepEqual(previa.valoresAnteriores, OS_EDITADOS)
  assert.deepEqual(previa.tributacaoAnterior, SO_O_NCM_EDITADO)
  assert.deepEqual([previa.resumo?.valor, previa.resumo?.pagamentosDaVenda], [1000, [dinheiro(1000)]])
})

for (const via of ['"Salvar e reenviar"', '"Tentar de novo"']) {
  test(`#1037: ${via} leva o valor editado no mesmo id e na mesma linha (cenário 17)`, async () => {
    const f = await fixture({ chave: true })
    user = f.user
    const net = network<Payload>()
    recusarNaNg(net)
    assert.equal((await transmitir(f, EDITADA)).ok, false)
    const [antes] = await notas(f)
    aceitarNaNg(net)
    const r = via === '"Tentar de novo"'
      ? await transmitir(f, EDITADA)
      : await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, null, null, null, EDITADA)
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual([net.payloads[0].id, valoresDaNota(net.payloads[0])], [antes.id_externo, NA_NOTA_EDITADA])
    assert.deepEqual((await notas(f)).map(n => n.id), [antes.id])
  })
}

test('#1037: "Salvar e reenviar" com soma errada recusa e não grava a correção do comprador (cenário 18)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const net = network<Payload>()
  await recusar(f)
  const compradorAntes = await doComprador(f)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, { comprador: COMPRADOR_EM_SP }, null, undefined, null, DIFAL, null,
    { valores: { valor: 800, pagamentos: [pix(500)] } })
  assert.equal(erroDe(r), FRASE_DA_SOMA('500,00'))
  assert.deepEqual(await doComprador(f), compradorAntes)
  assert.deepEqual([net.chamadas, (await notas(f)).map(n => n.status)], [0, ['Negada']])
})

test('#1037: venda corrigida para 900 entre a recusa e o reenvio: a prévia mostra a venda de 900 e a nota segue a editada (cenário 19)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const net = network<Payload>()
  recusarNaNg(net)
  assert.equal((await transmitir(f, EDITADA)).ok, false)
  await db.execute(sql`update vendas set valor = 900, pagamentos = '[{"tipo":"dinheiro","valor":900}]'::jsonb where id = ${f.saleId}`)
  const previa = await previaOk(f)
  assert.deepEqual([previa.resumo?.valor, previa.resumo?.pagamentosDaVenda, previa.valoresAnteriores], [900, [dinheiro(900)], OS_EDITADOS])
  aceitarNaNg(net)
  assert.equal((await transmitir(f, { valores: previa.valoresAnteriores })).ok, true)
  assert.deepEqual(valoresDaNota(net.payloads[0]), NA_NOTA_EDITADA)
  assert.deepEqual(alteracoesDe((await registrosDoEnvio(f)).at(-1))[0], { campo: 'valor', de: '900', para: '800' })
})

test('#1037: reenviar sem `valores` volta ao valor da venda e limpa a coluna (cenário 20)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const net = network<Payload>()
  recusarNaNg(net)
  assert.equal((await transmitir(f, EDITADA)).ok, false)
  aceitarNaNg(net)
  assert.equal((await transmitir(f)).ok, true)
  assert.deepEqual(valoresDaNota(net.payloads[0]), NA_NOTA_DA_VENDA)
  assert.deepEqual(await colunasDaEdicao(f), [null])
})

for (const papel of ['aux_adm', 'vendedor']) {
  test(`#1037: valores guardados que a leitura não aceita são ignorados para ${papel}, com o motivo no log do servidor: a nota sai pela venda (cenário 21)`, async () => {
    const f = await fixture({ chave: true })
    user = f.user
    const net = network<Payload>()
    recusarNaNg(net)
    assert.equal((await transmitir(f, EDITADA)).ok, false)
    await db.execute(sql`update notas_fiscais_saida set tributacao_editada = '{"valores":{"valor":800,"pagamentos":[{"tipo":"pix","valor":1}]}}'::jsonb
      where venda_id = ${f.saleId}`)
    user = papel === 'aux_adm' ? f.user : await entrar(f, papel)
    const erros = mock.method(console, 'error', () => {})
    assert.equal((await previaOk(f)).valoresAnteriores, null)
    assert.equal(foiAoLog(erros.mock.calls.map(c => c.arguments), 'Os pagamentos somam'), true)
    aceitarNaNg(net)
    assert.equal((await transmitir(f)).ok, true)
    assert.deepEqual(valoresDaNota(net.payloads[0]), NA_NOTA_DA_VENDA)
  })
}

test('#1037: vendedor com `valores` forjados recebe a frase da administração no transmitir e no "Salvar e reenviar"; iguais à venda passam (cenário 22)', async () => {
  const f = await fixture({ chave: true })
  user = await entrar(f, 'vendedor')
  const net = network<Payload>()
  const forjados = [EDITADA, { valores: { valor: 1000, pagamentos: [pix(1000)] } }, { valores: { valor: 1, pagamentos: [] } }, { valores: 'x' }]
  for (const pedido of forjados) assert.equal(erroDe(await transmitir(f, pedido)), NEGOU_AO_VENDEDOR, JSON.stringify(pedido))
  assert.deepEqual([net.chamadas, (await notas(f)).length, (await registrosDoEnvio(f)).length], [0, 0, 0])
  await recusar(f)
  const r = await actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, null, null, null, EDITADA)
  assert.equal(erroDe(r), NEGOU_AO_VENDEDOR)
  assert.deepEqual([net.chamadas, (await notas(f)).map(n => n.status)], [0, ['Negada']])
  assert.equal((await transmitir(f, IGUAIS_A_VENDA)).ok, true)
  assert.deepEqual(valoresDaNota(net.payloads[0]), NA_NOTA_DA_VENDA)
})

for (const via of ['"Salvar e reenviar"', '"Tentar de novo"']) {
  for (const [como, pedido] of [['sem `valores`', undefined], ['com os mesmos `valores`', EDITADA]] as const) {
    test(`#1037: o vendedor reenvia por ${via}, ${como}, a recusa editada pela administração: a nota leva os editados (cenário 23)`, async () => {
      const f = await fixture({ chave: true })
      user = f.user
      const net = network<Payload>()
      recusarNaNg(net)
      assert.equal((await transmitir(f, EDITADA)).ok, false)
      user = await entrar(f, 'vendedor')
      const reenviar = (t: unknown) => via === '"Tentar de novo"'
        ? transmitir(f, t)
        : actions.corrigirEReenviarNfAction(f.motoId, {}, null, undefined, null, null, null, t)
      // Com a edição guardada, o valor da venda é que difere do que a nota levaria.
      assert.equal(erroDe(await reenviar(IGUAIS_A_VENDA)), NEGOU_AO_VENDEDOR)
      aceitarNaNg(net)
      const r = await reenviar(pedido)
      assert.equal(r.ok, true, JSON.stringify(r))
      assert.deepEqual(valoresDaNota(net.payloads[0]), NA_NOTA_EDITADA)
      const ultimo = (await registrosDoEnvio(f)).at(-1)
      assert.deepEqual([ultimo?.usuario_id, alteracoesDe(ultimo)], [idDe(user), REGISTRO_DOS_VALORES])
    })
  }
}

test('#1037: Conta B com `valores` na moto da Conta A recebe a mesma resposta de moto inexistente, e nada muda na A (cenário 24)', async () => {
  const a = await fixture({ chave: true })
  const b = await fixture({ chave: true })
  await semearCaixaEComissao(a)
  const net = network<Payload>()
  const antes = await vendaECaixa(a)
  user = b.user
  for (const motoId of [a.motoId, randomUUID()]) {
    assert.equal(erroDe(await actions.transmitirNfePropriaAction(motoId, null, undefined, null, null, null, EDITADA)), SEM_VENDA)
    assert.equal(erroDe(await actions.corrigirEReenviarNfAction(motoId, {}, null, undefined, null, null, null, EDITADA)), SEM_VENDA)
  }
  assert.deepEqual([net.chamadas, (await notas(a)).length], [0, 0])
  assert.deepEqual(await vendaECaixa(a), antes)
})

test('#1037, #552: a chave que vale é a do grupo que emite: ligada só nele, aceita os `valores`; só na loja, recusa (cenário 25)', async () => {
  const comprada = async (chaveNaLoja: boolean, chaveNoEmissor: boolean) => {
    const f = await fixture({ chave: chaveNaLoja })
    const entrada = await outroGrupo(f.contaId, { chave: chaveNoEmissor })
    await db.execute(sql`update contas set transferencia_entre_grupos = true where id = ${f.contaId}`)
    await db.execute(sql`update motos set grupo_entrada_id = ${entrada.grupoId}, cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${entrada.grupoId}) where id = ${f.motoId}`)
    return f
  }
  const net = network<Payload>()
  const noEmissor = await comprada(false, true)
  user = noEmissor.user
  const r = await transmitir(noEmissor, EDITADA)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(valoresDaNota(net.payloads[0]), NA_NOTA_EDITADA)
  const naLoja = await comprada(true, false)
  user = naLoja.user
  assert.equal(erroDe(await transmitir(naLoja, EDITADA)), MENSAGEM_LIBERACAO_DESLIGADA)
  assert.deepEqual([net.payloads.length, (await notas(naLoja)).length], [1, 0])
})

test('#1037: nota viva em produção: `valores` não geram segundo envio; a action acompanha a que existe (cenário 26)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  await db.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${f.grupoId}`)
  const [{ numero }] = await rows<{ numero: number }>(sql`select numero from vendas where id = ${f.saleId}`)
  await db.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, payload)
    values (${f.saleId}, ${numero}, ${f.grupoId}, ${idExternoNfe(numero, 1, 'Producao')}, 'Producao', 'Processando', '{}'::jsonb)`)
  const net = network<Payload>()
  net.achaTudo = true
  await comDeployDeProducao(async () => {
    const r = await transmitir(f, EDITADA)
    assert.equal(r.ok, true, JSON.stringify(r))
  })
  assert.deepEqual([net.payloads.length, (await notas(f)).length], [0, 1])
})

test('#1037: a devolução de uma nota editada parte do valor da nota, não do da venda (cenário 27)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  assert.equal((await transmitir(f, { aliquotaIcms: '12', ...EDITADA })).ok, true)
  const [{ id: notaId }] = await notas(f)
  await db.execute(sql`update notas_fiscais_saida set chave = ${'3'.repeat(44)} where id = ${notaId}`)
  const previa = await devolucao.previsualizarDevolucaoAction(notaId)
  assert.ok(previa.ok, JSON.stringify(previa))
  assert.deepEqual([previa.original.valor, previa.campos.baseIcms], [800, '800'])
  const r = await devolucao.transmitirDevolucaoAction(notaId, 'Cliente devolveu a moto', { ...previa.campos, cfop: '1202' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual([payloads[1].itens[0].valorUnitario, icmsDaNota(payloads[1]).baseCalculo], [800, 800])
})

test('#1037: nota editada e cancelada: a próxima começa pelo valor da venda (cenário 28)', async () => {
  const f = await fixture({ chave: true })
  user = f.user
  const { payloads } = network<Payload>()
  assert.equal((await transmitir(f, EDITADA)).ok, true)
  await db.execute(sql`update notas_fiscais_saida set status = 'Cancelada' where venda_id = ${f.saleId}`)
  const previa = await previaOk(f)
  assert.deepEqual([previa.valoresAnteriores, previa.resumo?.valor], [null, 1000])
  assert.equal((await transmitir(f)).ok, true)
  assert.deepEqual(valoresDaNota(payloads[1]), NA_NOTA_DA_VENDA)
})

test('#1037: mecânico não emite, com `valores` ou sem: frase de permissão, sem nota e sem envio', async () => {
  const f = await fixture({ chave: true })
  user = await entrar(f, 'mecanico')
  const net = network<Payload>()
  for (const pedido of [EDITADA, undefined]) assert.equal(erroDe(await transmitir(f, pedido)), 'Sem permissão para emitir NF de saída')
  assert.deepEqual([net.chamadas, (await notas(f)).length], [0, 0])
})

// Teste de banco: salvar as taxas e o preço da Precificação grava só os campos do formulário, na LOJA escolhida (#882) e só se ela
// for do grupo ativo e da Conta. O custo do PIX segue no grupo (#89). Inclui a entrada mínima da reserva por loja (#283).
// Roda no Postgres descartável do CI. Local: `npm run test:db:local`.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { colocarNoFluxo, comChaveDoOpenFinance } from '@/test/open-finance-sync-semente'
import { semearCd, semearContaBase, semearGrupo, semearLoja, semearUsuario } from '@/test/semear-conta'
import type { TaxasPayload } from './actions'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
// Chave de teste para cifrar a URL do mcp.ai gravada no grupo (`grupoNoFluxoPorConta` só olha se ela existe).
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

let sessao: Record<string, unknown> = {}
let grupoNoCookie: string | null = null
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', {
    namedExports: { cookies: async () => ({ get: (n: string) => (n === 'grupoAtivo' && grupoNoCookie ? { value: grupoNoCookie } : undefined) }) },
  }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let salvarTaxasAction: typeof import('./actions')['salvarTaxasAction']
let salvarEntradaMinimaReservaAction: typeof import('./actions')['salvarEntradaMinimaReservaAction']
let salvarPadraoSimuladorAction: typeof import('./actions')['salvarPadraoSimuladorAction']
let acoesDePreco: Pick<typeof import('./actions'), 'salvarPrecoAction' | 'toggleAtivoAction' | 'excluirModeloAction' | 'previaImportacaoAction' | 'importarPrecosAction'>
const MODELO = 'PT924MODELO'
const s = { modeloId: '', contaA: '', grupoA: '', contaB: '', grupoB: '', lojaA: '', lojaA2: '', lojaB: '', socioB: '', redeId: '', grupoA2: '', lojaDoGrupoA2: '', cdA: '', lojaFechadaA: '' }

const TAXAS_B: TaxasPayload = {
  taxasCartao: { '1': 3 }, taxasDebito: { '1': 1 }, taxasLink: {}, taxasFinanciamento: {},
  freteValorKm: '5.00', freteKmGratis: 10, freteValorFixo: '0.00', imposto: '0.0800', custoPixTaxa: '0.005000',
}
const ENVIO: TaxasPayload = {
  taxasCartao: { '1': 9.9 }, taxasDebito: { '1': 9.9 }, taxasLink: { '1': 9.9 }, taxasFinanciamento: { '12': 9.9 },
  freteValorKm: '9.99', freteKmGratis: 99, freteValorFixo: '99.00', imposto: '0.9900', custoPixTaxa: '0.002000',
}

const taxasDaLoja = async (lojaId: string) => (await execRows(sql`
  select taxas_cartao, taxas_debito, taxas_link, taxas_financiamento, frete_valor_km, frete_km_gratis,
    frete_valor_fixo, imposto, padrao_simulador, atualizado_em > now() - interval '1 hour' as atualizada_agora
  from configuracao_taxas_loja where loja_id = ${lojaId}`))[0]
const custoPixDoGrupo = async (grupoId: string) => (await execRows(sql`select custo_pix_taxa from configuracao_taxas where grupo_id = ${grupoId}`))[0]?.custo_pix_taxa

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  const acoes = await import('./actions')
  ;({ salvarTaxasAction, salvarEntradaMinimaReservaAction, salvarPadraoSimuladorAction } = acoes)
  acoesDePreco = acoes
  // A action usa o db global: a semente é gravada e apagada no after.
  const a = await semearContaBase(db, { prefixo: 'PT924', nome: 'A', cnpj: '00000000092401' })
  const b = await semearContaBase(db, { prefixo: 'PT924', nome: 'B', cnpj: '00000000092402' })
  const lojaA2 = await semearLoja(db, a.grupoId, 'PT924 A segunda loja')
  // Outro grupo da MESMA Conta A: o sócio opera o grupo A e não pode gravar na loja deste.
  const grupoDeA2 = await semearGrupo(db, a.contaId, { prefixo: 'PT924', nome: 'A2', cnpj: '00000000092403' })
  const socioA = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const socioB = await semearUsuario(db, b, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  // admin_rede da Conta A: sem liberação nenhuma até o teste liberar o grupo da Conta B.
  const redeId = await semearUsuario(db, a, { papel: 'admin_rede', rotulo: 'rede', comGrupo: true, comConta: true })
  // Para o pedido forjado: o CD e uma loja desativada do próprio grupo A.
  const cdA = await semearCd(db, a.grupoId, 'PT924 A CD')
  const lojaFechadaA = await semearLoja(db, a.grupoId, 'PT924 A fechada')
  await db.execute(sql`update lojas set ativa = false where id = ${lojaFechadaA}`)
  Object.assign(s, { contaA: a.contaId, grupoA: a.grupoId, contaB: b.contaId, grupoB: b.grupoId, lojaA: a.lojaId, lojaA2, lojaB: b.lojaId, socioB, redeId, grupoA2: grupoDeA2.grupoId, lojaDoGrupoA2: grupoDeA2.lojaId, cdA, lojaFechadaA })
  sessao = { id: socioA, papel: 'admin_socio', lojaId: null, gruposAcesso: [a.grupoId], contaId: a.contaId, grupoLiberado: null }
  // Modelo de plataforma que a Conta A (sem marca marcada) enxerga no catálogo: o preço do modelo só grava para modelo do catálogo.
  s.modeloId = (await execRows(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('PT924', ${MODELO}, 'autopropelido', '1000', '', '') returning id`))[0].id
  await db.execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${b.grupoId}, ${TAXAS_B.custoPixTaxa})`)
  await semearTaxasDaLoja(b.lojaId, TAXAS_B)
})

const semearTaxasDaLoja = (lojaId: string, t: TaxasPayload) => db.execute(sql`
  insert into configuracao_taxas_loja (loja_id, taxas_cartao, taxas_debito, taxas_link, taxas_financiamento, frete_valor_km, frete_km_gratis, frete_valor_fixo, imposto)
  values (${lojaId}, ${JSON.stringify(t.taxasCartao)}::jsonb, ${JSON.stringify(t.taxasDebito)}::jsonb, ${JSON.stringify(t.taxasLink)}::jsonb,
    ${JSON.stringify(t.taxasFinanciamento)}::jsonb, ${t.freteValorKm}, ${t.freteKmGratis}, ${t.freteValorFixo}, ${t.imposto})
  on conflict (loja_id) do update set taxas_cartao = excluded.taxas_cartao, taxas_debito = excluded.taxas_debito, taxas_link = excluded.taxas_link,
    taxas_financiamento = excluded.taxas_financiamento, frete_valor_km = excluded.frete_valor_km, frete_km_gratis = excluded.frete_km_gratis,
    frete_valor_fixo = excluded.frete_valor_fixo, imposto = excluded.imposto, padrao_simulador = 'taxas'`)

after(async () => {
  // Só o que a semente chegou a criar: um before que falhou no meio não esconde o erro dele.
  const grupos = sql.param([s.grupoA, s.grupoB, s.grupoA2].filter(Boolean))
  const contas = sql.param([s.contaA, s.contaB].filter(Boolean))
  try {
    await db.execute(sql`delete from configuracao_taxas_loja where loja_id in (select id from lojas where grupo_id = any(${grupos}::uuid[]))`)
    await db.execute(sql`delete from configuracao_taxas where grupo_id = any(${grupos}::uuid[])`)
    await db.execute(sql`delete from grupos_liberados where grupo_id = any(${grupos}::uuid[])`)
    await db.execute(sql`delete from usuarios where email like '%-pt924-%'`)
    await db.execute(sql`delete from lojas where grupo_id = any(${grupos}::uuid[])`)
    await db.execute(sql`delete from modelos where modelo = ${MODELO}`)
    await db.execute(sql`delete from grupos where id = any(${grupos}::uuid[])`)
    await db.execute(sql`delete from contas where id = any(${contas}::uuid[])`)
  } finally {
    for (const m of mocks) m.restore()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

const comoNoBanco = (t: TaxasPayload) => ({
  taxas_cartao: t.taxasCartao, taxas_debito: t.taxasDebito, taxas_link: t.taxasLink, taxas_financiamento: t.taxasFinanciamento,
  frete_valor_km: t.freteValorKm, frete_km_gratis: t.freteKmGratis, frete_valor_fixo: t.freteValorFixo, imposto: t.imposto,
  padrao_simulador: 'taxas',
  atualizada_agora: true,
})
const LOJA_NAO_ENCONTRADA = { ok: false, erro: 'Loja não encontrada' }
const SEM_PERMISSAO = { ok: false, erro: 'Sem permissão' }
const sessaoDoSocioA = () => ({ id: randomUUID(), papel: 'admin_socio', lojaId: null, gruposAcesso: [s.grupoA], contaId: s.contaA, grupoLiberado: null })

/** Loja A com ENVIO e loja A2 com o 2º conjunto: o teste enxerga qual das duas mudou. */
const OUTRAS_TAXAS: TaxasPayload = {
  taxasCartao: { '12': 4 }, taxasDebito: { '1': 2 }, taxasLink: { '1': 3 }, taxasFinanciamento: {},
  freteValorKm: '1.50', freteKmGratis: 20, freteValorFixo: '10.00', imposto: '0.0300', custoPixTaxa: '0.001000',
}
async function partirDasTaxas() {
  await semearTaxasDaLoja(s.lojaA, OUTRAS_TAXAS)
  await semearTaxasDaLoja(s.lojaA2, OUTRAS_TAXAS)
  await db.execute(sql`delete from configuracao_taxas where grupo_id = ${s.grupoA}`)
  await db.execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${s.grupoA}, ${OUTRAS_TAXAS.custoPixTaxa})`)
  sessao = sessaoDoSocioA()
}
const naoMudou = async () => {
  assert.deepEqual(await taxasDaLoja(s.lojaA), comoNoBanco(OUTRAS_TAXAS))
  assert.deepEqual(await taxasDaLoja(s.lojaA2), comoNoBanco(OUTRAS_TAXAS))
  assert.deepEqual(await taxasDaLoja(s.lojaB), comoNoBanco(TAXAS_B))
  assert.equal(await custoPixDoGrupo(s.grupoA), '0.001000')
  assert.equal(await custoPixDoGrupo(s.grupoB), TAXAS_B.custoPixTaxa)
}

test('as taxas são gravadas só na loja escolhida: a outra loja do grupo e a loja de outra Conta ficam como estavam', async () => {
  await partirDasTaxas()
  assert.equal((await salvarTaxasAction(s.lojaA, ENVIO)).ok, true)
  assert.deepEqual(await taxasDaLoja(s.lojaA), comoNoBanco(ENVIO))
  assert.deepEqual(await taxasDaLoja(s.lojaA2), comoNoBanco(OUTRAS_TAXAS))
  assert.deepEqual(await taxasDaLoja(s.lojaB), comoNoBanco(TAXAS_B))
})

test('o custo do PIX salvo pela loja 1 muda o do grupo; as taxas da loja 2 não mudam', async () => {
  await partirDasTaxas()
  await salvarTaxasAction(s.lojaA, ENVIO)
  assert.equal(await custoPixDoGrupo(s.grupoA), ENVIO.custoPixTaxa)
  assert.equal(await custoPixDoGrupo(s.grupoB), TAXAS_B.custoPixTaxa)
  assert.deepEqual(await taxasDaLoja(s.lojaA2), comoNoBanco(OUTRAS_TAXAS))
})

test('campos a mais no pedido (grupo, loja, padrão, data) não gravam nada além dos campos do formulário', async () => {
  await partirDasTaxas()
  const comCamposAMais = { ...ENVIO, grupoId: s.grupoB, lojaId: s.lojaB, padraoSimulador: 'avista_12x', atualizadoEm: new Date('2020-01-01') }
  await salvarTaxasAction(s.lojaA, comCamposAMais as TaxasPayload)
  assert.deepEqual(await taxasDaLoja(s.lojaA), comoNoBanco(ENVIO))
  assert.deepEqual(await taxasDaLoja(s.lojaB), comoNoBanco(TAXAS_B))
  assert.equal(await custoPixDoGrupo(s.grupoB), TAXAS_B.custoPixTaxa)
})

test('salvar de novo atualiza a mesma linha da loja, e o custo do PIX a do grupo', async () => {
  await partirDasTaxas()
  const outra: TaxasPayload = { ...ENVIO, imposto: '0.0500', freteKmGratis: 30 }
  await salvarTaxasAction(s.lojaA, ENVIO)
  await salvarTaxasAction(s.lojaA, outra)
  assert.deepEqual(await taxasDaLoja(s.lojaA), comoNoBanco(outra))
  const [{ n }] = await execRows(sql`select count(*)::int n from configuracao_taxas_loja where loja_id = ${s.lojaA}`)
  const [{ g }] = await execRows(sql`select count(*)::int g from configuracao_taxas where grupo_id = ${s.grupoA}`)
  assert.deepEqual({ n, g }, { n: 1, g: 1 })
})

test('loja sem linha de taxas: o 1º salvar cria a linha da loja', async () => {
  await partirDasTaxas()
  await db.execute(sql`delete from configuracao_taxas_loja where loja_id = ${s.lojaA2}`)
  assert.equal((await salvarTaxasAction(s.lojaA2, ENVIO)).ok, true)
  assert.deepEqual(await taxasDaLoja(s.lojaA2), comoNoBanco(ENVIO))
  assert.deepEqual(await taxasDaLoja(s.lojaA), comoNoBanco(OUTRAS_TAXAS))
})

test('custo do PIX fora da faixa: recusa com a frase e nem a loja nem o grupo mudam', async () => {
  await partirDasTaxas()
  const recusa = await salvarTaxasAction(s.lojaA, { ...ENVIO, imposto: '0.0100', custoPixTaxa: '1' })
  assert.deepEqual(recusa, { ok: false, erro: 'O custo do PIX precisa ser de 0 até menos de 100%' })
  await naoMudou()
})

test('pedido forjado nas taxas: loja de outra Conta, de outro grupo da Conta, CD, desativada, inexistente e lixo recebem a mesma frase e nada muda', async () => {
  await partirDasTaxas()
  const forjadas = [s.lojaB, s.lojaDoGrupoA2, s.cdA, s.lojaFechadaA, randomUUID(), 'nao-e-uuid', '', null, undefined, { id: s.lojaA }]
  for (const loja of forjadas) {
    assert.deepEqual(await salvarTaxasAction(loja as string, ENVIO), LOJA_NAO_ENCONTRADA, String(loja))
  }
  await naoMudou()
  assert.equal(await taxasDaLoja(s.cdA), undefined)
  assert.equal(await taxasDaLoja(s.lojaFechadaA), undefined)
  assert.equal(await taxasDaLoja(s.lojaDoGrupoA2), undefined)
})

test('padrão do Simulador: grava só na loja escolhida e só o padrão; o resto da linha fica como estava', async () => {
  await partirDasTaxas()
  assert.equal((await salvarPadraoSimuladorAction(s.lojaA, 'avista_12x')).ok, true)
  assert.deepEqual(await taxasDaLoja(s.lojaA), { ...comoNoBanco(OUTRAS_TAXAS), padrao_simulador: 'avista_12x' })
  assert.deepEqual(await taxasDaLoja(s.lojaA2), comoNoBanco(OUTRAS_TAXAS))
  assert.deepEqual(await taxasDaLoja(s.lojaB), comoNoBanco(TAXAS_B))
  assert.deepEqual(await salvarPadraoSimuladorAction(s.lojaA, 'qualquer'), { ok: false, erro: 'Padrão inválido' })
})

test('pedido forjado no padrão do Simulador: a loja de fora recebe "Loja não encontrada" e a linha dela não muda', async () => {
  await partirDasTaxas()
  for (const loja of [s.lojaB, s.lojaDoGrupoA2, s.cdA, s.lojaFechadaA, randomUUID(), 'nao-e-uuid']) {
    assert.deepEqual(await salvarPadraoSimuladorAction(loja, 'avista_12x'), LOJA_NAO_ENCONTRADA, loja)
  }
  await naoMudou()
  assert.equal(await taxasDaLoja(s.cdA), undefined)
})

test('aux_adm, vendedor e mecânico são recusados nas duas ações e nada é gravado', async () => {
  await partirDasTaxas()
  for (const papel of ['aux_adm', 'vendedor', 'mecanico']) {
    sessao = { id: randomUUID(), papel, lojaId: s.lojaA, gruposAcesso: [], contaId: s.contaA, grupoLiberado: null }
    assert.deepEqual(await salvarTaxasAction(s.lojaA, ENVIO), SEM_PERMISSAO, papel)
    assert.deepEqual(await salvarPadraoSimuladorAction(s.lojaA, 'avista_12x'), SEM_PERMISSAO, papel)
  }
  await naoMudou()
})

test('admin_geral grava a loja do grupo que está operando, e não a de outra Conta', async () => {
  await partirDasTaxas()
  sessao = { id: randomUUID(), papel: 'admin_geral', lojaId: null, gruposAcesso: [], contaId: null, grupoLiberado: null }
  grupoNoCookie = s.grupoA
  try {
    assert.equal((await salvarTaxasAction(s.lojaA, ENVIO)).ok, true)
    assert.deepEqual(await salvarTaxasAction(s.lojaB, ENVIO), LOJA_NAO_ENCONTRADA)
  } finally { grupoNoCookie = null }
  assert.deepEqual(await taxasDaLoja(s.lojaA), comoNoBanco(ENVIO))
  assert.deepEqual(await taxasDaLoja(s.lojaB), comoNoBanco(TAXAS_B))
})

// ─── Custo do PIX por conta (#634, PR10a): no grupo no fluxo por conta o custo é de cada conta e o Salvar não grava o do grupo ───

const FRASE_POR_CONTA = 'O custo do PIX agora é por conta, na página do Open Finance do grupo, em Admin > Grupos.'
// O pedido da tela no grupo no fluxo: o campo do custo do PIX nem vai.
const { custoPixTaxa: _custoDoGrupo, ...ENVIO_SEM_CUSTO } = ENVIO
// Tira o grupo do fluxo de novo: a conversão e a URL ficam gravadas no grupo e valeriam para os testes que vêm depois.
const sairDoFluxo = (grupoId: string) => db.execute(sql`with c as (delete from open_finance_conversoes where grupo_id = ${grupoId}) update grupos set mcpai_endpoint_url = null where id = ${grupoId}`)

test('no fluxo por conta: salvar as taxas grava a loja e deixa o custo do PIX do grupo como estava', () => comChaveDoOpenFinance(db, async () => {
  await partirDasTaxas()
  await colocarNoFluxo(db, { grupoId: s.grupoA })
  try {
    assert.equal((await salvarTaxasAction(s.lojaA, ENVIO_SEM_CUSTO)).ok, true)
    assert.deepEqual(await taxasDaLoja(s.lojaA), comoNoBanco(ENVIO))
    assert.deepEqual(await taxasDaLoja(s.lojaA2), comoNoBanco(OUTRAS_TAXAS))
    assert.equal(await custoPixDoGrupo(s.grupoA), '0.001000')
    assert.equal(await custoPixDoGrupo(s.grupoB), TAXAS_B.custoPixTaxa)
  } finally { await sairDoFluxo(s.grupoA) }
}))

test('no fluxo por conta: pedido forjado com o custo do PIX do grupo (válido, fora da faixa ou lixo) recebe a frase e nem a loja nem o grupo mudam', () => comChaveDoOpenFinance(db, async () => {
  await partirDasTaxas()
  await colocarNoFluxo(db, { grupoId: s.grupoA })
  try {
    for (const custo of ['0.002000', '0', '1', 'abc', '', null, 0.002]) {
      const recusa = await salvarTaxasAction(s.lojaA, { ...ENVIO, custoPixTaxa: custo } as unknown as TaxasPayload)
      assert.deepEqual(recusa, { ok: false, erro: FRASE_POR_CONTA }, String(custo))
    }
    await naoMudou()
  } finally { await sairDoFluxo(s.grupoA) }
}))

test('fora do fluxo, tirando cada um dos três cantos (chave, conversão, URL): o custo do grupo grava como hoje', async () => {
  for (const tira of ['chave', 'conversao', 'url'] as const) {
    await comChaveDoOpenFinance(db, async () => {
      await partirDasTaxas()
      await colocarNoFluxo(db, { grupoId: s.grupoA }, tira)
      try {
        assert.equal((await salvarTaxasAction(s.lojaA, ENVIO)).ok, true, tira)
        assert.deepEqual(await taxasDaLoja(s.lojaA), comoNoBanco(ENVIO), tira)
        assert.equal(await custoPixDoGrupo(s.grupoA), ENVIO.custoPixTaxa, tira)
      } finally { await sairDoFluxo(s.grupoA) }
    })
  }
})

test('fora do fluxo, pedido sem o custo do PIX (tela aberta antes de a chave desligar): grava as taxas e o custo do grupo não muda', async () => {
  await partirDasTaxas()
  assert.equal((await salvarTaxasAction(s.lojaA, ENVIO_SEM_CUSTO)).ok, true)
  assert.deepEqual(await taxasDaLoja(s.lojaA), comoNoBanco(ENVIO))
  assert.equal(await custoPixDoGrupo(s.grupoA), '0.001000')
  await db.execute(sql`delete from configuracao_taxas where grupo_id = ${s.grupoA}`)
  assert.equal((await salvarTaxasAction(s.lojaA, ENVIO_SEM_CUSTO)).ok, true)
  assert.equal(await custoPixDoGrupo(s.grupoA), undefined, 'sem custo no pedido não nasce linha do grupo')
})

test('o grupo da Conta B no fluxo não muda o da Conta A: cada um salva do seu jeito e a linha do outro fica como estava', () => comChaveDoOpenFinance(db, async () => {
  await partirDasTaxas()
  await colocarNoFluxo(db, { grupoId: s.grupoB })
  try {
    assert.equal((await salvarTaxasAction(s.lojaA, ENVIO)).ok, true)
    assert.equal(await custoPixDoGrupo(s.grupoA), ENVIO.custoPixTaxa)
    assert.equal(await custoPixDoGrupo(s.grupoB), TAXAS_B.custoPixTaxa)
    sessao = { id: s.socioB, papel: 'admin_socio', lojaId: null, gruposAcesso: [s.grupoB], contaId: s.contaB, grupoLiberado: null }
    assert.deepEqual(await salvarTaxasAction(s.lojaB, { ...TAXAS_B, imposto: '0.0100' }), { ok: false, erro: FRASE_POR_CONTA })
    assert.deepEqual(await taxasDaLoja(s.lojaB), comoNoBanco(TAXAS_B))
    assert.equal((await salvarTaxasAction(s.lojaB, { ...ENVIO_SEM_CUSTO, imposto: '0.0100' })).ok, true)
    assert.equal((await taxasDaLoja(s.lojaB)).imposto, '0.0100')
    assert.equal(await custoPixDoGrupo(s.grupoB), TAXAS_B.custoPixTaxa)
    assert.equal(await custoPixDoGrupo(s.grupoA), ENVIO.custoPixTaxa)
  } finally {
    await sairDoFluxo(s.grupoB)
    await semearTaxasDaLoja(s.lojaB, TAXAS_B)
  }
}))

// ─── Preço por loja (#882): as 5 ações do preço, no mesmo molde das taxas ───────────────────────────────────

const AVULSO = 'PT924AVULSO'
const precosDaLoja = async (lojaId: string) => (await execRows(sql`
  select id, nome, valor_minimo, custo, valor_12x, ativo from precificacao_loja where loja_id = ${lojaId} order by nome`))
const precoDe = async (lojaId: string, nome: string) => (await precosDaLoja(lojaId)).find(p => p.nome === nome)
const semearPreco = async (lojaId: string, nome: string, minimo: string, custo: string | null = null): Promise<string> => (await execRows(sql`
  insert into precificacao_loja (loja_id, nome, valor_minimo, custo) values (${lojaId}, ${nome}, ${minimo}, ${custo}) returning id`))[0].id

/** A: modelo a 10.000 e um preço avulso (sem modelo no catálogo); A2 a 20.000; B a 30.000. Cada loja com valores que o teste enxerga. */
async function partirDosPrecos() {
  for (const loja of [s.lojaA, s.lojaA2, s.lojaB, s.lojaDoGrupoA2]) await db.execute(sql`delete from precificacao_loja where loja_id = ${loja}`)
  const ids = {
    a: await semearPreco(s.lojaA, MODELO, '10000.00', '8000.00'),
    avulsoA: await semearPreco(s.lojaA, AVULSO, '500.00'),
    a2: await semearPreco(s.lojaA2, MODELO, '20000.00', '9000.00'),
    b: await semearPreco(s.lojaB, MODELO, '30000.00', '7000.00'),
  }
  sessao = sessaoDoSocioA()
  return ids
}
const intactos = async () => {
  assert.deepEqual((await precosDaLoja(s.lojaA2)).map(p => [p.nome, p.valor_minimo, p.custo, p.ativo]), [[MODELO, '20000.00', '9000.00', true]])
  assert.deepEqual((await precosDaLoja(s.lojaB)).map(p => [p.nome, p.valor_minimo, p.custo, p.ativo]), [[MODELO, '30000.00', '7000.00', true]])
}
const PRECO_NAO_ENCONTRADO = { ok: false, erro: 'Preço não encontrado' }
const PLANILHA = [['MODELO', 'PIX', '12X'], [MODELO, 15000, 1]]

test('o preço do modelo é gravado só na loja escolhida: a outra loja do grupo e a de outra Conta ficam como estavam', async () => {
  const ids = await partirDosPrecos()
  const r = await acoesDePreco.salvarPrecoAction(s.lojaA, { precId: ids.a, nome: MODELO, valorMinimo: '11000', custo: '8500' })
  assert.equal(r.ok, true)
  assert.deepEqual((await precoDe(s.lojaA, MODELO))!.valor_minimo, '11000.00')
  assert.equal((await precoDe(s.lojaA, MODELO))!.custo, '8500.00')
  await intactos()
})

test('modelo ainda sem preço na loja: o 1º salvar cria a linha só dela', async () => {
  await partirDosPrecos()
  await db.execute(sql`delete from precificacao_loja where loja_id = ${s.lojaA} and nome = ${MODELO}`)
  assert.equal((await acoesDePreco.salvarPrecoAction(s.lojaA, { precId: null, nome: MODELO.toLowerCase(), valorMinimo: '12000' })).ok, true)
  assert.deepEqual((await precosDaLoja(s.lojaA)).filter(p => p.nome === MODELO).map(p => p.valor_minimo), ['12000.00'])
  await intactos()
})

test('ativar e desativar mexem só na linha da loja escolhida', async () => {
  const ids = await partirDosPrecos()
  assert.equal((await acoesDePreco.toggleAtivoAction(s.lojaA, ids.a, false)).ok, true)
  assert.equal((await precoDe(s.lojaA, MODELO))!.ativo, false)
  assert.equal((await precoDe(s.lojaA, AVULSO))!.ativo, true)
  await intactos()
  assert.equal((await acoesDePreco.toggleAtivoAction(s.lojaA, ids.a, true)).ok, true)
  assert.equal((await precoDe(s.lojaA, MODELO))!.ativo, true)
})

test('excluir apaga só a linha da loja escolhida', async () => {
  const ids = await partirDosPrecos()
  assert.equal((await acoesDePreco.excluirModeloAction(s.lojaA, ids.avulsoA)).ok, true)
  assert.deepEqual((await precosDaLoja(s.lojaA)).map(p => p.nome), [MODELO])
  await intactos()
})

test('a planilha troca o preço só da loja escolhida, e a prévia mostra o preço dela', async () => {
  await partirDosPrecos()
  const previa = await acoesDePreco.previaImportacaoAction(s.lojaA, PLANILHA)
  assert.equal(previa.ok, true)
  if (!previa.ok) return
  assert.deepEqual(previa.linhas.map(l => [l.nome, l.precoAtual, l.precoNovo]), [[MODELO, '10000.00', '15000.00']])
  const r = await acoesDePreco.importarPrecosAction(s.lojaA, PLANILHA, [s.modeloId])
  assert.deepEqual(r, { ok: true, gravados: 1 })
  assert.equal((await precoDe(s.lojaA, MODELO))!.valor_minimo, '15000.00')
  await intactos()
})

const FORJADAS = () => [s.lojaB, s.lojaDoGrupoA2, s.cdA, s.lojaFechadaA, randomUUID(), 'nao-e-uuid', '', null, undefined, { id: s.lojaA }]

test('pedido forjado nas 5 ações do preço: loja de outra Conta, de outro grupo, CD, desativada, inexistente e lixo recebem a mesma frase e nada muda', async () => {
  const ids = await partirDosPrecos()
  const antesDeA = await precosDaLoja(s.lojaA)
  for (const loja of FORJADAS() as string[]) {
    const quem = String(loja)
    assert.deepEqual(await acoesDePreco.salvarPrecoAction(loja, { precId: ids.a, nome: MODELO, valorMinimo: '1' }), LOJA_NAO_ENCONTRADA, quem)
    assert.deepEqual(await acoesDePreco.toggleAtivoAction(loja, ids.b, false), LOJA_NAO_ENCONTRADA, quem)
    assert.deepEqual(await acoesDePreco.excluirModeloAction(loja, ids.b), LOJA_NAO_ENCONTRADA, quem)
    assert.deepEqual(await acoesDePreco.previaImportacaoAction(loja, PLANILHA), LOJA_NAO_ENCONTRADA, quem)
    assert.deepEqual(await acoesDePreco.importarPrecosAction(loja, PLANILHA, [s.modeloId]), LOJA_NAO_ENCONTRADA, quem)
  }
  assert.deepEqual(await precosDaLoja(s.lojaA), antesDeA)
  await intactos()
  for (const loja of [s.cdA, s.lojaFechadaA, s.lojaDoGrupoA2]) assert.deepEqual(await precosDaLoja(loja), [], 'nenhuma linha nasceu na loja de fora')
})

test('a loja é a minha, mas o id do preço é de outra loja (da outra Conta e da outra loja do grupo): recusa e a linha dela fica idêntica', async () => {
  const ids = await partirDosPrecos()
  for (const idDeFora of [ids.b, ids.a2, randomUUID(), 'nao-e-uuid']) {
    assert.deepEqual(await acoesDePreco.salvarPrecoAction(s.lojaA, { precId: idDeFora, nome: MODELO, valorMinimo: '1' }), PRECO_NAO_ENCONTRADO, idDeFora)
    assert.deepEqual(await acoesDePreco.toggleAtivoAction(s.lojaA, idDeFora, false), PRECO_NAO_ENCONTRADO, idDeFora)
    assert.deepEqual(await acoesDePreco.excluirModeloAction(s.lojaA, idDeFora), PRECO_NAO_ENCONTRADO, idDeFora)
  }
  assert.equal((await precoDe(s.lojaA, MODELO))!.valor_minimo, '10000.00')
  await intactos()
})

test('campos a mais no preço (loja, grupo, id) não gravam nada além dos campos do formulário', async () => {
  const ids = await partirDosPrecos()
  const forjado = { precId: ids.a, nome: MODELO, valorMinimo: '11000', lojaId: s.lojaB, grupoId: s.grupoB, id: ids.b, ativo: false, imagemUrl: 'x' }
  assert.equal((await acoesDePreco.salvarPrecoAction(s.lojaA, forjado as never)).ok, true)
  const depois = (await precoDe(s.lojaA, MODELO))!
  assert.deepEqual([depois.id, depois.valor_minimo, depois.ativo], [ids.a, '11000.00', true])
  await intactos()
})

test('aux_adm, vendedor e mecânico são recusados nas 5 ações do preço e nada é gravado', async () => {
  const ids = await partirDosPrecos()
  for (const papel of ['aux_adm', 'vendedor', 'mecanico']) {
    sessao = { id: randomUUID(), papel, lojaId: s.lojaA, gruposAcesso: [], contaId: s.contaA, grupoLiberado: null }
    assert.deepEqual(await acoesDePreco.salvarPrecoAction(s.lojaA, { precId: ids.a, nome: MODELO, valorMinimo: '1' }), SEM_PERMISSAO, papel)
    assert.deepEqual(await acoesDePreco.toggleAtivoAction(s.lojaA, ids.a, false), SEM_PERMISSAO, papel)
    assert.deepEqual(await acoesDePreco.excluirModeloAction(s.lojaA, ids.a), SEM_PERMISSAO, papel)
    assert.deepEqual(await acoesDePreco.previaImportacaoAction(s.lojaA, PLANILHA), SEM_PERMISSAO, papel)
    assert.deepEqual(await acoesDePreco.importarPrecosAction(s.lojaA, PLANILHA, [s.modeloId]), SEM_PERMISSAO, papel)
  }
  assert.equal((await precoDe(s.lojaA, MODELO))!.valor_minimo, '10000.00')
  await intactos()
})

// ─── Entrada mínima da reserva por loja (#283) ───────────────────────────────

const pctDe = async (lojaId: string) => (await execRows(sql`select entrada_minima_reserva_pct as pct from lojas where id = ${lojaId}`))[0]?.pct
const lojaComoNoBanco = async (lojaId: string) => (await execRows(sql`select nome, ativa, grupo_id from lojas where id = ${lojaId}`))[0]
async function partirDe(pcts: { lojaA: number; lojaA2: number; lojaB: number }) {
  for (const [chave, pct] of Object.entries(pcts)) {
    await db.execute(sql`update lojas set entrada_minima_reserva_pct = ${pct} where id = ${s[chave as 'lojaA' | 'lojaA2' | 'lojaB']}`)
  }
}
const pctsAgora = async () => ({ lojaA: await pctDe(s.lojaA), lojaA2: await pctDe(s.lojaA2), lojaB: await pctDe(s.lojaB) })
const pctDoGrupoA2 = () => pctDe(s.lojaDoGrupoA2)
test('o sócio grava a porcentagem de cada loja do grupo ativo, e só ela', async () => {
  await partirDe({ lojaA: 30, lojaA2: 30, lojaB: 30 })
  sessao = sessaoDoSocioA()
  const antes = await lojaComoNoBanco(s.lojaA)
  const r = await salvarEntradaMinimaReservaAction([{ lojaId: s.lojaA, pct: 20 }, { lojaId: s.lojaA2, pct: 0 }])
  assert.equal(r.ok, true)
  assert.deepEqual(await pctsAgora(), { lojaA: 20, lojaA2: 0, lojaB: 30 })
  assert.deepEqual(await lojaComoNoBanco(s.lojaA), antes)
})

test('admin_geral grava no grupo que está operando', async () => {
  await partirDe({ lojaA: 30, lojaA2: 30, lojaB: 30 })
  sessao = { id: randomUUID(), papel: 'admin_geral', lojaId: null, gruposAcesso: [], contaId: null, grupoLiberado: null }
  grupoNoCookie = s.grupoA
  try {
    assert.equal((await salvarEntradaMinimaReservaAction([{ lojaId: s.lojaA, pct: 25 }])).ok, true)
  } finally { grupoNoCookie = null }
  assert.deepEqual(await pctsAgora(), { lojaA: 25, lojaA2: 30, lojaB: 30 })
})

test('pedido forjado: campos a mais (grupo, nome, ativa) não gravam nada além da porcentagem', async () => {
  await partirDe({ lojaA: 30, lojaA2: 30, lojaB: 30 })
  sessao = sessaoDoSocioA()
  const antes = await lojaComoNoBanco(s.lojaA)
  const antesB = await lojaComoNoBanco(s.lojaB)
  const forjado = [{ lojaId: s.lojaA, pct: 20, grupoId: s.grupoB, nome: 'Loja forjada', ativa: false, entradaMinimaReservaPct: 99 }]
  assert.equal((await salvarEntradaMinimaReservaAction(forjado)).ok, true)
  assert.deepEqual(await lojaComoNoBanco(s.lojaA), antes)
  assert.deepEqual(await lojaComoNoBanco(s.lojaB), antesB)
  assert.deepEqual(await pctsAgora(), { lojaA: 20, lojaA2: 30, lojaB: 30 })
})

test('loja de outra Conta e loja inexistente recebem a mesma frase, e nada do pedido é gravado', async () => {
  await partirDe({ lojaA: 30, lojaA2: 30, lojaB: 30 })
  sessao = sessaoDoSocioA()
  const deOutraConta = await salvarEntradaMinimaReservaAction([{ lojaId: s.lojaA, pct: 20 }, { lojaId: s.lojaB, pct: 0 }])
  const inexistente = await salvarEntradaMinimaReservaAction([{ lojaId: s.lojaA, pct: 20 }, { lojaId: randomUUID(), pct: 0 }])
  assert.deepEqual(deOutraConta, LOJA_NAO_ENCONTRADA)
  assert.deepEqual(inexistente, LOJA_NAO_ENCONTRADA)
  assert.deepEqual(await pctsAgora(), { lojaA: 30, lojaA2: 30, lojaB: 30 })
})

test('loja de OUTRO grupo da mesma Conta: "Loja não encontrada" e nada do pedido é gravado', async () => {
  await partirDe({ lojaA: 30, lojaA2: 30, lojaB: 30 })
  sessao = sessaoDoSocioA()
  const r = await salvarEntradaMinimaReservaAction([{ lojaId: s.lojaA, pct: 20 }, { lojaId: s.lojaDoGrupoA2, pct: 0 }])
  assert.deepEqual(r, LOJA_NAO_ENCONTRADA)
  assert.deepEqual(await pctsAgora(), { lojaA: 30, lojaA2: 30, lojaB: 30 })
  assert.equal(await pctDoGrupoA2(), 30)
})

test('loja desativada do grupo: "Loja não encontrada" e nada do pedido é gravado', async () => {
  await partirDe({ lojaA: 30, lojaA2: 30, lojaB: 30 })
  await db.execute(sql`update lojas set ativa = false where id = ${s.lojaA2}`)
  sessao = sessaoDoSocioA()
  try {
    assert.deepEqual(await salvarEntradaMinimaReservaAction([{ lojaId: s.lojaA, pct: 20 }, { lojaId: s.lojaA2, pct: 0 }]), LOJA_NAO_ENCONTRADA)
    assert.deepEqual(await pctsAgora(), { lojaA: 30, lojaA2: 30, lojaB: 30 })
  } finally {
    await db.execute(sql`update lojas set ativa = true where id = ${s.lojaA2}`)
  }
})

test('aux_adm e vendedor são recusados e nada é gravado', async () => {
  await partirDe({ lojaA: 30, lojaA2: 30, lojaB: 30 })
  for (const papel of ['aux_adm', 'vendedor']) {
    sessao = { id: randomUUID(), papel, lojaId: s.lojaA, gruposAcesso: [], contaId: s.contaA, grupoLiberado: null }
    assert.deepEqual(await salvarEntradaMinimaReservaAction([{ lojaId: s.lojaA, pct: 0 }]), SEM_PERMISSAO, papel)
  }
  assert.deepEqual(await pctsAgora(), { lojaA: 30, lojaA2: 30, lojaB: 30 })
})

test('porcentagem fracionária, fora de 0 a 100, em texto ou pedido vazio: recusa e não grava nada', async () => {
  await partirDe({ lojaA: 30, lojaA2: 30, lojaB: 30 })
  sessao = sessaoDoSocioA()
  const ruins: unknown[] = [
    [{ lojaId: s.lojaA, pct: 20.5 }], [{ lojaId: s.lojaA, pct: -1 }], [{ lojaId: s.lojaA, pct: 101 }], [{ lojaId: s.lojaA, pct: '20' }],
    [{ lojaId: s.lojaA, pct: 20 }, { lojaId: s.lojaA2, pct: 200 }], [{ lojaId: s.lojaA, pct: 20 }, { lojaId: s.lojaA, pct: 10 }], [], null,
  ]
  for (const ruim of ruins) {
    const r = await salvarEntradaMinimaReservaAction(ruim)
    assert.equal(r.ok, false, JSON.stringify(ruim))
    assert.match(r.ok ? '' : r.erro, /inteiro de 0 a 100/, JSON.stringify(ruim))
  }
  assert.deepEqual(await pctsAgora(), { lojaA: 30, lojaA2: 30, lojaB: 30 })
})

test('o banco recusa porcentagem fora de 0 a 100 mesmo por SQL direto', async () => {
  await assert.rejects(db.execute(sql`update lojas set entrada_minima_reserva_pct = 101 where id = ${s.lojaA}`))
  await assert.rejects(db.execute(sql`update lojas set entrada_minima_reserva_pct = -1 where id = ${s.lojaA}`))
})

// admin_rede chega ao servidor como admin_socio; no grupo liberado de outra Conta vira a persona dele (ADR-0019).
// A sessão vem das mesmas funções do getUsuarioLogado, não de um objeto escrito à mão.
async function sessaoDaRede() {
  const { gruposLiberadosVivos, usuarioDaRede } = await import('@/lib/grupos-liberados')
  const linha = { id: s.redeId, papel: 'admin_rede', lojaId: null, contaId: s.contaA, gruposAcesso: [s.grupoA], gruposAprovacao: [] as string[] }
  sessao = usuarioDaRede(linha, await gruposLiberadosVivos(s.redeId), grupoNoCookie)
}

test('admin_rede no grupo liberado de outra Conta: grava lá, como as taxas; a loja da própria Conta é "não encontrada"', async () => {
  await partirDe({ lojaA: 30, lojaA2: 30, lojaB: 30 })
  const [geral] = await execRows(sql`insert into usuarios (id, nome, email, papel) values (${randomUUID()}, 'geral 924', ${`geral-pt924-${randomUUID()}@teste.invalid`}, 'admin_geral') returning id`)
  await db.execute(sql`insert into grupos_liberados (usuario_id, grupo_id, liberado_por) values (${s.redeId}, ${s.grupoB}, ${geral.id})`)
  grupoNoCookie = s.grupoB
  try {
    await sessaoDaRede()
    assert.equal((await salvarEntradaMinimaReservaAction([{ lojaId: s.lojaB, pct: 10 }])).ok, true)
    assert.equal((await salvarTaxasAction(s.lojaB, { ...TAXAS_B, imposto: '0.0700' })).ok, true) // a vizinha também grava no grupo liberado
    assert.equal((await taxasDaLoja(s.lojaB)).imposto, '0.0700')
    assert.deepEqual(await salvarEntradaMinimaReservaAction([{ lojaId: s.lojaA, pct: 0 }]), LOJA_NAO_ENCONTRADA)
    assert.deepEqual(await pctsAgora(), { lojaA: 30, lojaA2: 30, lojaB: 10 })
  } finally {
    grupoNoCookie = null
    await db.execute(sql`delete from grupos_liberados where usuario_id = ${s.redeId}`)
    await db.execute(sql`delete from usuarios where id = ${geral.id}`)
  }
})

test('admin_rede em grupo NÃO liberado: a loja de lá recebe a mesma frase e nada é gravado', async () => {
  await partirDe({ lojaA: 30, lojaA2: 30, lojaB: 30 })
  grupoNoCookie = s.grupoB // o navegador aponta para o grupo da Conta B, que ninguém liberou
  try {
    await sessaoDaRede()
    assert.deepEqual(await salvarEntradaMinimaReservaAction([{ lojaId: s.lojaB, pct: 0 }]), LOJA_NAO_ENCONTRADA)
    assert.deepEqual(await pctsAgora(), { lojaA: 30, lojaA2: 30, lojaB: 30 })
  } finally { grupoNoCookie = null }
})

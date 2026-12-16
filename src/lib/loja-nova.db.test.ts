// Teste de banco de `prepararLojaNova` (#882, PR1): a loja que acabou de nascer recebe a cópia das taxas e dos preços de uma loja
// irmã (mesmo CNPJ primeiro; senão, a primeira ativa do grupo por nome). Cada teste roda numa transação desfeita no fim, só com
// dados semeados nele. As tabelas novas ainda não têm leitor: o que se confere é o que a função grava.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import {
  cnpjDeTeste, type Executor, semearCd, semearContaBase, semearContaVazia, semearDoisCnpjs, semearGrupo, semearGrupoSemLoja, semearLoja, semearSegundoCnpj,
} from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
let db: Db
let prepararLojaNova: typeof import('./loja-nova')['prepararLojaNova']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ prepararLojaNova } = await import('./loja-nova'))
})
after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
async function emTransacaoDesfeita(corpo: (tx: Tx) => Promise<void>) {
  try {
    await db.transaction(async tx => { await corpo(tx); throw new Desfazer() })
  } catch (e) {
    if (!(e instanceof Desfazer)) throw e
  }
}

const PREFIXO = 'LNV882'
const linhas = async <T>(tx: Executor, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: T[] }).rows

// `marca` diferencia as taxas de cada loja: quem copiou de quem se lê no número.
async function semearTaxas(tx: Executor, lojaId: string, marca: number) {
  await tx.execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao, taxas_debito, taxas_link, taxas_financiamento,
    frete_valor_km, frete_km_gratis, frete_valor_fixo, imposto, padrao_simulador) values (${lojaId},
    ${JSON.stringify({ 1: marca, 12: marca + 0.5 })}::jsonb, ${JSON.stringify({ 1: marca })}::jsonb, ${JSON.stringify({ 1: marca + 1 })}::jsonb,
    ${JSON.stringify({ 36: marca + 2 })}::jsonb, ${marca + 0.25}, ${marca}, ${marca * 10}, 0.0725, 'avista_12x')`)
}

// Um ativo com tudo preenchido, um inativo e um ativo só com o mínimo: os três jeitos de a linha vir.
async function semearPrecos(tx: Executor, lojaId: string, marca: number) {
  await tx.execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, custo, valor_12x, imagem_url, ativo) values
    (${lojaId}, ${`Modelo A ${marca}`}, ${10000 + marca}, ${7000 + marca}, ${12000 + marca}, 'https://exemplo.invalid/a.png', true),
    (${lojaId}, ${`Modelo B ${marca}`}, ${9000 + marca}, null, null, null, false),
    (${lojaId}, ${`Modelo C ${marca}`}, ${8000 + marca}, null, null, null, true)`)
}

async function semearConfiguracao(tx: Executor, lojaId: string, marca: number) {
  await semearTaxas(tx, lojaId, marca)
  await semearPrecos(tx, lojaId, marca)
}

// O que a loja tem, sem o que muda de uma linha para outra (id, loja, datas): igual entre origem e cópia se a cópia foi fiel.
async function foto(tx: Executor, lojaId: string) {
  return {
    taxas: await linhas(tx, sql`select to_jsonb(t) - 'loja_id' - 'atualizado_em' as linha from configuracao_taxas_loja t where t.loja_id = ${lojaId}`),
    precos: await linhas(tx, sql`select to_jsonb(p) - 'id' - 'loja_id' - 'criado_em' as linha from precificacao_loja p where p.loja_id = ${lojaId}
      order by p.nome`),
  }
}
const semNada = { taxas: [], precos: [] }

test('loja nova copia as taxas e todos os preços, ativos e inativos, da loja irmã, e a origem fica como estava', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Copia', cnpj: cnpjDeTeste() })
  await semearConfiguracao(tx, base.lojaId, 3)
  const origemAntes = await foto(tx, base.lojaId)
  assert.equal(origemAntes.precos.length, 3)
  const nova = await semearLoja(tx, base.grupoId, `Nova ${PREFIXO} Copia`)

  await prepararLojaNova(tx, nova)

  assert.deepEqual(await foto(tx, nova), origemAntes)
  assert.deepEqual(await foto(tx, base.lojaId), origemAntes)
}))

test('a origem é a loja do mesmo CNPJ, mesmo que outra do grupo venha antes pelo nome', () => emTransacaoDesfeita(async tx => {
  const g = await semearDoisCnpjs(tx, { prefixo: PREFIXO, nome: 'MesmoCnpj' })
  // O nome da loja do CNPJ B ("Loja B ...") vem antes do da loja do CNPJ A ("Loja ...") na ordem por nome.
  await semearConfiguracao(tx, g.lojaId, 1)
  await semearConfiguracao(tx, g.lojaBId, 2)
  const noCnpjA = await semearLoja(tx, g.grupoId, `Nova A ${PREFIXO}`, g.cnpjAId)
  const noCnpjB = await semearLoja(tx, g.grupoId, `Nova B ${PREFIXO}`, g.cnpjBId)

  await prepararLojaNova(tx, noCnpjA)
  await prepararLojaNova(tx, noCnpjB)

  assert.deepEqual(await foto(tx, noCnpjA), await foto(tx, g.lojaId))
  assert.deepEqual(await foto(tx, noCnpjB), await foto(tx, g.lojaBId))
  assert.notDeepEqual(await foto(tx, noCnpjA), await foto(tx, noCnpjB))
}))

test('sem loja ativa do mesmo CNPJ, copia da primeira ativa do grupo por nome; nome igual desempata pelo id', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Primeira', cnpj: cnpjDeTeste() })
  const cnpjB = await semearSegundoCnpj(tx, base.grupoId)
  const cnpjC = await semearSegundoCnpj(tx, base.grupoId)
  await semearConfiguracao(tx, base.lojaId, 1)
  // "000" vem antes de "Loja ..." (a loja da base) na ordem por nome; as duas "000" têm o mesmo nome.
  const a = await semearLoja(tx, base.grupoId, `000 ${PREFIXO} igual`, cnpjB)
  const b = await semearLoja(tx, base.grupoId, `000 ${PREFIXO} igual`, cnpjB)
  await semearConfiguracao(tx, a, 4)
  await semearConfiguracao(tx, b, 5)
  const menorId = [a, b].sort()[0]
  const nova = await semearLoja(tx, base.grupoId, `Nova ${PREFIXO} Primeira`, cnpjC)

  await prepararLojaNova(tx, nova)

  assert.deepEqual(await foto(tx, nova), await foto(tx, menorId))
}))

test('a origem nunca é a própria loja, um CD, uma loja desativada, nem loja de outro grupo ou de outra Conta; sem irmã, não grava nem dá erro', () => emTransacaoDesfeita(async tx => {
  // Grupo sem nenhuma loja, para a loja nova ser a única candidata a si mesma. Em volta, tudo o que poderia enganar, com configuração:
  // CD e loja desativada do próprio grupo, grupo irmão da mesma Conta e loja de outra Conta.
  const contaId = await semearContaVazia(tx, { prefixo: PREFIXO, nome: 'Sozinha' })
  const grupoId = await semearGrupoSemLoja(tx, contaId, { prefixo: PREFIXO, nome: 'Sozinha', cnpj: cnpjDeTeste() })
  const cd = await semearCd(tx, grupoId, `CD ${PREFIXO}`)
  const desativada = await semearLoja(tx, grupoId, `Desativada ${PREFIXO}`)
  await tx.execute(sql`update lojas set ativa = false where id = ${desativada}`)
  const grupoIrmao = await semearGrupo(tx, contaId, { prefixo: PREFIXO, nome: 'GrupoIrmao', cnpj: cnpjDeTeste() })
  const outraConta = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'OutraConta', cnpj: cnpjDeTeste() })
  for (const [i, loja] of [cd, desativada, grupoIrmao.lojaId, outraConta.lojaId].entries()) await semearConfiguracao(tx, loja, i + 6)
  // A própria loja já tem linhas: se ela fosse a origem, copiaria para si e o banco recusaria a chave repetida.
  const propria = await semearLoja(tx, grupoId, `Propria ${PREFIXO}`)
  await semearConfiguracao(tx, propria, 99)
  const antes = await foto(tx, propria)

  await prepararLojaNova(tx, propria)

  assert.deepEqual(await foto(tx, propria), antes)

  // Com uma irmã ativa do tipo loja no grupo, ela passa a ser a origem, e só ela.
  const irma = await semearLoja(tx, grupoId, `AAA ${PREFIXO} irma`)
  await semearConfiguracao(tx, irma, 20)
  const outra = await semearLoja(tx, grupoId, `Outra ${PREFIXO} nova`)
  await prepararLojaNova(tx, outra)
  assert.deepEqual(await foto(tx, outra), await foto(tx, irma))
}))

test('CD novo não recebe linha, mesmo com loja irmã que tem taxas e preços', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'CdNovo', cnpj: cnpjDeTeste() })
  await semearConfiguracao(tx, base.lojaId, 3)
  const cd = await semearCd(tx, base.grupoId, `CD ${PREFIXO} Novo`)

  await prepararLojaNova(tx, cd)

  assert.deepEqual(await foto(tx, cd), semNada)
}))

test('origem só com preços copia os preços; origem só com taxas copia as taxas', () => emTransacaoDesfeita(async tx => {
  const soPrecos = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'SoPrecos', cnpj: cnpjDeTeste() })
  await semearPrecos(tx, soPrecos.lojaId, 2)
  const novaDePrecos = await semearLoja(tx, soPrecos.grupoId, `Nova ${PREFIXO} SoPrecos`)
  const soTaxas = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'SoTaxas', cnpj: cnpjDeTeste() })
  await semearTaxas(tx, soTaxas.lojaId, 2)
  const novaDeTaxas = await semearLoja(tx, soTaxas.grupoId, `Nova ${PREFIXO} SoTaxas`)

  await prepararLojaNova(tx, novaDePrecos)
  await prepararLojaNova(tx, novaDeTaxas)

  assert.deepEqual(await foto(tx, novaDePrecos), await foto(tx, soPrecos.lojaId))
  assert.equal((await foto(tx, novaDePrecos)).precos.length, 3)
  assert.deepEqual(await foto(tx, novaDeTaxas), await foto(tx, soTaxas.lojaId))
  assert.equal((await foto(tx, novaDeTaxas)).taxas.length, 1)
}))

// Quem recebe a cópia é só a loja recém-criada: a conta de outra loja do mesmo grupo não muda.
test('as outras lojas do grupo ficam como estavam', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Outras', cnpj: cnpjDeTeste() })
  const segunda = await semearLoja(tx, base.grupoId, `Segunda ${PREFIXO} Outras`)
  await semearConfiguracao(tx, base.lojaId, 1)
  await semearConfiguracao(tx, segunda, 2)
  const antes = [await foto(tx, base.lojaId), await foto(tx, segunda)]
  const nova = await semearLoja(tx, base.grupoId, `Nova ${PREFIXO} Outras`)

  await prepararLojaNova(tx, nova)

  assert.deepEqual([await foto(tx, base.lojaId), await foto(tx, segunda)], antes)
  assert.equal((await linhas<{ n: number }>(tx, sql`select count(*)::int as n from configuracao_taxas_loja
    where loja_id in (select id from lojas where grupo_id = ${base.grupoId})`))[0].n, 3)
}))

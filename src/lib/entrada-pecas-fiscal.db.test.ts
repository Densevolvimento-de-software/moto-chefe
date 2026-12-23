// Teste de banco: Postgres descartável, como src/lib/entrada-pecas.db.test.ts.
// NCM, CEST e origem da peça vindos do XML da nota de entrada (#992): a peça nova e a existente
// ficam com os da última nota, a planilha não mexe neles e peça de outra Conta não se toca.
// As linhas saem do caminho da tela (leitor do XML → conferência → gravação), com notas sintéticas.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearUsuario } from '@/test/semear-conta'
import { NOTA_PECAS_COM_CEST, NOTA_PECAS_REMESSA, NOTA_PECAS_SEM_CEST } from '@/test/nfe-pecas-sintetica'
import { extrairItensDePeca } from '@/lib/nfe-entrada'
import { linhaInicial, paraGravacao } from '@/lib/conferencia-pecas'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let entrada: typeof import('@/lib/entrada-pecas')
let catalogo: typeof import('@/lib/pecas-da-conta')
let saldos: typeof import('@/lib/estoque-pecas-loja')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  entrada = await import('@/lib/entrada-pecas')
  catalogo = await import('@/lib/pecas-da-conta')
  saldos = await import('@/lib/estoque-pecas-loja')
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows

async function semearConta(tx: Tx, nome: string, cnpj: string) {
  const base = await semearContaBase(tx, { prefixo: 'EPF992', nome, cnpj })
  const auxId = await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'aux', nomeDoUsuario: 'Aux' })
  const peca = await catalogo.inserirPeca(tx, base.contaId, { nome: 'Peça da loja ' + nome, valor: 90 })
  const usuario = { id: auxId, papel: 'aux_adm', lojaId: base.lojaId, gruposAcesso: null, contaId: base.contaId }
  return { contaId: base.contaId, lojaId: base.lojaId, usuario, pecaId: peca.id }
}

let proximaChave = 0
const nota = () => ({ chaveAcesso: String(++proximaChave).padStart(44, '7'), numero: String(proximaChave), fornecedorCnpj: '12345678000199' })

/** Como a tela monta: item do XML → linha da conferência (peça nova de R$ 50, ou a existente) → linha de gravação. */
function linhasDoXml(xml: string, pecaId?: string) {
  return paraGravacao(extrairItensDePeca(xml).map(item => ({ ...linhaInicial(item, pecaId ?? null, []), preco: '50' })))
}

const fiscalDa = async (tx: Tx, contaId: string, nome: string) =>
  (await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where conta_id = ${contaId} and nome = ${nome}`))[0]

const SEM_FISCAL = { ncm: null, cest: null, origem: null }

test('peça nova pelo XML com ST fica com NCM, CEST e origem de cada item', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await entrada.gravarEntradaPecas(tx, { lojaId: a.lojaId, usuario: a.usuario, nota: nota(), linhas: linhasDoXml(NOTA_PECAS_COM_CEST) })

    assert.deepEqual(await fiscalDa(tx, a.contaId, 'PECA SINTETICA A'), { ncm: '87141000', cest: '0107600', origem: '2' })
    assert.deepEqual(await fiscalDa(tx, a.contaId, 'PECA SINTETICA B'), { ncm: '87149900', cest: '0107700', origem: '2' })
  })
})

test('peça que já existe, sem NCM, passa a ter NCM, CEST e origem da nota', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const [antes] = await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where id = ${a.pecaId}`)
    assert.deepEqual(antes, SEM_FISCAL)

    await entrada.gravarEntradaPecas(tx, { lojaId: a.lojaId, usuario: a.usuario, nota: nota(), linhas: linhasDoXml(NOTA_PECAS_COM_CEST, a.pecaId).slice(0, 1) })

    const [depois] = await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where id = ${a.pecaId}`)
    assert.deepEqual(depois, { ncm: '87141000', cest: '0107600', origem: '2' })
  })
})

test('a segunda nota sobrescreve NCM, CEST e origem da primeira', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const [primeira] = linhasDoXml(NOTA_PECAS_COM_CEST, a.pecaId)
    await entrada.gravarEntradaPecas(tx, { lojaId: a.lojaId, usuario: a.usuario, nota: nota(), linhas: [primeira] })
    const segunda = { ...primeira, fiscal: { ncm: '87149900', cest: '0107700', origem: '1' } }
    await entrada.gravarEntradaPecas(tx, { lojaId: a.lojaId, usuario: a.usuario, nota: nota(), linhas: [segunda] })

    const [peca] = await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where id = ${a.pecaId}`)
    assert.deepEqual(peca, { ncm: '87149900', cest: '0107700', origem: '1' })
  })
})

test('nota sem CEST entra, limpa o CEST que a peça tinha e grava NCM e origem', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await entrada.gravarEntradaPecas(tx, { lojaId: a.lojaId, usuario: a.usuario, nota: nota(), linhas: linhasDoXml(NOTA_PECAS_COM_CEST, a.pecaId).slice(0, 1) })
    const semCest = linhasDoXml(NOTA_PECAS_SEM_CEST, a.pecaId)[1] // NCM 87141000, origem 1, sem CEST
    const chave = nota()
    await entrada.gravarEntradaPecas(tx, { lojaId: a.lojaId, usuario: a.usuario, nota: chave, linhas: [semCest] })

    const [peca] = await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where id = ${a.pecaId}`)
    assert.deepEqual(peca, { ncm: '87141000', cest: null, origem: '1' })
    assert.equal((await linhas(tx, sql`select 1 from notas_entrada where chave_acesso = ${chave.chaveAcesso}`)).length, 1, 'a nota entrou')
  })
})

test('NCM e origem fora do formato não recusam a nota: a peça nova fica sem eles e a existente mantém os que tinha', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const [base] = linhasDoXml(NOTA_PECAS_COM_CEST, a.pecaId)
    const [daNota] = linhasDoXml(NOTA_PECAS_COM_CEST) // peça nova, sem pecaId
    await entrada.gravarEntradaPecas(tx, { lojaId: a.lojaId, usuario: a.usuario, nota: nota(), linhas: [base] })

    for (const ruim of [
      { ncm: '00', cest: '123', origem: '9' },
      { ncm: '8714.10', cest: 'abc', origem: '' },
    ]) {
      const chave = nota()
      await entrada.gravarEntradaPecas(tx, {
        lojaId: a.lojaId, usuario: a.usuario, nota: chave,
        linhas: [
          { ...base, fiscal: ruim },
          { ...daNota, nova: { nome: `Nova ${chave.numero}`, valor: 10 }, fiscal: ruim },
        ],
      })
      assert.equal((await linhas(tx, sql`select 1 from notas_entrada where chave_acesso = ${chave.chaveAcesso}`)).length, 1, 'a nota entrou')
      assert.deepEqual(await fiscalDa(tx, a.contaId, `Nova ${chave.numero}`), SEM_FISCAL)
    }
    const [peca] = await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where id = ${a.pecaId}`)
    assert.deepEqual(peca, { ncm: '87141000', cest: '0107600', origem: '2' })
  })
})

test('CEST só entra com NCM: item sem NCM válido não grava CEST na peça nova nem na existente sem NCM; com NCM já gravado na peça, grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const [existente] = linhasDoXml(NOTA_PECAS_COM_CEST, a.pecaId)
    const [daNota] = linhasDoXml(NOTA_PECAS_COM_CEST) // peça nova, sem pecaId

    for (const ncmRuim of ['', '00', '8714.10']) {
      const chave = nota()
      const fiscal = { ncm: ncmRuim, cest: '0107600', origem: '2' }
      await entrada.gravarEntradaPecas(tx, {
        lojaId: a.lojaId, usuario: a.usuario, nota: chave,
        linhas: [{ ...existente, fiscal }, { ...daNota, nova: { nome: `Nova ${chave.numero}`, valor: 10 }, fiscal }],
      })
      assert.equal((await linhas(tx, sql`select 1 from notas_entrada where chave_acesso = ${chave.chaveAcesso}`)).length, 1, 'a nota entrou')
      assert.deepEqual(await fiscalDa(tx, a.contaId, `Nova ${chave.numero}`), { ncm: null, cest: null, origem: '2' }, `nova, NCM "${ncmRuim}"`)
      const [peca] = await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where id = ${a.pecaId}`)
      assert.deepEqual(peca, { ncm: null, cest: null, origem: '2' }, `existente sem NCM, NCM "${ncmRuim}"`)
    }

    // A peça já tem NCM (de outra nota ou do Editar): o NCM ruim desta nota o mantém e o CEST bom entra.
    await tx.execute(sql`update pecas_catalogo set ncm = '87149900' where id = ${a.pecaId}`)
    await entrada.gravarEntradaPecas(tx, {
      lojaId: a.lojaId, usuario: a.usuario, nota: nota(), linhas: [{ ...existente, fiscal: { ncm: '00', cest: '0107600', origem: '2' } }],
    })
    const [comNcm] = await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where id = ${a.pecaId}`)
    assert.deepEqual(comNcm, { ncm: '87149900', cest: '0107600', origem: '2' })
  })
})

test('remessa (6910 e 6949) grava NCM, CEST e origem na peça nova, e sobrescreve os da compra anterior', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await entrada.gravarEntradaPecas(tx, { lojaId: a.lojaId, usuario: a.usuario, nota: nota(), linhas: linhasDoXml(NOTA_PECAS_REMESSA) })
    assert.deepEqual(await fiscalDa(tx, a.contaId, 'PECA SINTETICA E'), { ncm: '87141000', cest: '0107600', origem: '2' })
    assert.deepEqual(await fiscalDa(tx, a.contaId, 'PECA SINTETICA F'), { ncm: '87141000', cest: null, origem: '2' })

    const compra = linhasDoXml(NOTA_PECAS_COM_CEST, a.pecaId)[1] // 87149900, 0107700
    await entrada.gravarEntradaPecas(tx, { lojaId: a.lojaId, usuario: a.usuario, nota: nota(), linhas: [compra] })
    const remessa = linhasDoXml(NOTA_PECAS_REMESSA, a.pecaId)[0] // 87141000, 0107600
    await entrada.gravarEntradaPecas(tx, { lojaId: a.lojaId, usuario: a.usuario, nota: nota(), linhas: [remessa] })
    const [peca] = await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where id = ${a.pecaId}`)
    assert.deepEqual(peca, { ncm: '87141000', cest: '0107600', origem: '2' })
  })
})

test('a planilha segue como antes: grava saldo e custo e ignora o fiscal que a linha trouxer', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const fiscal = { ncm: '87141000', cest: '0107600', origem: '2' }
    const item = { codigo: 'PL-1', nomeXml: 'ITEM DA PLANILHA', quantidade: 3, custoUnitario: 12.5, fiscal }
    await entrada.gravarEntradaPlanilhaPecas(tx, {
      lojaId: a.lojaId, usuario: a.usuario, fornecedorCnpj: null,
      linhas: [{ ...item, pecaId: a.pecaId }, { ...item, codigo: 'PL-2', nomeXml: 'OUTRO ITEM', nova: { nome: 'Peça da planilha', valor: 20 } }],
    })

    const [existente] = await linhas(tx, sql`select ncm, cest, origem, custo from pecas_catalogo where id = ${a.pecaId}`)
    assert.deepEqual(existente, { ...SEM_FISCAL, custo: '12.50' })
    assert.deepEqual(await fiscalDa(tx, a.contaId, 'Peça da planilha'), SEM_FISCAL)
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 3)
    assert.equal((await linhas(tx, sql`select 1 from notas_entrada where conta_id = ${a.contaId} and origem = 'planilha'`)).length, 1)
  })
})

test('linha com peça da Conta B e fiscal: "peça não encontrada", e a peça de B não muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const b = await semearConta(tx, 'B', '22222222000191')
    const [linha] = linhasDoXml(NOTA_PECAS_COM_CEST, b.pecaId)
    const chave = nota()
    await assert.rejects(
      tx.transaction(t => entrada.gravarEntradaPecas(t, { lojaId: a.lojaId, usuario: a.usuario, nota: chave, linhas: [linha] })),
      (erro: unknown) => erro instanceof entrada.EntradaPecasRecusada && /peça não encontrada/.test(erro.message),
    )

    const [pecaB] = await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where id = ${b.pecaId}`)
    assert.deepEqual(pecaB, SEM_FISCAL)
    assert.deepEqual(await linhas(tx, sql`select 1 from notas_entrada where chave_acesso = ${chave.chaveAcesso}`), [])
  })
})

// Teste de banco: Postgres descartável, como src/lib/entrada-motos.db.test.ts.
// Relatório de importações (#654): a loja da própria Conta mostra as NFs do período; loja de outra
// Conta e usuário sem a Entrada não devolvem nenhuma linha.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { nomeDeTeste, semearContaBase, semearLoja, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let importacoes: typeof import('@/lib/entrada-importacoes')
let schema: typeof import('@/lib/db/schema')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  importacoes = await import('@/lib/entrada-importacoes')
  schema = await import('@/lib/db/schema')
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

const PERIODO = { de: '2026-12-02', ate: '2026-12-08' }

// Conta com uma loja de origem (para a moto movida) e um aux_adm com a Entrada liberada.
async function cenario(tx: Tx, prefixo: string, nome: string, cnpj: string) {
  const base: Base = await semearContaBase(tx, { prefixo, nome, cnpj })
  const origemId = await semearLoja(tx, base.grupoId, nomeDeTeste(prefixo, nome, 'Origem'))
  const modeloId = await semearModelo(tx, nomeDeTeste(prefixo, nome, 'Modelo'))
  const usuarioId = await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'aux', nomeDoUsuario: 'Ana Aux' })
  const outroId = await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'outro', nomeDoUsuario: 'Caio Aux' })
  const usuario = { id: usuarioId, papel: 'aux_adm', lojaId: base.lojaId, gruposAcesso: null, contaId: base.contaId, modulosExtras: ['entrada'] }

  // Uma linha de histórico por moto, como a gravação da entrada faz.
  async function gravar(nf: string, data: string, origem: string | null, chassi: string = randomUUID(), quem = usuarioId) {
    const [moto] = await tx.insert(schema.motos).values({
      chassi, modeloId, lojaId: base.lojaId, cor: 'PRETA', notaFiscalEntrada: nf,
    }).returning({ id: schema.motos.id })
    await tx.insert(schema.historicoEstoque).values({
      motoId: moto.id, lojaDestinoId: base.lojaId, lojaOrigemId: origem, usuarioId: quem, tipo: 'entrada', data: new Date(data),
    })
  }
  return { base, usuario, origemId, outroId, modelo: nomeDeTeste(prefixo, nome, 'Modelo'), gravar }
}

// NF 9902: Ana registra uma moto em 01/12; Caio complementa em 05/12 com uma nova e uma movida.
async function nfComplementada(tx: Tx, prefixo: string) {
  const a = await cenario(tx, prefixo, 'C', '11111111000191')
  await a.gravar('9902', '2026-12-01T13:00:00.000Z', null)
  await a.gravar('9902', '2026-12-05T13:00:00.000Z', null, randomUUID(), a.outroId)
  await a.gravar('9902', '2026-12-05T13:05:00.000Z', a.origemId, randomUUID(), a.outroId)
  return a
}

const parametros = (c: { base: Base }, lojaId: string) => ({ lojaId, ...PERIODO, contaId: c.base.contaId })
const daNf = (c: { base: Base }, lojaId: string, nf = '9901') => ({ lojaId, nf, ...PERIODO, contaId: c.base.contaId })

test('a loja da própria Conta mostra as NFs do período: entradas novas e movidas por NF', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await cenario(tx, 'IMP654A', 'A', '11111111000191')
    await a.gravar('9901', '2026-12-05T13:00:00.000Z', null)
    await a.gravar('9901', '2026-12-05T13:00:00.000Z', null)
    await a.gravar('9901', '2026-12-05T13:05:00.000Z', a.origemId)
    const r = await importacoes.listarImportacoesDaLoja(a.usuario, parametros(a, a.base.lojaId), tx)
    assert.deepEqual(r, {
      importacoes: [{ nf: '9901', data: '2026-12-05T13:00:00.000Z', quemRegistrou: 'Ana Aux', entradas: 2, movidas: 1 }],
    })
  })
})

test('NF com gravação fora do período não aparece; a que está dentro aparece', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await cenario(tx, 'IMP654F', 'F', '11111111000191')
    await a.gravar('9900', '2026-11-20T13:00:00.000Z', null)
    await a.gravar('9901', '2026-12-05T13:00:00.000Z', null)
    const r = await importacoes.listarImportacoesDaLoja(a.usuario, parametros(a, a.base.lojaId), tx)
    assert.ok('importacoes' in r)
    assert.deepEqual(r.importacoes.map(i => i.nf), ['9901'])
  })
})

test('Conta B pedindo a loja da Conta A recebe "Loja não encontrada", igual a loja inexistente, sem linha', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await cenario(tx, 'IMP654X', 'X', '11111111000191')
    const b = await cenario(tx, 'IMP654Y', 'Y', '22222222000191')
    await a.gravar('9901', '2026-12-05T13:00:00.000Z', null)
    const daOutraConta = await importacoes.listarImportacoesDaLoja(b.usuario, parametros(b, a.base.lojaId), tx)
    const inexistente = await importacoes.listarImportacoesDaLoja(b.usuario, parametros(b, '00000000-0000-0000-0000-000000000000'), tx)
    assert.deepEqual(daOutraConta, { error: 'Loja não encontrada' })
    assert.deepEqual(daOutraConta, inexistente)
  })
})

test('usuário sem a Entrada recebe "Sem permissão", sem linha, mesmo com a loja da própria Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await cenario(tx, 'IMP654V', 'V', '11111111000191')
    await a.gravar('9901', '2026-12-05T13:00:00.000Z', null)
    const vendedor = { ...a.usuario, papel: 'vendedor', modulosExtras: [] }
    const r = await importacoes.listarImportacoesDaLoja(vendedor, parametros(a, a.base.lojaId), tx)
    assert.deepEqual(r, { error: 'Sem permissão' })
  })
})

// O período vale pela primeira gravação da NF; a contagem é o total da NF na loja.
test('NF com primeira gravação em 01/12 não aparece no período de 02/12 a 08/12, mesmo com complemento em 05/12', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await nfComplementada(tx, 'IMP654R1')
    const r = await importacoes.listarImportacoesDaLoja(a.usuario, { lojaId: a.base.lojaId, de: '2026-12-02', ate: '2026-12-08', contaId: a.base.contaId }, tx)
    assert.deepEqual(r, { importacoes: [] })
  })
})

test('no dia da primeira gravação (01/12) a NF aparece com data e quem registrou da primeira, e o total da NF', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await nfComplementada(tx, 'IMP654R2')
    const r = await importacoes.listarImportacoesDaLoja(a.usuario, { lojaId: a.base.lojaId, de: '2026-12-01', ate: '2026-12-01', contaId: a.base.contaId }, tx)
    assert.deepEqual(r, {
      importacoes: [{ nf: '9902', data: '2026-12-01T13:00:00.000Z', quemRegistrou: 'Ana Aux', entradas: 2, movidas: 1 }],
    })
  })
})

test('no dia do complemento (05/12) a NF não aparece, porque a primeira gravação é de 01/12', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await nfComplementada(tx, 'IMP654R3')
    const r = await importacoes.listarImportacoesDaLoja(a.usuario, { lojaId: a.base.lojaId, de: '2026-12-05', ate: '2026-12-05', contaId: a.base.contaId }, tx)
    assert.deepEqual(r, { importacoes: [] })
  })
})

test('data de início depois da data de fim é recusada', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await cenario(tx, 'IMP654P', 'P', '11111111000191')
    const r = await importacoes.listarImportacoesDaLoja(a.usuario, { lojaId: a.base.lojaId, de: '2026-12-08', ate: '2026-12-02', contaId: a.base.contaId }, tx)
    assert.deepEqual(r, { error: 'Período inválido' })
  })
})

// Detalhe da NF (#655): as motos que a lista contou para a NF, com chassi, modelo e situação.
test('motos da NF na loja escolhida: chassi, modelo e situação, em ordem de chassi; gravação fora do período não entra', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await cenario(tx, 'IMP655A', 'A', '11111111000191')
    await a.gravar('9901', '2026-12-05T13:00:00.000Z', null, 'IMP655A-C')
    await a.gravar('9901', '2026-12-05T13:00:00.000Z', null, 'IMP655A-A')
    await a.gravar('9901', '2026-12-05T13:05:00.000Z', a.origemId, 'IMP655A-B')
    await a.gravar('9901', '2026-11-20T13:00:00.000Z', null, 'IMP655A-FORA')
    const r = await importacoes.listarMotosDaImportacao(a.usuario, daNf(a, a.base.lojaId), tx)
    assert.deepEqual(r, {
      motos: [
        { chassi: 'IMP655A-A', modelo: a.modelo, situacao: 'Entrada' },
        { chassi: 'IMP655A-B', modelo: a.modelo, situacao: 'Movida de outro CNPJ' },
        { chassi: 'IMP655A-C', modelo: a.modelo, situacao: 'Entrada' },
      ],
    })
  })
})

test('mesmo número de NF em outra Conta: a Conta B vê só as próprias motos; a loja da Conta A é "Loja não encontrada", sem moto', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await cenario(tx, 'IMP655X', 'X', '11111111000191')
    const b = await cenario(tx, 'IMP655Y', 'Y', '22222222000191')
    await a.gravar('9901', '2026-12-05T13:00:00.000Z', null, 'IMP655X-1')
    await b.gravar('9901', '2026-12-05T13:00:00.000Z', null, 'IMP655Y-1')
    const daPropria = await importacoes.listarMotosDaImportacao(b.usuario, daNf(b, b.base.lojaId), tx)
    const daOutraConta = await importacoes.listarMotosDaImportacao(b.usuario, daNf(b, a.base.lojaId), tx)
    const inexistente = await importacoes.listarMotosDaImportacao(b.usuario, daNf(b, '00000000-0000-0000-0000-000000000000'), tx)
    assert.deepEqual(daPropria, { motos: [{ chassi: 'IMP655Y-1', modelo: b.modelo, situacao: 'Entrada' }] })
    assert.deepEqual(daOutraConta, { error: 'Loja não encontrada' })
    assert.deepEqual(daOutraConta, inexistente)
  })
})

test('moto só aparece na NF que a gravou: a NF nova não lista um chassi que já está na NF antiga', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await cenario(tx, 'IMP655R', 'R', '11111111000191')
    await a.gravar('9900', '2026-12-05T13:00:00.000Z', null, 'IMP655R-1')
    const naNfNova = await importacoes.listarMotosDaImportacao(a.usuario, daNf(a, a.base.lojaId, '9901'), tx)
    const naNfAntiga = await importacoes.listarMotosDaImportacao(a.usuario, daNf(a, a.base.lojaId, '9900'), tx)
    assert.deepEqual(naNfNova, { motos: [] })
    assert.deepEqual(naNfAntiga, { motos: [{ chassi: 'IMP655R-1', modelo: a.modelo, situacao: 'Entrada' }] })
  })
})

// O detalhe é a NF inteira na loja: a lista conta a NF pela primeira gravação, então o detalhe não pode cortar por data.
test('detalhe da NF mostra as motos das duas datas com período que só pega o complemento; Conta B recebe "Loja não encontrada"', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await cenario(tx, 'IMP655P', 'P', '11111111000191')
    const b = await cenario(tx, 'IMP655Q', 'Q', '22222222000191')
    await a.gravar('9902', '2026-12-01T13:00:00.000Z', null, 'IMP655P-01')
    await a.gravar('9902', '2026-12-05T13:00:00.000Z', null, 'IMP655P-05', a.outroId)
    await a.gravar('9902', '2026-12-05T13:05:00.000Z', a.origemId, 'IMP655P-MOV', a.outroId)
    const periodoSoDoComplemento = { de: '2026-12-05', ate: '2026-12-05' }
    const r = await importacoes.listarMotosDaImportacao(a.usuario, { lojaId: a.base.lojaId, nf: '9902', ...periodoSoDoComplemento, contaId: a.base.contaId }, tx)
    assert.deepEqual(r, {
      motos: [
        { chassi: 'IMP655P-01', modelo: a.modelo, situacao: 'Entrada' },
        { chassi: 'IMP655P-05', modelo: a.modelo, situacao: 'Entrada' },
        { chassi: 'IMP655P-MOV', modelo: a.modelo, situacao: 'Movida de outro CNPJ' },
      ],
    })
    const daOutraConta = await importacoes.listarMotosDaImportacao(b.usuario, { lojaId: a.base.lojaId, nf: '9902', ...periodoSoDoComplemento, contaId: b.base.contaId }, tx)
    assert.deepEqual(daOutraConta, { error: 'Loja não encontrada' })
  })
})

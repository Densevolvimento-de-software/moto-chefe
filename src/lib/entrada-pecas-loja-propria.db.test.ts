// Teste de banco da entrada de peças só na própria loja (Liberação gradual `acesso_loja_responsavel`).
// Com a liberação ligada no grupo, quem responde pela loja (aux_adm, admin_socio) lança peça só na própria; o admin_rede,
// que responde pelo grupo, lança em qualquer loja dele. Com ela desligada, o vazamento de hoje continua: o teste fixa esse estado só para a
// liberação não mexer no grupo de César antes da hora.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { semearContaBase, semearLoja, semearUsuario } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const CHAVE = 'acesso_loja_responsavel'

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let entrada: typeof import('@/lib/entrada-pecas')
let catalogo: typeof import('@/lib/pecas-da-conta')
let saldos: typeof import('@/lib/estoque-pecas-loja')
let soltarTrava: () => Promise<void>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  entrada = await import('@/lib/entrada-pecas')
  catalogo = await import('@/lib/pecas-da-conta')
  saldos = await import('@/lib/estoque-pecas-loja')
  soltarTrava = await travarChaveDeTeste()
})

// A liberação nasce desligada em cada teste; cada teste liga só o que precisa.
beforeEach(() => desligarLiberacao(db, CHAVE))
after(async () => {
  await desligarLiberacao(db, CHAVE)
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

const NOTA = { chaveAcesso: '5'.repeat(44), numero: '43837', fornecedorCnpj: '12345678000199' }
const cnpjNovo = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

// Dados commitados, com nomes únicos: a liberação é lida fora da transação do teste.
async function cenario() {
  const sufixo = randomUUID().slice(0, 8)
  const base = await semearContaBase(db, { prefixo: 'LP', nome: sufixo, cnpj: cnpjNovo() })
  const lojaB = await semearLoja(db, base.grupoId, `B ${sufixo}`)
  const auxId = await semearUsuario(db, base, { papel: 'aux_adm', rotulo: `aux${sufixo}`, nomeDoUsuario: 'Aux' })
  const admId = await semearUsuario(db, base, { papel: 'admin_socio', rotulo: `adm${sufixo}`, nomeDoUsuario: 'Adm' })
  const redeId = await semearUsuario(db, base, { papel: 'admin_rede', rotulo: `rede${sufixo}`, nomeDoUsuario: 'Rede', comConta: true })
  const peca = await catalogo.inserirPeca(db, base.contaId, { nome: `Capacete ${sufixo}`, valor: 90 })
  const aux = { id: auxId, papel: 'aux_adm', lojaId: base.lojaId, gruposAcesso: null, contaId: base.contaId }
  const admin = { id: admId, papel: 'admin_socio', lojaId: base.lojaId, gruposAcesso: null, contaId: base.contaId }
  const rede = { id: redeId, papel: 'admin_rede', lojaId: base.lojaId, gruposAcesso: null, contaId: base.contaId }
  return { base, lojaB, aux, admin, rede, pecaId: peca.id }
}

const linhaDe = (pecaId: string) => [{ codigo: '26302', nomeXml: 'CAPACETE ABS', quantidade: 4, custoUnitario: 32.61, pecaId }]

// Lança a nota com a peça na loja pedida; devolve o erro, se houver.
async function lancar(tx: Tx, c: Awaited<ReturnType<typeof cenario>>, usuario: typeof c.aux, lojaId: string) {
  return tx.transaction(t => entrada.gravarEntradaPecas(t, { lojaId, usuario, nota: NOTA, linhas: linhaDe(c.pecaId) }))
    .then(() => null, (e: unknown) => e)
}

test('liberação ligada: aux_adm da loja A não lança peça no estoque da loja B do mesmo grupo', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  await emTransacaoDesfeita(async tx => {
    const erro = await lancar(tx, c, c.aux, c.lojaB)
    assert.ok(erro instanceof entrada.EntradaPecasRecusada, 'a loja B deveria ser recusada')
    assert.equal(await saldos.saldoNaLoja(tx, c.pecaId, c.lojaB), 0)
  })
})

test('liberação ligada: aux_adm lança peça na própria loja', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  await emTransacaoDesfeita(async tx => {
    assert.equal(await lancar(tx, c, c.aux, c.base.lojaId), null)
    assert.equal(await saldos.saldoNaLoja(tx, c.pecaId, c.base.lojaId), 4)
  })
})

test('liberação ligada: admin_socio da loja A não lança peça na loja B', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  await emTransacaoDesfeita(async tx => {
    const erro = await lancar(tx, c, c.admin, c.lojaB)
    assert.ok(erro instanceof entrada.EntradaPecasRecusada, 'a loja B deveria ser recusada para o admin_socio da loja A')
    assert.equal(await saldos.saldoNaLoja(tx, c.pecaId, c.lojaB), 0)
  })
})

test('liberação ligada: admin_socio lança peça na própria loja', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  await emTransacaoDesfeita(async tx => {
    assert.equal(await lancar(tx, c, c.admin, c.base.lojaId), null)
    assert.equal(await saldos.saldoNaLoja(tx, c.pecaId, c.base.lojaId), 4)
  })
})

test('liberação ligada: a conferência da loja B não abre para aux_adm da loja A', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const nota = { ...NOTA, itens: [] }
  assert.equal(await entrada.carregarConferencia(db, c.aux, c.lojaB, nota), null)
  assert.notEqual(await entrada.carregarConferencia(db, c.aux, c.base.lojaId, nota), null)
})

test('liberação ligada: admin_rede escolhe a loja B do próprio grupo e lança nela', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  await emTransacaoDesfeita(async tx => {
    assert.equal(await lancar(tx, c, c.rede, c.lojaB), null)
    assert.equal(await saldos.saldoNaLoja(tx, c.pecaId, c.lojaB), 4)
  })
})

// Isolamento entre Contas: o admin_rede de outra Conta não vê o grupo desta loja, mesmo com os dois grupos liberados.
test('liberação ligada: admin_rede de outra Conta não lança peça na loja A', async () => {
  const c = await cenario()
  const outra = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId, outra.base.grupoId])
  await emTransacaoDesfeita(async tx => {
    const erro = await lancar(tx, c, outra.rede, c.base.lojaId)
    assert.ok(erro instanceof entrada.EntradaPecasRecusada, 'a loja A deveria ser recusada para a outra Conta')
    assert.equal(await saldos.saldoNaLoja(tx, c.pecaId, c.base.lojaId), 0)
  })
})

// Estado de hoje com a liberação desligada: é o vazamento que a liberação fecha, não o comportamento desejado.
test('liberação desligada: aux_adm ainda lança na loja B do grupo (vazamento de hoje, fora da liberação)', async () => {
  const c = await cenario()
  await emTransacaoDesfeita(async tx => {
    assert.equal(await lancar(tx, c, c.aux, c.lojaB), null)
    assert.equal(await saldos.saldoNaLoja(tx, c.pecaId, c.lojaB), 4)
  })
})

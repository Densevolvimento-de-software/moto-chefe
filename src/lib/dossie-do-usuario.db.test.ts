// Teste de banco: Postgres descartável (npm run test:db:local), como src/lib/os-do-usuario.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, type Base, cnpjDeTeste, type Executor, semearContaBase, semearGrupo, semearUsuario } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let dossieDoUsuario: typeof import('@/lib/dossie-do-usuario')['dossieDoUsuario']
let podeVerDossieNaLoja: typeof import('@/lib/dossie-do-usuario')['podeVerDossieNaLoja']
let soltarTrava: () => Promise<void>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ dossieDoUsuario, podeVerDossieNaLoja } = await import('@/lib/dossie-do-usuario'))
  soltarTrava = await travarChaveDeTeste()
})

after(async () => {
  await desligarLiberacao(db, CHAVE)
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

const idDe = async (tx: Executor, q: ReturnType<typeof sql>) =>
  ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0].id

const PREFIXO = 'DOS840'
// Liberação gradual do dossiê do aux_adm (#447): decide pelo grupo da loja da venda.
const CHAVE = 'pendencias_checklist'

async function semearConta(tx: Executor, nome: string) {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj: cnpjDeTeste() })
  const auxId = await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'aux' })
  const modeloId = await idDe(tx, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('M', ${`${PREFIXO} ${randomUUID()}`}, 'autopropelido', '1000', 'hub', '32') returning id`)
  return { base, auxId, modeloId }
}

type Conta = Awaited<ReturnType<typeof semearConta>>

// Documento de assinatura de uma venda numa loja do grupo informado.
async function semearDocumento(tx: Executor, c: Conta, alvo: Pick<Base, 'grupoId' | 'lojaId'> = c.base) {
  const motoId = await idDe(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${randomUUID()}, ${c.modeloId}, ${alvo.lojaId}, 'CINZA', '1', 'vendida', 'vendida') returning id`)
  const pedidoId = await idDe(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${alvo.lojaId}, ${c.auxId}) returning id`)
  const vendaId = await idDe(tx, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento)
    values (${pedidoId}, ${motoId}, ${alvo.lojaId}, ${c.auxId}, ${c.auxId}, 'Cliente sintético', '52998224725', 1000, 'pix') returning id`)
  return idDe(tx, sql`insert into documentos_assinatura (grupo_id, venda_id, tipo, token, html_snapshot, snapshot_hash, celular_destino, expira_em)
    values (${alvo.grupoId}, ${vendaId}, 'contrato_venda', ${randomUUID()}, '<p>doc</p>', 'h', '35999999999', now()) returning id`)
}

const socio = (c: Conta, grupos: string[] = [c.base.grupoId]) =>
  ({ papel: 'admin_socio', lojaId: null, gruposAcesso: grupos, contaId: c.base.contaId })

test('sócio da própria Conta abre o dossiê', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A')
    const docId = await semearDocumento(tx, a)
    assert.equal((await dossieDoUsuario(socio(a), docId, tx))?.doc.id, docId)
  })
})

test('sócio da Conta B não abre o dossiê da Conta A, igual a um id inexistente', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A')
    const b = await semearConta(tx, 'B')
    const docId = await semearDocumento(tx, a)
    assert.equal(await dossieDoUsuario(socio(b), docId, tx), null)
    assert.equal(await dossieDoUsuario(socio(b), randomUUID(), tx), null)
  })
})

test('aux_adm com a liberação desligada e vendedor da loja do documento não abrem o dossiê', async () => {
  await desligarLiberacao(db, CHAVE)
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A')
    const docId = await semearDocumento(tx, a)
    for (const papel of ['aux_adm', 'vendedor']) {
      const usuario = { papel, lojaId: a.base.lojaId, gruposAcesso: null, contaId: a.base.contaId }
      assert.equal(await dossieDoUsuario(usuario, docId, tx), null)
    }
  })
})

test('admin_geral abre o dossiê de qualquer Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A')
    const docId = await semearDocumento(tx, a)
    const admin = { papel: 'admin_geral', lojaId: null, gruposAcesso: null, contaId: null }
    assert.equal((await dossieDoUsuario(admin, docId, tx))?.doc.id, docId)
  })
})

test('sócio de Conta com dois grupos abre o dossiê do outro grupo da mesma Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A')
    const outro = await semearGrupo(tx, a.base.contaId, { prefixo: PREFIXO, nome: 'A2', cnpj: cnpjDeTeste() })
    const docId = await semearDocumento(tx, a, outro)
    assert.equal((await dossieDoUsuario(socio(a, [a.base.grupoId, outro.grupoId]), docId, tx))?.doc.id, docId)
  })
})

// Dados gravados de verdade: a liberação lê o banco fora da transação desfeita. Ficam no Postgres descartável,
// com nomes únicos por execução (os testes de grupo deste arquivo também não apagam o que gravam).
async function contaGravada() {
  return semearConta(db, randomUUID())
}

const auxDaLoja = (lojaId: string, contaId: string, gruposAcesso: string[] | null = null) =>
  ({ papel: 'aux_adm', lojaId, gruposAcesso, contaId })

test('aux_adm abre o dossiê da venda da própria loja com a liberação ligada no grupo da loja', async () => {
  const a = await contaGravada()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.base.grupoId])
  const docId = await semearDocumento(db, a)
  assert.equal((await dossieDoUsuario(auxDaLoja(a.base.lojaId, a.base.contaId), docId))?.doc.id, docId)
})

test('aux_adm da própria loja não abre o dossiê com a liberação desligada, igual a id inexistente', async () => {
  const a = await contaGravada()
  await desligarLiberacao(db, CHAVE)
  const docId = await semearDocumento(db, a)
  const aux = auxDaLoja(a.base.lojaId, a.base.contaId)
  assert.equal(await dossieDoUsuario(aux, docId), null)
  assert.equal(await dossieDoUsuario(aux, randomUUID()), null)
})

test('aux_adm com sessão em grupo ligado não abre venda de loja de grupo desligado (vale a loja da venda)', async () => {
  const a = await contaGravada()
  const outro = await semearGrupo(db, a.base.contaId, { prefixo: PREFIXO, nome: randomUUID(), cnpj: cnpjDeTeste() })
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.base.grupoId])
  const docId = await semearDocumento(db, a, outro)
  const aux = auxDaLoja(outro.lojaId, a.base.contaId, [a.base.grupoId])
  assert.equal(await dossieDoUsuario(aux, docId), null)
})

test('aux_adm com sessão em grupo desligado abre venda de loja de grupo ligado (vale a loja da venda)', async () => {
  const a = await contaGravada()
  const outro = await semearGrupo(db, a.base.contaId, { prefixo: PREFIXO, nome: randomUUID(), cnpj: cnpjDeTeste() })
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.base.grupoId])
  const docId = await semearDocumento(db, a)
  const aux = auxDaLoja(a.base.lojaId, a.base.contaId, [outro.grupoId])
  assert.equal((await dossieDoUsuario(aux, docId))?.doc.id, docId)
})

test('aux_adm da Conta B com a liberação ligada na Conta B não abre o dossiê da Conta A (pedido forjado)', async () => {
  const a = await contaGravada()
  const b = await contaGravada()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.base.grupoId, b.base.grupoId])
  const docA = await semearDocumento(db, a)
  assert.equal(await dossieDoUsuario(auxDaLoja(b.base.lojaId, b.base.contaId), docA), null)
})

test('admin_socio abre o dossiê com a liberação desligada: o acesso do admin não muda', async () => {
  const a = await contaGravada()
  await desligarLiberacao(db, CHAVE)
  const docId = await semearDocumento(db, a)
  const socioDoGrupo = { papel: 'admin_socio', lojaId: null, gruposAcesso: [a.base.grupoId], contaId: a.base.contaId }
  assert.equal((await dossieDoUsuario(socioDoGrupo, docId))?.doc.id, docId)
})

test('vendedor da loja não abre o dossiê mesmo com a liberação ligada', async () => {
  const a = await contaGravada()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.base.grupoId])
  const docId = await semearDocumento(db, a)
  const vendedor = { papel: 'vendedor', lojaId: a.base.lojaId, gruposAcesso: null, contaId: a.base.contaId }
  assert.equal(await dossieDoUsuario(vendedor, docId), null)
})

// Mesma decisão que o botão "Ver dossiê" recebe pela action do painel (#447): a tela e a página não divergem.
test('podeVerDossieNaLoja: aux_adm pode ver só com a liberação ligada no grupo da loja', async () => {
  const a = await contaGravada()
  const aux = auxDaLoja(a.base.lojaId, a.base.contaId)
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.base.grupoId])
  assert.equal(await podeVerDossieNaLoja(aux, a.base.lojaId), true)
  await desligarLiberacao(db, CHAVE)
  assert.equal(await podeVerDossieNaLoja(aux, a.base.lojaId), false)
})

test('podeVerDossieNaLoja: admin_socio pode ver com a liberação desligada', async () => {
  const a = await contaGravada()
  await desligarLiberacao(db, CHAVE)
  const socioDoGrupo = { papel: 'admin_socio', lojaId: null, gruposAcesso: [a.base.grupoId], contaId: a.base.contaId }
  assert.equal(await podeVerDossieNaLoja(socioDoGrupo, a.base.lojaId), true)
})

test('podeVerDossieNaLoja: vendedor não pode ver, nem com a liberação ligada', async () => {
  const a = await contaGravada()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.base.grupoId])
  const vendedor = { papel: 'vendedor', lojaId: a.base.lojaId, gruposAcesso: null, contaId: a.base.contaId }
  assert.equal(await podeVerDossieNaLoja(vendedor, a.base.lojaId), false)
})

test('podeVerDossieNaLoja: loja inexistente não libera o aux_adm, mesmo com a liberação ligada; o admin não depende da loja', async () => {
  const a = await contaGravada()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.base.grupoId])
  const aux = auxDaLoja(a.base.lojaId, a.base.contaId)
  assert.equal(await podeVerDossieNaLoja(aux, randomUUID()), false)
  const socioDoGrupo = { papel: 'admin_socio', lojaId: null, gruposAcesso: [a.base.grupoId], contaId: a.base.contaId }
  assert.equal(await podeVerDossieNaLoja(socioDoGrupo, randomUUID()), true)
})

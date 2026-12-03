// Teste de banco: Postgres descartável (npm run test:db:local), como dossie-do-usuario.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql, type SQL } from 'drizzle-orm'
import { semearContaBase, semearGrupo, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let listarVendas: typeof import('@/lib/queries/vendas')['listarVendas']
let checklistDasVendas: typeof import('@/lib/checklist-vendas')['checklistDasVendas']
let soltarTrava: () => Promise<void>

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ listarVendas } = await import('@/lib/queries/vendas'))
  ;({ checklistDasVendas } = await import('@/lib/checklist-vendas'))
  soltarTrava = await travarChaveDeTeste()
})

after(async () => {
  await desligarLiberacao(db, CHAVE)
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PREFIXO = 'CHK448'
// Liberação gradual do selo, dos avisos e da linha do checklist (#448). Mesma chave da #447.
const CHAVE = 'pendencias_checklist'
const ITEM_NAO = 'Freios em funcionamento'
const COM_NAO = { itens: { [ITEM_NAO]: 'nao', 'Chave de ignição': 'ok' }, observacoes: '' }
const SEM_NAO = { itens: { [ITEM_NAO]: 'na', 'Chave de ignição': 'ok' }, observacoes: '' }
const APOS_O_CORTE = '2026-08-13T15:00:00Z'
const ANTES_DO_CORTE = '2026-08-11T15:00:00Z'
const ASSINADA_EM = '2026-08-13T16:00:00Z'

const idDe = async (q: SQL) => (await execRows(q))[0].id

async function semearConta() {
  const base: Base = await semearContaBase(db, { prefixo: PREFIXO, nome: randomUUID(), cnpj: randomUUID() })
  return {
    base,
    modeloId: await semearModelo(db, `${PREFIXO} ${randomUUID()}`),
    aux: await semearUsuario(db, base, { papel: 'aux_adm', rotulo: 'aux' }),
    vendedorA: await semearUsuario(db, base, { papel: 'vendedor', rotulo: 'vendA' }),
    vendedorB: await semearUsuario(db, base, { papel: 'vendedor', rotulo: 'vendB' }),
    socio: await semearUsuario(db, base, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true }),
  }
}

type Conta = Awaited<ReturnType<typeof semearConta>>
type Alvo = Pick<Base, 'grupoId' | 'lojaId'>
type Documento = { status?: 'assinado' | 'pendente'; modo?: 'digital' | 'papel'; respostas?: unknown; assinadoEm?: string }

// Venda com as checklists de entrega dadas, na loja do `alvo` (padrão: a loja da Conta).
async function semearVenda(c: Conta, { vendedorId, dataVenda, docs = [], alvo = c.base }: {
  vendedorId: string; dataVenda: string; docs?: Documento[]; alvo?: Alvo
}) {
  const motoId = await idDe(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${randomUUID()}, ${c.modeloId}, ${alvo.lojaId}, 'CINZA', '1', 'vendida', 'vendida') returning id`)
  const pedidoId = await idDe(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${alvo.lojaId}, ${vendedorId}) returning id`)
  const vendaId = await idDe(sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento, data_venda)
    values (${pedidoId}, ${motoId}, ${alvo.lojaId}, ${vendedorId}, ${vendedorId}, 'Cliente sintético', '52998224725', 1000, 'pix', ${dataVenda}) returning id`)
  for (const d of docs) {
    await db.execute(sql`insert into documentos_assinatura (grupo_id, loja_id, venda_id, tipo, token, status, html_snapshot, snapshot_hash, celular_destino, expira_em, assinatura_modo, respostas_json, assinado_em)
      values (${alvo.grupoId}, ${alvo.lojaId}, ${vendaId}, 'checklist_entrega', ${randomUUID()}, ${d.status ?? 'assinado'}, '<p>doc</p>', 'h', '35999999999', now(),
        ${d.modo ?? 'digital'}, ${d.respostas === undefined ? null : JSON.stringify(d.respostas)}::jsonb, ${d.assinadoEm ?? null})`)
  }
  return vendaId
}

type Usuario = { id: string; papel: string }

// Lê a lista como a página lê (consulta + casca) e devolve a linha da venda pedida.
async function linhaDaVenda(usuario: Usuario, lojaId: string, vendaId: string) {
  const linhas = await checklistDasVendas(usuario, await listarVendas({ lojaId: [lojaId] }))
  const linha = linhas.find(v => v.id === vendaId)
  assert.ok(linha, 'a venda deveria estar na lista da loja')
  return linha
}

const sinalDaVenda = async (usuario: Usuario, lojaId: string, vendaId: string) =>
  (await linhaDaVenda(usuario, lojaId, vendaId)).checklistSinal

const PENDENCIA_DE_UM = { tipo: 'pendencia', itensNao: 1 }

test('aux_adm vê a pendência de venda depois de 12/08 com a liberação ligada na loja, e a lista não leva as respostas', async () => {
  const c = await semearConta()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const venda = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }] })
  assert.deepEqual(await sinalDaVenda({ id: c.aux, papel: 'aux_adm' }, c.base.lojaId, venda), PENDENCIA_DE_UM)
  const linhas = await checklistDasVendas({ id: c.aux, papel: 'aux_adm' }, await listarVendas({ lojaId: [c.base.lojaId] }))
  assert.equal(JSON.stringify(linhas).includes(ITEM_NAO), false)
})

test('venda de 11/08 fica fora da regra, mesmo com NÃO', async () => {
  const c = await semearConta()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const venda = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: ANTES_DO_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: '2026-08-11T16:00:00Z' }] })
  assert.equal(await sinalDaVenda({ id: c.aux, papel: 'aux_adm' }, c.base.lojaId, venda), null)
})

test('Conta B não vê a venda nem o sinal da Conta A, com a liberação ligada nas duas', async () => {
  const a = await semearConta()
  const b = await semearConta()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.base.grupoId, b.base.grupoId])
  const vendaA = await semearVenda(a, { vendedorId: a.vendedorA, dataVenda: APOS_O_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }] })
  const daB = await checklistDasVendas({ id: b.aux, papel: 'aux_adm' }, await listarVendas({ lojaId: [b.base.lojaId] }))
  assert.equal(daB.some(v => v.id === vendaA), false)
})

test('vendedor vê o sinal da própria venda e não o da venda de outro vendedor da mesma loja', async () => {
  const c = await semearConta()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const minha = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }] })
  const deOutro = await semearVenda(c, { vendedorId: c.vendedorB, dataVenda: APOS_O_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }] })
  const vendedorA = { id: c.vendedorA, papel: 'vendedor' }
  assert.deepEqual(await sinalDaVenda(vendedorA, c.base.lojaId, minha), PENDENCIA_DE_UM)
  assert.equal(await sinalDaVenda(vendedorA, c.base.lojaId, deOutro), null)
})

test('com a liberação ligada na loja, aux_adm, admin e o próprio vendedor veem o sinal', async () => {
  const c = await semearConta()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const venda = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }] })
  for (const usuario of [{ id: c.aux, papel: 'aux_adm' }, { id: c.socio, papel: 'admin_socio' }, { id: c.vendedorA, papel: 'vendedor' }]) {
    assert.deepEqual(await sinalDaVenda(usuario, c.base.lojaId, venda), PENDENCIA_DE_UM, usuario.papel)
  }
  assert.equal((await linhaDaVenda({ id: c.aux, papel: 'aux_adm' }, c.base.lojaId, venda)).checklistLiberada, true)
})

test('com a liberação desligada, nenhum papel vê o sinal, nem o vendedor da própria venda, e a linha marca a chave desligada', async () => {
  const c = await semearConta()
  await desligarLiberacao(db, CHAVE)
  const venda = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }] })
  for (const usuario of [{ id: c.aux, papel: 'aux_adm' }, { id: c.socio, papel: 'admin_socio' }, { id: c.vendedorA, papel: 'vendedor' }]) {
    assert.equal(await sinalDaVenda(usuario, c.base.lojaId, venda), null, usuario.papel)
  }
  assert.equal((await linhaDaVenda({ id: c.aux, papel: 'aux_adm' }, c.base.lojaId, venda)).checklistLiberada, false)
})

test('a liberação vale pela loja da venda: venda de loja de grupo desligado fica sem sinal, mesmo com o grupo ativo ligado', async () => {
  const c = await semearConta()
  const outro = await semearGrupo(db, c.base.contaId, { prefixo: PREFIXO, nome: randomUUID(), cnpj: randomUUID() })
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const vendaDoOutro = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }], alvo: outro })
  assert.equal(await sinalDaVenda({ id: c.socio, papel: 'admin_socio' }, outro.lojaId, vendaDoOutro), null)
})

test('lista com duas lojas: a pendência aparece só na loja em que a chave está ligada', async () => {
  const c = await semearConta()
  const outro = await semearGrupo(db, c.base.contaId, { prefixo: PREFIXO, nome: randomUUID(), cnpj: randomUUID() })
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const daLojaLiberada = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }] })
  const daLojaFechada = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }], alvo: outro })
  const linhas = await checklistDasVendas({ id: c.aux, papel: 'aux_adm' }, await listarVendas({ lojaId: [c.base.lojaId, outro.lojaId] }))
  const liberada = linhas.find(v => v.id === daLojaLiberada)
  const fechada = linhas.find(v => v.id === daLojaFechada)
  assert.ok(liberada && fechada, 'as duas vendas deveriam estar na lista')
  assert.deepEqual([liberada.checklistSinal, liberada.checklistLiberada], [PENDENCIA_DE_UM, true])
  assert.deepEqual([fechada.checklistSinal, fechada.checklistLiberada], [null, false])
})

test('checklist assinada no papel vira aviso de papel, sem pendência', async () => {
  const c = await semearConta()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const venda = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE, docs: [{ modo: 'papel', respostas: null, assinadoEm: ASSINADA_EM }] })
  assert.deepEqual(await sinalDaVenda({ id: c.aux, papel: 'aux_adm' }, c.base.lojaId, venda), { tipo: 'papel' })
})

test('checklist pendente, ainda não assinada, vira aviso de não assinada', async () => {
  const c = await semearConta()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const venda = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE, docs: [{ status: 'pendente' }] })
  assert.deepEqual(await sinalDaVenda({ id: c.aux, papel: 'aux_adm' }, c.base.lojaId, venda), { tipo: 'naoAssinada' })
})

test('NÃO assinado e depois uma checklist nova ainda não assinada: a pendência continua', async () => {
  const c = await semearConta()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const venda = await semearVenda(c, {
    vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE,
    docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }, { status: 'pendente' }],
  })
  assert.deepEqual(await sinalDaVenda({ id: c.aux, papel: 'aux_adm' }, c.base.lojaId, venda), PENDENCIA_DE_UM)
})

test('papel mais recente que uma digital com NÃO vira aviso de papel: o selo some', async () => {
  const c = await semearConta()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const venda = await semearVenda(c, {
    vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE,
    docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA_EM }, { modo: 'papel', respostas: null, assinadoEm: '2026-08-20T10:00:00Z' }],
  })
  assert.deepEqual(await sinalDaVenda({ id: c.aux, papel: 'aux_adm' }, c.base.lojaId, venda), { tipo: 'papel' })
})

test('venda sem nenhuma checklist: sem sinal, e a lista não quebra', async () => {
  const c = await semearConta()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.base.grupoId])
  const venda = await semearVenda(c, { vendedorId: c.vendedorA, dataVenda: APOS_O_CORTE })
  assert.equal(await sinalDaVenda({ id: c.aux, papel: 'aux_adm' }, c.base.lojaId, venda), null)
})

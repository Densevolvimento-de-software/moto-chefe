// Teste de banco (#713): Cancelar venda com a NF de devolução Autorizada. Postgres descartável; mock só do login e do next/cache.
// Cada cenário cria a própria Conta; o `where` das leituras é que separa a Conta A da B.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearContaBase, semearUsuario } from '@/test/semear-conta'
import { CHAVE_CANCELAR_VENDA_DEVOLVIDA } from '@/lib/liberacao-gradual-lista'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { capturarErros } from '@/test/capturar-erros'
import { GENERICA } from '@/test/nota-gateway-rede'
import { notaVivaDeProducao } from '@/lib/notagateway/status'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Usuario = { id: string; papel: string; lojaId: string | null; contaId: string; gruposAcesso: string[] }
const CHAVE = CHAVE_CANCELAR_VENDA_DEVOLVIDA

let usuario: Usuario
// Sessão que cai numa leitura: a partir da `sessaoCaiNaLeitura`-ésima, getUsuarioLogado falha (erro inesperado, não recusa).
let sessaoCaiNaLeitura: number | null = null
let leituras = 0
const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => {
  leituras++
  if (sessaoCaiNaLeitura !== null && leituras >= sessaoCaiNaLeitura) throw new Error('sessão sem resposta do Supabase')
  return usuario
} } })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let actions: typeof import('@/app/(dashboard)/vendas/actions')
let nfe: typeof import('@/app/(dashboard)/vendas/nfe-propria-actions')
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
let listarVendas: typeof import('@/lib/queries/vendas')['listarVendas']
let notasDaVendaParaTrava: typeof import('@/lib/notagateway/nf-viva')['notasDaVendaParaTrava']
let soltarTrava: (() => Promise<void>) | undefined

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('@/app/(dashboard)/vendas/actions')
  nfe = await import('@/app/(dashboard)/vendas/nfe-propria-actions')
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  ;({ listarVendas } = await import('@/lib/queries/vendas'))
  ;({ notasDaVendaParaTrava } = await import('@/lib/notagateway/nf-viva'))
  soltarTrava = await travarChaveDeTeste()
})
// A liberação nasce desligada em cada teste; cada teste liga o que precisa.
beforeEach(() => desligarLiberacao(db, CHAVE))
after(async () => {
  try {
    await desligarLiberacao(db, CHAVE)
  } finally {
    authMock.restore()
    cacheMock.restore()
    await soltarTrava?.()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

const idDe = async (q: ReturnType<typeof sql>) => (await execRows(q))[0].id as string

async function semearConta() {
  const base = await semearContaBase(db, { prefixo: 'CV713', nome: randomUUID(), cnpj: cnpjDeTeste() })
  const operadorId = await semearUsuario(db, base, { papel: 'aux_adm', comConta: true })
  return { ...base, operador: { id: operadorId, papel: 'aux_adm', lojaId: base.lojaId, contaId: base.contaId, gruposAcesso: [] as string[] } }
}
type Conta = Awaited<ReturnType<typeof semearConta>>

/** O admin_socio real da Conta, como o login o entrega à action. */
async function socioDaConta(c: Conta): Promise<Usuario> {
  const id = await semearUsuario(db, c, { papel: 'admin_socio', rotulo: 'admin_socio', semLoja: true, comGrupo: true })
  return { id, papel: 'admin_socio', lojaId: null, contaId: c.contaId, gruposAcesso: [c.grupoId] }
}

/** Venda com NF de produção (`notaStatus`) e, se vier, uma NF de devolução da nota com `devolucaoStatus`. */
async function semearVenda(c: Conta, o: { notaStatus?: string; devolucaoStatus?: string | null; devolucaoNumero?: string | null; notaFiscalSaida?: string | null; ambiente?: string; blingNfeId?: string | null } = {}) {
  const sufixo = randomUUID()
  const modeloId = await idDe(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('M', ${'CV713 ' + sufixo}, 'autopropelido', '1000', 'hub', '32') returning id`)
  const motoId = await idDe(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${sufixo}, ${modeloId}, ${c.lojaId}, 'CINZA', '1', 'vendida', 'vendida') returning id`)
  const pedidoId = await idDe(sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${c.lojaId}, ${c.operador.id}) returning id`)
  const [venda] = await execRows(sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento, nota_fiscal_saida, bling_nfe_id)
    values (${pedidoId}, ${motoId}, ${c.lojaId}, ${c.operador.id}, ${c.operador.id}, 'Cliente sintético', '52998224725', 1000, 'pix', ${o.notaFiscalSaida ?? null}, ${o.blingNfeId ?? null}) returning id, numero`)
  const notaId = await idDe(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, serie, payload, data_autorizacao)
    values (${venda.id}, ${venda.numero}, ${c.grupoId}, ${randomUUID()}, ${o.ambiente ?? 'Producao'}, ${o.notaStatus ?? 'Autorizada'}, '1234', '1', '{}'::jsonb, now() - interval '1 hour') returning id`)
  const devolucaoId = o.devolucaoStatus
    ? await idDe(sql`insert into notas_fiscais_devolucao (nota_original_id, grupo_id, venda_id, venda_numero, cliente_nome, id_externo, ambiente, status, numero, motivo, payload)
      values (${notaId}, ${c.grupoId}, ${venda.id}, ${venda.numero}, 'Cliente sintético', ${randomUUID()}, 'Producao', ${o.devolucaoStatus}, ${o.devolucaoNumero === undefined ? '1250' : o.devolucaoNumero}, 'devolução do cliente', '{}'::jsonb) returning id`)
    : null
  return { id: venda.id as string, numero: venda.numero as number, motoId, pedidoId, notaId, devolucaoId }
}

const vendaExiste = async (id: string) => (await execRows(sql`select 1 from vendas where id = ${id}`)).length === 1
const estadoDaVenda = (v: Awaited<ReturnType<typeof semearVenda>>) => execRows(sql`select m.status as moto, m.disponibilidade, p.status as pedido, n.venda_id as nota_venda
  from motos m join pedidos_venda p on p.id = ${v.pedidoId} join notas_fiscais_saida n on n.id = ${v.notaId} where m.id = ${v.motoId}`)
const DEVOLVIDA_NA_TRAVA = 'A devolução da NF 1234 está em andamento. Consulte a devolução; quando ela for autorizada, cancele a venda.'
const MENSAGEM_DO_PAPEL = 'Esta venda tem NF registrada. Cancelar venda com nota fiscal fica com os administradores; fale com o Cesar.'
// Com o número da NF do MOVA visível: a NF é da própria Conta, então o número sai na frase (#536).
const MENSAGEM_DO_PAPEL_COM_NUMERO = 'Esta venda tem NF registrada (nº 1234). Cancelar venda com nota fiscal fica com os administradores; fale com o Cesar.'
// A orientação de antes da #713 (ADR-0014): a NF de produção viva trava, mesmo com a devolução Autorizada.
const TRAVA_DA_NF_ANTIGA = 'A NF 1234 está autorizada na SEFAZ. Cancele a NF antes'
const ORIENTACAO_DE_EMISSAO = 'Há uma NF de saída em emissão para esta venda.'

test('aux_adm cancela a venda com NF de produção autorizada e devolução Autorizada: moto volta, pedido cancelado, NFs ficam como histórico (#713 C1)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const c = await semearConta()
  const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
  usuario = c.operador

  const r = await actions.cancelarVendaCompletaAction(v.id, 'Cliente desistiu')

  assert.equal(r.ok, true)
  assert.equal(await vendaExiste(v.id), false)
  assert.deepEqual(await execRows(sql`select status, disponibilidade from motos where id = ${v.motoId}`), [{ status: 'montada', disponibilidade: 'disponivel' }])
  assert.deepEqual(await execRows(sql`select status from pedidos_venda where id = ${v.pedidoId}`), [{ status: 'cancelado' }])
  assert.deepEqual(await execRows(sql`select venda_id, venda_numero from notas_fiscais_saida where id = ${v.notaId}`), [{ venda_id: null, venda_numero: v.numero }])
  assert.deepEqual(await execRows(sql`select venda_id, venda_numero from notas_fiscais_devolucao where id = ${v.devolucaoId}`), [{ venda_id: null, venda_numero: v.numero }])
})

test('NF em CancelamentoNegado com devolução Autorizada: o cancelamento funciona com a liberação ligada; moto volta a montada e disponível (#713)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const c = await semearConta()
  const v = await semearVenda(c, { notaStatus: 'CancelamentoNegado', devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
  usuario = c.operador

  assert.equal((await actions.cancelarVendaCompletaAction(v.id, 'Cliente desistiu')).ok, true)
  assert.equal(await vendaExiste(v.id), false)
  assert.deepEqual(await execRows(sql`select status, disponibilidade from motos where id = ${v.motoId}`), [{ status: 'montada', disponibilidade: 'disponivel' }])
})

test('admin_geral, admin_socio e admin_rede (persona real, na própria Conta) cancelam a venda com devolução Autorizada (#713 C1)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  for (const papel of ['admin_geral', 'admin_socio', 'admin_rede'] as const) {
    const c = await semearConta()
    const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
    const id = await semearUsuario(db, c, { papel, rotulo: papel, semLoja: true, comGrupo: true })
    const sessao = { id, papel, lojaId: null, contaId: c.contaId, gruposAcesso: [c.grupoId] }
    // O admin_rede chega à action como admin_socio, por usuarioDaRede (sem grupo liberado de outra Conta).
    usuario = papel === 'admin_rede' ? usuarioDaRede({ ...sessao, gruposAprovacao: [] }, [], null) : sessao

    const r = await actions.cancelarVendaCompletaAction(v.id, papel)

    assert.equal(r.ok, true, papel)
    assert.equal(await vendaExiste(v.id), false, papel)
  }
})

test('aux_adm com NF do Bling (ou digitada) em vendas.nota_fiscal_saida segue travado pelo papel, mesmo com a devolução Autorizada (#713 C2)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  for (const nf of ['9999', '1235']) {
    const c = await semearConta()
    const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: nf })
    usuario = c.operador

    const r = await actions.cancelarVendaCompletaAction(v.id, 'Teste')

    assert.deepEqual(r, { ok: false, error: MENSAGEM_DO_PAPEL, travada: true, nfDoBling: true }, nf)
    assert.equal(await vendaExiste(v.id), true, nf)
  }
})

test('#746 colisão com rascunho do Bling: NF do Bling com o número da NF do MOVA devolvida segue travada para o aux_adm, com o aviso do Bling; nada é apagado', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const c = await semearConta()
  const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234', blingNfeId: '987654321' })
  usuario = c.operador
  const antes = await estadoDaVenda(v)

  const t = await nfe.travaDoCancelamentoDaVendaComLiberacao(v.id)
  assert.ok(t.ok)
  assert.equal(t.trava, MENSAGEM_DO_PAPEL_COM_NUMERO)
  assert.equal(t.devolucaoQueLibera, null)
  assert.equal(t.nfDoBling, true)

  assert.deepEqual(await actions.cancelarVendaCompletaAction(v.id, 'Teste'), { ok: false, error: MENSAGEM_DO_PAPEL_COM_NUMERO, travada: true, nfDoBling: true })
  assert.equal(await vendaExiste(v.id), true)
  assert.deepEqual(await estadoDaVenda(v), antes)
})

test('#746 colisão com rascunho do Bling: admin_socio da mesma Conta cancela como hoje, porque o papel não trava', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const c = await semearConta()
  const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234', blingNfeId: '987654321' })
  usuario = await socioDaConta(c)

  assert.equal((await actions.cancelarVendaCompletaAction(v.id, 'Teste')).ok, true)
  assert.equal(await vendaExiste(v.id), false)
})

test('#746 colisão com rascunho do Bling, admin cancela: histórico da moto e log venda_cancelada citam a NF do MOVA devolvida (#713 C5)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const c = await semearConta()
  const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234', blingNfeId: '987654321' })
  usuario = await socioDaConta(c)

  assert.equal((await actions.cancelarVendaCompletaAction(v.id, 'Teste')).ok, true)

  const [historico] = await execRows(sql`select observacao from historico_estoque where moto_id = ${v.motoId}`)
  assert.match(historico.observacao, / — NF 1234 devolvida pela NF 1250 — /)
  const [log] = await execRows(sql`select detalhe from log_acoes where tipo = 'venda_cancelada' and detalhe->>'vendaId' = ${v.id}`)
  assert.equal(log.detalhe.nfVenda, '1234')
  assert.equal(log.detalhe.nfDevolucao, '1250')
})

test('#746 NF do MOVA morta com o número da venda: a NF da venda é do Bling ou digitada, e o aviso do Bling aparece (adendo de 11/12)', async () => {
  const c = await semearConta()
  const v = await semearVenda(c, { notaStatus: 'Cancelada', notaFiscalSaida: '1234' })
  usuario = c.operador

  const t = await nfe.travaDoCancelamentoDaVendaComLiberacao(v.id)
  assert.ok(t.ok)
  assert.equal(t.nfDoBling, true)
})

test('#746 limitação aceita (ADR-0014): NF do Bling com o número da NF do MOVA devolvida e sem rascunho registrado libera como o caso feliz', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const c = await semearConta()
  const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
  usuario = c.operador

  const t = await nfe.travaDoCancelamentoDaVendaComLiberacao(v.id)
  assert.ok(t.ok)
  assert.equal(t.trava, null)
  assert.deepEqual(t.devolucaoQueLibera, { notaNumero: '1234', devolucaoNumero: '1250' })
  assert.equal(t.nfDoBling, false)
  assert.equal((await actions.cancelarVendaCompletaAction(v.id, 'Teste')).ok, true)
  assert.equal(await vendaExiste(v.id), false)
})

test('chave ligada, NF viva autorizada e sem devolução: o Cancelar venda segue recusado com a orientação de hoje e nada é apagado (#713)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  for (const quem of ['aux_adm', 'admin_socio'] as const) {
    const c = await semearConta()
    const v = await semearVenda(c, { notaFiscalSaida: '1234' })
    usuario = quem === 'aux_adm' ? c.operador : await socioDaConta(c)
    const antes = await estadoDaVenda(v)

    const t = await nfe.travaDoCancelamentoDaVendaAction(v.id)
    assert.ok(t.ok, quem)
    assert.equal(t.devolucaoQueLibera, null, quem)
    assert.equal(t.trava?.startsWith(TRAVA_DA_NF_ANTIGA), true, quem)
    const r = await actions.cancelarVendaCompletaAction(v.id, 'Teste')
    assert.ok(!r.ok && r.error.startsWith(TRAVA_DA_NF_ANTIGA), quem)
    assert.equal(await vendaExiste(v.id), true, quem)
    assert.deepEqual(await estadoDaVenda(v), antes, quem)
  }
})

test('chave ligada, NF de saída em emissão e sem devolução: o Cancelar venda segue recusado com a orientação de emissão; nada é apagado (#713)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  for (const notaStatus of ['Enviando', 'Processando']) {
    const c = await semearConta()
    const v = await semearVenda(c, { notaStatus, notaFiscalSaida: '1234' })
    usuario = c.operador
    const antes = await estadoDaVenda(v)

    const t = await nfe.travaDoCancelamentoDaVendaAction(v.id)
    assert.equal(t.ok && t.trava?.startsWith(ORIENTACAO_DE_EMISSAO), true, notaStatus)
    const r = await actions.cancelarVendaCompletaAction(v.id, 'Teste')
    assert.ok(!r.ok && r.error.startsWith(ORIENTACAO_DE_EMISSAO), notaStatus)
    assert.equal(await vendaExiste(v.id), true, notaStatus)
    assert.deepEqual(await estadoDaVenda(v), antes, notaStatus)
  }
})

test('devolução Enviando ou Processando: a trava é a orientação da devolução em andamento; nada apagado (#713 C3)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  for (const devolucaoStatus of ['Enviando', 'Processando']) {
    const c = await semearConta()
    const v = await semearVenda(c, { devolucaoStatus })
    usuario = c.operador

    const t = await nfe.travaDoCancelamentoDaVendaAction(v.id)
    assert.equal(t.ok && t.trava, DEVOLVIDA_NA_TRAVA, devolucaoStatus)
    const r = await actions.cancelarVendaCompletaAction(v.id, 'Teste')
    assert.deepEqual(r, { ok: false, error: DEVOLVIDA_NA_TRAVA, travada: true, nfDoBling: false }, devolucaoStatus)
    assert.equal(await vendaExiste(v.id), true, devolucaoStatus)
  }
})

test('devolução Negada, Denegada, Cancelada ou Descartada: a trava segue a da NF, como no ADR-0014 (#713 C4)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  for (const devolucaoStatus of ['Negada', 'Denegada', 'Cancelada', 'Descartada']) {
    const c = await semearConta()
    const v = await semearVenda(c, { devolucaoStatus })
    usuario = { ...c.operador, papel: 'admin_socio', lojaId: null, gruposAcesso: [c.grupoId] }

    const t = await nfe.travaDoCancelamentoDaVendaAction(v.id)
    assert.equal(t.ok && t.trava?.startsWith('A NF 1234 está autorizada na SEFAZ. Cancele a NF antes'), true, devolucaoStatus)
  }
})

test('Conta B não cancela venda da Conta A com devolução Autorizada: mesma frase de id inexistente; venda e moto ficam como estão (#713 C6)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const a = await semearConta()
  const b = await semearConta()
  const v = await semearVenda(a, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
  usuario = b.operador

  const daOutraConta = await actions.cancelarVendaCompletaAction(v.id, 'Teste')
  const inexistente = await actions.cancelarVendaCompletaAction(randomUUID(), 'Teste')
  const travaDaOutra = await nfe.travaDoCancelamentoDaVendaAction(v.id)
  const travaDoInexistente = await nfe.travaDoCancelamentoDaVendaAction(randomUUID())

  assert.deepEqual(daOutraConta, { ok: false, error: 'Venda não encontrada' })
  assert.deepEqual(inexistente, daOutraConta)
  assert.deepEqual(travaDaOutra, travaDoInexistente)
  assert.equal(await vendaExiste(v.id), true)
  assert.deepEqual(await execRows(sql`select status from motos where id = ${v.motoId}`), [{ status: 'vendida' }])
})

test('#746 NF de outra Conta com o número da venda, devolvida e Autorizada, com a liberação ligada para todos: nada libera o aux_adm e nada da outra Conta sai na resposta', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const a = await semearConta()
  const b = await semearConta()
  // A NF morta de A só fixa o número da venda; a NF viva com esse número é de B, anexada à venda (#536).
  const v = await semearVenda(a, { notaStatus: 'Cancelada', notaFiscalSaida: '1234' })
  const nfDeB = await idDe(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, numero, serie, payload, data_autorizacao)
    values (${v.id}, ${v.numero}, ${b.grupoId}, ${randomUUID()}, 'Producao', 'Autorizada', '1234', '1', '{}'::jsonb, now() - interval '1 hour') returning id`)
  const devolucaoDeB = await idDe(sql`insert into notas_fiscais_devolucao (nota_original_id, grupo_id, venda_id, venda_numero, cliente_nome, id_externo, ambiente, status, numero, motivo, payload)
    values (${nfDeB}, ${b.grupoId}, ${v.id}, ${v.numero}, 'Cliente sintético', ${randomUUID()}, 'Producao', 'Autorizada', '1250', 'devolução do cliente', '{}'::jsonb) returning id`)
  usuario = a.operador
  const antes = await estadoDaVenda(v)
  const semNumero = 'Esta venda tem NF registrada. Cancelar venda com nota fiscal fica com os administradores; fale com o Cesar.'

  const trava = await nfe.travaDoCancelamentoDaVendaAction(v.id)
  const r = await actions.cancelarVendaCompletaAction(v.id, 'Teste')

  assert.deepEqual(trava, { ok: true, trava: semNumero, devolucaoQueLibera: null, nfDoBling: true })
  assert.deepEqual(r, { ok: false, error: semNumero, travada: true, nfDoBling: true })
  const visivel = JSON.stringify([trava, r])
  for (const alheio of [b.grupoId, b.contaId, nfDeB, devolucaoDeB, '1250']) assert.equal(visivel.includes(alheio), false, alheio)
  assert.equal(await vendaExiste(v.id), true)
  assert.deepEqual(await estadoDaVenda(v), antes)
  assert.deepEqual(await execRows(sql`select status from notas_fiscais_devolucao where id = ${devolucaoDeB}`), [{ status: 'Autorizada' }])
})

test('vendaId que não é UUID (pedido forjado): a trava e as notas respondem "Venda não encontrada", igual ao id inexistente (#715)', async () => {
  const c = await semearConta()
  await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
  usuario = c.operador

  const trava = await nfe.travaDoCancelamentoDaVendaAction('nao-uuid')
  const notas = await nfe.notasDaVendaAction('nao-uuid')
  const travaDoInexistente = await nfe.travaDoCancelamentoDaVendaAction(randomUUID())
  const notasDoInexistente = await nfe.notasDaVendaAction(randomUUID())

  assert.deepEqual(trava, { ok: false, error: 'Venda não encontrada' })
  assert.deepEqual(notas, { ok: false, error: 'Venda não encontrada' })
  assert.deepEqual(travaDoInexistente, trava)
  assert.deepEqual(notasDoInexistente, notas)
})

test('histórico da moto e log venda_cancelada citam a NF devolvida e a NF de devolução (#713 C5)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const c = await semearConta()
  const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
  usuario = c.operador

  assert.equal((await actions.cancelarVendaCompletaAction(v.id, 'Cliente desistiu')).ok, true)

  const [historico] = await execRows(sql`select observacao from historico_estoque where moto_id = ${v.motoId}`)
  assert.match(historico.observacao, / — NF 1234 devolvida pela NF 1250 — /)
  const [log] = await execRows(sql`select detalhe from log_acoes where tipo = 'venda_cancelada' and detalhe->>'vendaId' = ${v.id}`)
  assert.equal(log.detalhe.nfVenda, '1234')
  assert.equal(log.detalhe.nfDevolucao, '1250')
})

test('devolução Autorizada sem número: a frase da NF devolvida sai com "?", nunca "NF null", no histórico (#713)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const c = await semearConta()
  const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', devolucaoNumero: null, notaFiscalSaida: '1234' })
  usuario = c.operador

  assert.equal((await actions.cancelarVendaCompletaAction(v.id, 'Cliente desistiu')).ok, true)

  const [historico] = await execRows(sql`select observacao from historico_estoque where moto_id = ${v.motoId}`)
  assert.match(historico.observacao, / — NF 1234 devolvida pela NF \? — /)
})

test('vendedor não cancela venda com devolução Autorizada: frase de permissão, nada apagado (#713 C1)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const c = await semearConta()
  const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
  usuario = { ...c.operador, papel: 'vendedor' }

  assert.deepEqual(await actions.cancelarVendaCompletaAction(v.id, 'Teste'), { ok: false, error: 'Apenas administradores, sócios e auxiliares administrativos podem cancelar vendas' })
  assert.equal(await vendaExiste(v.id), true)
})

test('devoluções lidas para a trava: a Conta B não recebe a devolução da NF da Conta A; a Conta A recebe uma (#713 C6)', async () => {
  const a = await semearConta()
  const b = await semearConta()
  const v = await semearVenda(a, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
  const { devolucoesDasNotas } = await import('@/lib/notagateway/devolucao-banco')

  assert.deepEqual(await devolucoesDasNotas(db, b.operador, [v.notaId]), [])
  assert.equal((await devolucoesDasNotas(db, a.operador, [v.notaId])).length, 1)
})

test('liberação desligada: venda com devolução Autorizada segue travada com a orientação de antes; ligada, o mesmo pedido cancela (aux_adm e admin_socio, #713)', async () => {
  for (const quem of ['aux_adm', 'admin_socio'] as const) {
    await desligarLiberacao(db, CHAVE)
    const c = await semearConta()
    const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
    usuario = quem === 'aux_adm' ? c.operador : await socioDaConta(c)

    const t = await nfe.travaDoCancelamentoDaVendaComLiberacao(v.id)
    assert.ok(t.ok, quem)
    assert.equal(t.liberacaoGradualLigada, false, quem)
    assert.equal(t.devolucaoQueLibera, null, quem)
    assert.equal(t.trava?.startsWith(TRAVA_DA_NF_ANTIGA), true, quem)
    const recusada = await actions.cancelarVendaCompletaAction(v.id, 'Teste')
    assert.equal(recusada.ok ? '' : recusada.error.startsWith(TRAVA_DA_NF_ANTIGA), true, quem)
    assert.equal(await vendaExiste(v.id), true, quem)

    await ligarLiberacao(db, CHAVE, 'todos')
    const comLiberacao = await nfe.travaDoCancelamentoDaVendaComLiberacao(v.id)
    assert.ok(comLiberacao.ok, quem)
    assert.equal(comLiberacao.liberacaoGradualLigada, true, quem)
    assert.equal(comLiberacao.trava, null, quem)
    assert.equal((await actions.cancelarVendaCompletaAction(v.id, 'Teste')).ok, true, quem)
    assert.equal(await vendaExiste(v.id), false, quem)
  }
})

test('liberação desligada: devolução Enviando trava com a orientação da NF, não com a da devolução (#713)', async () => {
  const c = await semearConta()
  const v = await semearVenda(c, { devolucaoStatus: 'Enviando', notaFiscalSaida: '1234' })
  usuario = c.operador

  const t = await nfe.travaDoCancelamentoDaVendaAction(v.id)
  assert.ok(t.ok)
  assert.equal(t.trava?.startsWith(TRAVA_DA_NF_ANTIGA), true)
  assert.notEqual(t.trava, DEVOLVIDA_NA_TRAVA)
})

// Editar venda (#746): com NF do MOVA viva de produção, o número não troca; o resto da venda segue editável.
const FRASE_NF_TRAVADA = 'Esta NF foi emitida pelo MOVA: o número não muda aqui.'
const edicao = (notaFiscalSaida: string | null, extra: Record<string, unknown> = {}) => ({
  valor: '1000.00', dataVenda: '2026-12-10', pagamentos: [{ tipo: 'pix', valor: 1000 }], clienteNome: 'Cliente sintético', clienteCpf: '52998224725', notaFiscalSaida, ...extra,
}) as Parameters<typeof actions.editarVendaAction>[1]
const numeroDaVenda = async (id: string) => (await execRows(sql`select nota_fiscal_saida from vendas where id = ${id}`))[0].nota_fiscal_saida

test('#746 Editar venda com NF do MOVA viva de produção não troca o número: recusa com a frase e a venda fica como estava', async () => {
  const c = await semearConta()
  const v = await semearVenda(c, { notaFiscalSaida: '1234' })
  usuario = c.operador

  assert.deepEqual(await actions.editarVendaAction(v.id, edicao('9999')), { ok: false, erro: FRASE_NF_TRAVADA })
  assert.equal(await numeroDaVenda(v.id), '1234')
})

test('#746 Editar venda com NF do MOVA viva: manter o número e mudar outros campos segue permitido', async () => {
  const c = await semearConta()
  const v = await semearVenda(c, { notaFiscalSaida: '1234' })
  usuario = c.operador

  assert.equal((await actions.editarVendaAction(v.id, edicao('1234', { clienteNome: 'Cliente trocado' }))).ok, true)
  assert.equal(await numeroDaVenda(v.id), '1234')
  assert.deepEqual(await execRows(sql`select cliente_nome from vendas where id = ${v.id}`), [{ cliente_nome: 'Cliente trocado' }])
})

test('#746 Editar venda sem NF do MOVA viva (cancelada, ou só de homologação) troca o número', async () => {
  const c = await semearConta()
  const cancelada = await semearVenda(c, { notaStatus: 'Cancelada', notaFiscalSaida: '1234' })
  const homologacao = await semearVenda(c, { ambiente: 'Homologacao', notaFiscalSaida: '1234' })
  usuario = c.operador

  assert.equal((await actions.editarVendaAction(cancelada.id, edicao('9999'))).ok, true)
  assert.equal(await numeroDaVenda(cancelada.id), '9999')
  assert.equal((await actions.editarVendaAction(homologacao.id, edicao('9999'))).ok, true)
  assert.equal(await numeroDaVenda(homologacao.id), '9999')
})

test('#746 Conta B não edita a venda da Conta A com NF viva: "Venda não encontrada", igual a id inexistente, e o número não muda', async () => {
  const a = await semearConta()
  const b = await semearConta()
  const v = await semearVenda(a, { notaFiscalSaida: '1234' })
  usuario = b.operador

  const daOutraConta = await actions.editarVendaAction(v.id, edicao('9999'))
  assert.deepEqual(daOutraConta, { ok: false, erro: 'Venda não encontrada' })
  assert.deepEqual(await actions.editarVendaAction(randomUUID(), edicao('9999')), daOutraConta)
  assert.equal(await numeroDaVenda(v.id), '1234')
})

test('#746 listarVendas marca a venda com NF do MOVA viva de produção, e só ela: a tela trava o número pela mesma regra', async () => {
  const c = await semearConta()
  const viva = await semearVenda(c, { notaFiscalSaida: '1234' })
  const morta = await semearVenda(c, { notaStatus: 'Cancelada', notaFiscalSaida: '1234' })
  const doBling = await semearVenda(c, { notaStatus: 'Cancelada', notaFiscalSaida: '9999' })

  const linhas = await listarVendas({ lojaId: [c.lojaId] })
  const marca = (id: string) => linhas.find(l => l.id === id)?.nfVivaDeProducao

  assert.equal(marca(viva.id), true)
  assert.equal(marca(morta.id), false)
  assert.equal(marca(doBling.id), false)
})

test('#746 paridade: a NF viva que a lista marca (SQL) é a que a trava lê (notaVivaDeProducao), nos status da regra e numa NF de homologação', async () => {
  const c = await semearConta()
  // A regra é STATUS_MORTOS fora de Producao. Cada caso põe uma NF e confere a lista e o servidor contra o mesmo valor.
  const casos: [status: string, ambiente: string, viva: boolean][] = [
    ['Autorizada', 'Producao', true], ['Enviando', 'Producao', true], ['Processando', 'Producao', true], ['CancelamentoNegado', 'Producao', true],
    ['Negada', 'Producao', false], ['Denegada', 'Producao', false], ['Cancelada', 'Producao', false], ['Descartada', 'Producao', false],
    ['Autorizada', 'Homologacao', false],
  ]
  const feitas: { id: string; status: string; ambiente: string; viva: boolean }[] = []
  for (const [status, ambiente, viva] of casos) {
    const v = await semearVenda(c, { notaStatus: status, ambiente, notaFiscalSaida: '1234' })
    feitas.push({ id: v.id, status, ambiente, viva })
  }

  const linhas = await listarVendas({ lojaId: [c.lojaId] })
  for (const { id, status, ambiente, viva } of feitas) {
    const naLista = linhas.find(l => l.id === id)?.nfVivaDeProducao
    const noServidor = notaVivaDeProducao(await notasDaVendaParaTrava(db, id)) !== undefined
    assert.equal(naLista, viva, `lista: ${status} ${ambiente}`)
    assert.equal(noServidor, viva, `servidor: ${status} ${ambiente}`)
  }
})

test('#746 aviso do Bling com a liberação desligada: NF do Bling (9999) sem NF do MOVA viva mostra o aviso, e o papel segue travando (ADR-0014)', async () => {
  const c = await semearConta()
  // A NF do MOVA morta não trava: sobra o aviso do Bling e a trava do papel.
  const v = await semearVenda(c, { notaStatus: 'Cancelada', notaFiscalSaida: '9999' })
  usuario = c.operador

  const t = await nfe.travaDoCancelamentoDaVendaComLiberacao(v.id)
  assert.ok(t.ok)
  assert.equal(t.liberacaoGradualLigada, false)
  assert.equal(t.nfDoBling, true)
  assert.equal(t.devolucaoQueLibera, null)
  assert.equal(t.trava, MENSAGEM_DO_PAPEL)
})

test('#746 estado misto, rascunho do Bling com NF do MOVA viva sem devolução: a orientação da NF vem antes e o aviso do Bling não aparece, para aux_adm e sócio', async () => {
  for (const quem of ['aux_adm', 'admin_socio'] as const) {
    const c = await semearConta()
    const v = await semearVenda(c, { notaFiscalSaida: '1234', blingNfeId: '987654321' })
    usuario = quem === 'aux_adm' ? c.operador : await socioDaConta(c)
    const antes = await estadoDaVenda(v)

    const t = await nfe.travaDoCancelamentoDaVendaComLiberacao(v.id)
    assert.ok(t.ok, quem)
    assert.equal(t.trava?.startsWith(TRAVA_DA_NF_ANTIGA), true, quem)
    assert.equal(t.nfDoBling, false, quem)
    const r = await actions.cancelarVendaCompletaAction(v.id, 'Teste')
    assert.ok(!r.ok && r.error.startsWith(TRAVA_DA_NF_ANTIGA), quem)
    assert.equal(!r.ok && r.nfDoBling, false, quem)
    assert.equal(await vendaExiste(v.id), true, quem)
    assert.deepEqual(await estadoDaVenda(v), antes, quem)
  }
})

test('liberação ligada só para o grupo de outra Conta: a venda desta recebe a frase de hoje; venda, moto e NFs ficam como estão (#713)', async () => {
  const a = await semearConta()
  const b = await semearConta()
  const v = await semearVenda(a, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
  usuario = a.operador

  // A venda é da Conta de quem pergunta, então não é "Venda não encontrada": a frase é a de liberação desligada.
  await desligarLiberacao(db, CHAVE)
  const semLiberacao = await actions.cancelarVendaCompletaAction(v.id, 'Teste')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [b.grupoId])
  const deOutroGrupo = await actions.cancelarVendaCompletaAction(v.id, 'Teste')
  assert.deepEqual(deOutroGrupo, semLiberacao)
  assert.ok(!deOutroGrupo.ok && deOutroGrupo.error.startsWith(TRAVA_DA_NF_ANTIGA))
  assert.equal(await vendaExiste(v.id), true)
  assert.deepEqual(await execRows(sql`select status, disponibilidade from motos where id = ${v.motoId}`), [{ status: 'vendida', disponibilidade: 'vendida' }])
  assert.deepEqual(await execRows(sql`select venda_id, status from notas_fiscais_saida where id = ${v.notaId}`), [{ venda_id: v.id, status: 'Autorizada' }])
  assert.deepEqual(await execRows(sql`select venda_id, status from notas_fiscais_devolucao where id = ${v.devolucaoId}`), [{ venda_id: v.id, status: 'Autorizada' }])

  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.grupoId])
  assert.equal((await actions.cancelarVendaCompletaAction(v.id, 'Teste')).ok, true)
  assert.equal(await vendaExiste(v.id), false)
})

test('conferência do cancelar venda com erro inesperado: a tela recebe a frase genérica, e a causa vai ao log (#728)', async () => {
  usuario = null as unknown as Usuario
  const erros = capturarErros()
  try {
    const t = await nfe.travaDoCancelamentoDaVendaAction(randomUUID())
    assert.deepEqual(t, { ok: false, error: GENERICA })
    assert.ok(erros.some(args => args.some(a => String(a).includes("reading 'papel'"))), 'a causa vai ao log')
  } finally {
    // O console.error mockado por capturarErros() volta ao normal; sem isto o resto do arquivo fica mudo.
    mock.restoreAll()
  }
})

test('cancelar venda com a sessão que cai dentro da trava: cancelarVendaCompletaAction responde a frase genérica, e a causa vai ao log (#728)', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  const c = await semearConta()
  const v = await semearVenda(c, { devolucaoStatus: 'Autorizada', notaFiscalSaida: '1234' })
  usuario = c.operador
  // A 1ª leitura é a da action; a 2ª é a de exigirPapel, dentro da trava.
  leituras = 0
  sessaoCaiNaLeitura = 2
  const erros = capturarErros()
  try {
    assert.deepEqual(await actions.cancelarVendaCompletaAction(v.id, 'Teste'), { ok: false, error: GENERICA })
    assert.ok(erros.some(args => args.some(a => String(a).includes('sessão sem resposta do Supabase'))), 'a causa vai ao log')
  } finally {
    sessaoCaiNaLeitura = null
    mock.restoreAll()
  }
})

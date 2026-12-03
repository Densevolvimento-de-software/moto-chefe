// Teste de banco da página de Pendências de checklist (#449): os dois estados da liberação (desligada é
// "não encontrada" para todo papel, inclusive admin_geral; ligada, o vendedor segue "não encontrada") e o
// escopo de lojas (papel extra não amplia; admin vê o grupo).
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { NaoEncontrada, paginaPorConta } from '@/test/pagina-por-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { semearLoja, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { semearVendaComChecklists } from '@/test/semear-checklist'

const pagina = paginaPorConta('PEN449P')
const CHAVE = 'pendencias_checklist'
let Pagina: typeof import('./page')['default']
let base: Base

before(async () => {
  ;({ default: Pagina } = await import('./page'))
  base = await pagina.conta('A', '00000000004491')
})

// A trava segura cada teste e é solta antes do `after` do paginaPorConta: o pool só fecha quando não há
// cliente emprestado, então soltar a trava depois dele trava a suíte inteira.
async function comLiberacao(ligada: boolean, corpo: () => Promise<void>) {
  const soltar = await travarChaveDeTeste()
  try {
    if (ligada) await ligarLiberacao(pagina.db(), CHAVE, 'escolhidos', [base.grupoId])
    else await desligarLiberacao(pagina.db(), CHAVE)
    await corpo()
  } finally {
    await desligarLiberacao(pagina.db(), CHAVE)
    await soltar()
  }
}

// O `after` do paginaPorConta apaga os usuários da Conta, e pedido de venda ainda aponta para eles: as vendas
// que o teste grava saem antes, dentro do próprio teste.
async function apagarVendasDoGrupo(grupoId: string) {
  const db = pagina.db()
  const lojas = sql`(select id from lojas where grupo_id = ${grupoId})`
  await db.execute(sql`delete from documentos_assinatura where grupo_id = ${grupoId}`)
  await db.execute(sql`delete from vendas where loja_id in ${lojas}`)
  await db.execute(sql`delete from pedidos_venda where loja_id in ${lojas}`)
  await db.execute(sql`delete from motos where loja_id in ${lojas}`)
}

test('chave desligada: "não encontrada" para todo papel, inclusive admin_geral', () => comLiberacao(false, async () => {
  for (const papel of ['admin_geral', 'admin_socio', 'aux_adm', 'vendedor'] as const) {
    await assert.rejects(pagina.renderizarComo(Pagina, base, papel, `desligada-${papel}`), NaoEncontrada, papel)
  }
}))

test('chave ligada: vendedor segue "não encontrada"; aux_adm e os dois admins veem a página', () => comLiberacao(true, async () => {
  await assert.rejects(pagina.renderizarComo(Pagina, base, 'vendedor', 'ligada-vendedor'), NaoEncontrada)
  for (const papel of ['aux_adm', 'admin_socio', 'admin_geral'] as const) {
    const html = await pagina.renderizarComo(Pagina, base, papel, `ligada-${papel}`)
    assert.match(html, /Pendências de checklist/, papel)
  }
}))

const NAO_FREIOS = { modo: 'digital', respostas: { itens: { 'Freios em funcionamento': 'nao' } }, assinadoEm: '2026-09-02T10:00:00Z' } as const

test('papel extra não amplia o escopo: vendedor com aux_adm extra vê só a própria loja; admin vê o grupo', () => comLiberacao(true, async () => {
  const c = await pagina.conta('C', '00000000004493')
  const db = pagina.db()
  try {
    const modeloId = await semearModelo(db, `PEN449P modelo ${randomUUID()}`)
    await ligarLiberacao(db, CHAVE, 'escolhidos', [c.grupoId])
    const outraLoja = await semearLoja(db, c.grupoId, 'PEN449P Loja Outra')
    const vendedorId = await semearUsuario(db, c, { papel: 'vendedor', rotulo: 'vend-escopo' })
    const data = '2026-09-01T15:00:00Z'
    await semearVendaComChecklists(db, { base: c, modeloId }, { vendedorId, dataVenda: data, docs: [NAO_FREIOS] })
    await semearVendaComChecklists(db, { base: c, modeloId }, { vendedorId, dataVenda: data, docs: [NAO_FREIOS], alvo: { grupoId: c.grupoId, lojaId: outraLoja } })
    const { rows: [propria] } = await db.execute(sql`select nome from lojas where id = ${c.lojaId}`) as unknown as { rows: { nome: string }[] }

    const doVendedor = await pagina.renderizarComo(Pagina, c, 'vendedor', 'escopo-vend', ['aux_adm'])
    assert.ok(doVendedor.includes(propria.nome), 'a própria loja aparece')
    assert.ok(!doVendedor.includes('PEN449P Loja Outra'), 'papel extra não traz a outra loja')

    const doAdmin = await pagina.renderizarComo(Pagina, c, 'admin_socio', 'escopo-socio')
    assert.ok(doAdmin.includes('PEN449P Loja Outra'), 'admin vê as lojas do grupo')
  } finally {
    await apagarVendasDoGrupo(c.grupoId)
  }
}))

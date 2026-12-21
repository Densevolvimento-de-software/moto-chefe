// Teste de banco da página do Simulador (#91): cada Conta recebe só o custo do PIX do próprio grupo. As taxas e o frete
// são da loja (#882): o admin escolhe pelo `?loja=` (o seletor só aparece com 2 lojas ou mais) e os demais papéis veem
// a loja do cadastro, mesmo com `?loja=` forjado.
// O componente de cliente é trocado por um que só escreve o que recebeu: o rodapé só aparece depois
// de escolher o modelo, o que a renderização no servidor não faz.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { semearCd, semearLoja, type Base } from '@/test/semear-conta'

const pagina = paginaPorConta('SI091')
type Recebido = { modelos: { nome: string; valorMinimo: string }[]; taxas: { custoPixTaxa: number; taxasCartao: Record<string, number> }; lojasFrete: { id: string }[]; isAdmin: boolean; lojaUsuarioId: string | null }
const clienteMock = mock.module('./components/simulador-client', { namedExports: {
  SimuladorClient: ({ modelos, taxas, lojasFrete, isAdmin, lojaUsuarioId }: Recebido) => createElement('div', null,
    createElement('output', { id: 'modelos' }, JSON.stringify(modelos.map(m => [m.nome, m.valorMinimo]))),
    createElement('output', { id: 'custo-pix' }, String(taxas.custoPixTaxa)),
    createElement('output', { id: 'taxa-12x' }, String(taxas.taxasCartao['12'] ?? '')),
    createElement('output', { id: 'frete' }, JSON.stringify({ lojas: lojasFrete.map(l => l.id), isAdmin, lojaUsuarioId }))),
} })
after(() => clienteMock.restore())

let Pagina: typeof import('./page')['default']
const contas: Base[] = []

before(async () => {
  ;({ default: Pagina } = await import('./page'))
  contas.push(await pagina.conta('A', '00000000009101'), await pagina.conta('B', '00000000009102'), await pagina.conta('C', '00000000009103'))
  const [a, b] = contas
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${a.grupoId}, 0.002), (${b.grupoId}, 0.005)`)
})

const custoQueAPaginaPassa = async (base: Base, papel: 'admin_socio' | 'vendedor', rotulo: string) =>
  /<output id="custo-pix">([^<]*)<\/output>/.exec(await pagina.renderizarComo(Pagina, base, papel, rotulo))?.[1]

test('sócio e vendedor de cada Conta recebem só o custo do PIX do próprio grupo', async () => {
  const [a, b] = contas
  assert.equal(await custoQueAPaginaPassa(b, 'admin_socio', 'socio-b'), '0.005')
  assert.equal(await custoQueAPaginaPassa(a, 'admin_socio', 'socio-a'), '0.002')
  assert.equal(await custoQueAPaginaPassa(b, 'vendedor', 'vendedor-b'), '0.005')
  assert.equal(await custoQueAPaginaPassa(a, 'vendedor', 'vendedor-a'), '0.002')
})

test('grupo sem linha de taxas recebe 0', async () => {
  assert.equal(await custoQueAPaginaPassa(contas[2], 'admin_socio', 'socio-c'), '0')
})

// ─── Taxas e frete por loja (#882) ───────────────────────────────────────────────────────────────────────────────

const saida = (html: string, id: string) => new RegExp(`<output id="${id}">([^<]*)</output>`).exec(html)?.[1]
const seletor = (html: string) => /<select[^>]*aria-label="Loja"[^>]*>([\s\S]*?)<\/select>/.exec(html)?.[1]
const escolhidaNoSeletor = (html: string) => /<option[^>]*value="([^"]*)"[^>]*selected=""/.exec(seletor(html) ?? '')?.[1]
let chamadas = 0
const unico = (rotulo: string) => `${rotulo}-${++chamadas}`
const comLoja = (loja?: string) => () => Pagina({ searchParams: Promise.resolve({ loja }) })

// Duas lojas com 12x diferente: a da base a 9% e a segunda a 7%, no mesmo grupo e com o mesmo custo do PIX.
async function grupoComDuasLojas(nome: string, cnpj: string) {
  const base = await pagina.conta(nome, cnpj)
  const segunda = await semearLoja(pagina.db(), base.grupoId, `SI091 Segunda ${nome}`)
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${base.grupoId}, 0.003)`)
  await pagina.db().execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao) values (${base.lojaId}, '{"12": 0.09}'), (${segunda}, '{"12": 0.07}')`)
  return { base, segunda }
}

test('admin com 2 lojas: o seletor aparece, abre na primeira por nome e a loja escolhida define as taxas e o frete; o custo do PIX é o do grupo', async () => {
  const { base, segunda } = await grupoComDuasLojas('D', '00000000009104')
  const padrao = await pagina.renderizarComo(comLoja(), base, 'admin_socio', unico('socio-d'))
  assert.equal(escolhidaNoSeletor(padrao), base.lojaId)
  assert.equal(saida(padrao, 'taxa-12x'), '0.09')
  assert.equal(saida(padrao, 'custo-pix'), '0.003')
  assert.deepEqual(JSON.parse(saida(padrao, 'frete')!.replaceAll('&quot;', '"')), { lojas: [base.lojaId], isAdmin: false, lojaUsuarioId: base.lojaId })

  const daSegunda = await pagina.renderizarComo(comLoja(segunda), base, 'admin_socio', unico('socio-d'))
  assert.equal(escolhidaNoSeletor(daSegunda), segunda)
  assert.equal(saida(daSegunda, 'taxa-12x'), '0.07')
  assert.equal(saida(daSegunda, 'custo-pix'), '0.003')
  assert.deepEqual(JSON.parse(saida(daSegunda, 'frete')!.replaceAll('&quot;', '"')), { lojas: [segunda], isAdmin: false, lojaUsuarioId: segunda })
})

test('admin: ?loja= de outra Conta, CD, desativada ou lixo abre a loja padrão e não mostra a taxa da outra Conta', async () => {
  const { base } = await grupoComDuasLojas('E', '00000000009105')
  const outra = await grupoComDuasLojas('F', '00000000009106')
  await pagina.db().execute(sql`update configuracao_taxas_loja set taxas_cartao = '{"12": 0.5}' where loja_id = ${outra.segunda}`)
  const cd = await semearCd(pagina.db(), base.grupoId, 'SI091 CD E')
  const fechada = await semearLoja(pagina.db(), base.grupoId, 'SI091 Fechada E')
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${fechada}`)
  for (const pedida of [outra.segunda, outra.base.lojaId, cd, fechada, 'nao-e-uuid', '']) {
    const html = await pagina.renderizarComo(comLoja(pedida), base, 'admin_socio', unico('socio-e'))
    assert.equal(escolhidaNoSeletor(html), base.lojaId, pedida)
    assert.equal(saida(html, 'taxa-12x'), '0.09', pedida)
    assert.ok(!html.includes('0.5<'), pedida)
  }
})

test('vendedor com ?loja= de outra loja do grupo ou de outra Conta vê só a loja dele, sem seletor', async () => {
  const { base, segunda } = await grupoComDuasLojas('G', '00000000009107')
  const outra = await grupoComDuasLojas('H', '00000000009108')
  for (const [i, pedida] of [segunda, outra.base.lojaId].entries()) {
    const html = await pagina.renderizarComo(comLoja(pedida), base, 'vendedor', unico(`vendedor-g${i}`))
    assert.equal(seletor(html), undefined, pedida)
    assert.equal(saida(html, 'taxa-12x'), '0.09', pedida)
    assert.deepEqual(JSON.parse(saida(html, 'frete')!.replaceAll('&quot;', '"')), { lojas: [base.lojaId], isAdmin: false, lojaUsuarioId: base.lojaId }, pedida)
  }
})

test('admin com 1 loja: sem seletor, com as taxas da loja', async () => {
  const base = await pagina.conta('I', '00000000009109')
  await pagina.db().execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao) values (${base.lojaId}, '{"12": 0.04}')`)
  const html = await pagina.renderizarComo(comLoja(), base, 'admin_socio', unico('socio-i'))
  assert.equal(seletor(html), undefined)
  assert.equal(saida(html, 'taxa-12x'), '0.04')
})

// ─── Preço por loja (#882): o Simulador lista os modelos ativos da loja escolhida ───────────────────────────────────────

const modelosDaTela = (html: string) => JSON.parse((saida(html, 'modelos') ?? '[]').replaceAll('&quot;', '"')) as [string, string][]

test('os modelos e preços do Simulador são os da loja escolhida: admin troca pelo seletor, vendedor fica com a loja dele', async () => {
  const { base, segunda } = await grupoComDuasLojas('J', '00000000009110')
  const outra = await grupoComDuasLojas('K', '00000000009111')
  await pagina.db().execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, ativo) values
    (${base.lojaId}, 'SI091 A', 10000, true), (${base.lojaId}, 'SI091 B desativado', 11000, false),
    (${segunda}, 'SI091 A', 20000, true), (${segunda}, 'SI091 C só da segunda', 21000, true),
    (${outra.base.lojaId}, 'SI091 D da outra Conta', 99999, true)`)
  const daBase = await pagina.renderizarComo(comLoja(), base, 'admin_socio', unico('socio-j'))
  assert.deepEqual(modelosDaTela(daBase), [['SI091 A', '10000.00']])
  const daSegunda = await pagina.renderizarComo(comLoja(segunda), base, 'admin_socio', unico('socio-j'))
  assert.deepEqual(modelosDaTela(daSegunda), [['SI091 A', '20000.00'], ['SI091 C só da segunda', '21000.00']])
  // Loja de outra Conta no ?loja= cai na loja padrão: nada do preço da outra Conta chega ao HTML.
  const forjada = await pagina.renderizarComo(comLoja(outra.base.lojaId), base, 'admin_socio', unico('socio-j'))
  assert.deepEqual(modelosDaTela(forjada), [['SI091 A', '10000.00']])
  assert.ok(!forjada.includes('99999'))
  // Vendedor da base com ?loja= da segunda: vê só a dele.
  const vendedor = await pagina.renderizarComo(comLoja(segunda), base, 'vendedor', unico('vendedor-j'))
  assert.deepEqual(modelosDaTela(vendedor), [['SI091 A', '10000.00']])
})

// ─── Loja do cadastro fora do seletor (#916): desativada ou CD não vende, e a lista fica vazia ────────────────────────

test('vendedor com a loja do cadastro desativada ou CD vê a lista vazia, sem o preço dela nem o da outra loja', async () => {
  const { base, segunda } = await grupoComDuasLojas('L', '00000000009112')
  const cd = await semearCd(pagina.db(), base.grupoId, 'SI091 CD L')
  await pagina.db().execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, ativo) values
    (${base.lojaId}, 'SI091 DA DESATIVADA', 31000, true), (${cd}, 'SI091 DO CD', 32000, true), (${segunda}, 'SI091 DA SEGUNDA', 33000, true)`)
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${base.lojaId}`)
  // A sessão do teste não leva o tipo da loja, que na produção já barra o CD no menu: aqui o CD prova só a escolha da loja da tela.
  for (const [i, usuarioDaLoja] of [base, { ...base, lojaId: cd }].entries()) {
    const html = await pagina.renderizarComo(comLoja(segunda), usuarioDaLoja, 'vendedor', unico(`vendedor-l${i}`))
    assert.deepEqual(modelosDaTela(html), [], String(i))
    for (const texto of ['31000', '32000', '33000', 'SI091 DA SEGUNDA']) assert.ok(!html.includes(texto), `${i} ${texto}`)
  }
})

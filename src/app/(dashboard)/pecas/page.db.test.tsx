// Teste de banco da página /pecas com um CD no grupo (#631, PR4, ADR-0030): o estoque do catálogo abre numa loja comum, nunca no CD, e
// `?estoque=<CD>` cai no caminho de loja inválida de hoje. Loja desativada continua escolhível; quem é preso à loja fica na dele. Só a
// fronteira de fora é simulada (sessão, cookie e redirect, em `paginaPorConta`); os componentes de cliente viram props em JSON.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { cnpjDeTeste, semearCd, semearLoja, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const P = 'CD631K'
const pagina = paginaPorConta(P)
const stubs = [
  // A aba Vendas é a que abre para quem vende: o orçamento recebe a loja do estoque (`lojaId`) e o filtro, as lojas do seletor.
  mock.module('./components/orcamento-pecas-dialog', { namedExports: { OrcamentoPecasDialog: escreveProps('orcamento') } }),
  mock.module('./components/vendas-pecas-filtros', { namedExports: { VendasPecasFiltros: escreveProps('filtros') } }),
  // Usam o roteador do navegador, que a renderização do teste não tem; o que mostram não entra aqui.
  ...[
    ['./components/venda-peca-dialog', 'VendaPecaDialog'], ['./components/vendas-pecas-table', 'VendasPecasTable'],
    ['./components/pedidos-fabrica-tab', 'PedidosFabricaTab'], ['./components/peca-form', 'PecaForm'],
    ['./components/catalogo-table', 'CatalogoTable'], ['./components/loja-estoque-select', 'LojaEstoqueSelect'],
    ['./components/importar-planilha-pecas-dialog', 'ImportarPlanilhaPecasDialog'],
  ].map(([caminho, nome]) => mock.module(caminho, { namedExports: { [nome]: () => null } })),
]
after(() => { for (const m of stubs) m.restore() })

let Pagina: typeof import('./page')['default']
let comCd: Base
let cdId: string
let semCd: Base
let comDesativada: Base
let lojaDesativada: string

before(async () => {
  ;({ default: Pagina } = await import('./page'))
  comCd = await pagina.conta('A', cnpjDeTeste())
  cdId = await semearCd(pagina.db(), comCd.grupoId, `CD ${P}`)
  semCd = await pagina.conta('B', cnpjDeTeste())
  comDesativada = await pagina.conta('C', cnpjDeTeste())
  lojaDesativada = await semearLoja(pagina.db(), comDesativada.grupoId, `Fechada ${P}`)
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${lojaDesativada}`)
})

type Pedido = { papel: string; lojaId: string | null; estoque?: string; base?: Base }
async function abrir({ papel, lojaId, estoque, base = comCd }: Pedido) {
  pagina.entrar({ ...sessaoDe(base, papel, `${P}-${papel}-${lojaId}`, { lojaId, gruposAcesso: [base.grupoId] }), lojaTipo: lojaId === cdId ? 'cd' : 'loja', grupoLiberado: null, papeisExtras: [] }, base.grupoId)
  return renderToStaticMarkup(createElement('div', null, await Pagina({ searchParams: Promise.resolve(estoque ? { estoque } : {}) })))
}
const lojaDoCatalogo = async (pedido: Pedido) => propsDe<{ lojaId: string | null }>(await abrir(pedido), 'orcamento').lojaId

test('sócio com o CD no cadastro abre o catálogo numa loja comum, não no CD', async () => {
  assert.equal(await lojaDoCatalogo({ papel: 'admin_socio', lojaId: cdId }), comCd.lojaId)
})

test('sócio sem loja no cadastro abre o catálogo numa loja comum', async () => {
  assert.equal(await lojaDoCatalogo({ papel: 'admin_socio', lojaId: null }), comCd.lojaId)
})

test('?estoque=<CD> cai no caminho de loja inválida de hoje: nenhuma loja escolhida', async () => {
  assert.equal(await lojaDoCatalogo({ papel: 'admin_socio', lojaId: comCd.lojaId, estoque: cdId }), null)
})

test('?estoque=<loja desativada> segue valendo, como hoje', async () => {
  assert.equal(await lojaDoCatalogo({ papel: 'admin_socio', lojaId: comDesativada.lojaId, estoque: lojaDesativada, base: comDesativada }), lojaDesativada)
})

test('as lojas do seletor são só as ativas, sem o CD', async () => {
  const { lojas } = propsDe<{ lojas: { id: string }[] }>(await abrir({ papel: 'admin_socio', lojaId: comCd.lojaId }), 'filtros')
  assert.deepEqual(lojas.map(l => l.id), [comCd.lojaId])
})

test('aux_adm da loja comum, preso à loja, vê o estoque da dele', async () => {
  assert.equal(await lojaDoCatalogo({ papel: 'aux_adm', lojaId: comCd.lojaId }), comCd.lojaId)
})

test('grupo sem CD: o sócio abre na loja dele, como sempre (C19)', async () => {
  assert.equal(await lojaDoCatalogo({ papel: 'admin_socio', lojaId: semCd.lojaId, base: semCd }), semCd.lojaId)
})

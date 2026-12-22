// Teste de banco das três telas em que se escolhe o vendedor ao lançar (#1046): Showroom, ficha da moto e Peças. Cada uma é
// renderizada na sessão do aux_adm de um grupo com a opção desligada; o componente de cliente que recebe a lista vira um que
// escreve as props, e a página e as consultas rodam de verdade. Só a fronteira de fora é simulada (`paginaPorConta`).
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { sessaoDe } from '@/test/sessao'
import { cnpjDeTeste, idDoInsert, semearLoja, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'

const P = 'TELAS1046'
const pagina = paginaPorConta(P)
const stubs = [
  mock.module('./estoque/components/moto-table', { namedExports: { MotoTable: escreveProps('showroom') } }),
  mock.module('./estoque/[id]/components/moto-actions', { namedExports: { MotoActions: escreveProps('ficha') } }),
  mock.module('./pecas/components/venda-peca-dialog', { namedExports: { VendaPecaDialog: escreveProps('pecas') } }),
]
after(() => { for (const m of stubs) m.restore() })

type Tela = (props: { searchParams: Promise<Record<string, string>>; params: Promise<{ id: string }> }) => Promise<ReactNode>
let showroom: Tela
let ficha: Tela
let pecas: Tela
let base: Base
let motoId: string
let auxId: string
let vendedorDaLoja: string

before(async () => {
  // As páginas vêm antes da semente, como nos outros testes de página: o `db` do helper já está pronto quando ela roda.
  ;({ default: showroom } = await import('./estoque/page'))
  ;({ default: ficha } = await import('./estoque/[id]/page'))
  ;({ default: pecas } = await import('./pecas/page'))
  base = await pagina.conta('A', cnpjDeTeste())
  const outraLoja = await semearLoja(pagina.db(), base.grupoId, `L2 ${P}`)
  const pessoa = (papel: string, rotulo: string, lojaId = base.lojaId) =>
    semearUsuario(pagina.db(), { ...base, lojaId }, { papel, rotulo, comConta: true })
  auxId = await pessoa('aux_adm', 'aux')
  vendedorDaLoja = await pessoa('vendedor', 'vendl1')
  await pessoa('vendedor', 'vendl2', outraLoja)
  await pessoa('mecanico', 'mec')
  motoId = await idDoInsert(pagina.db(), sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${`${P}-${randomUUID()}`}, ${await semearModelo(pagina.db(), `${P} ${randomUUID()}`)}, ${base.lojaId}, 'CINZA', '1', 'montada', 'disponivel') returning id`)
})

async function abrirComoAux(tela: Tela) {
  pagina.entrar({ ...sessaoDe(base, 'aux_adm', auxId), grupoLiberado: null, papeisExtras: [] })
  return renderToStaticMarkup(createElement('div', null, await tela({ searchParams: Promise.resolve({}), params: Promise.resolve({ id: motoId }) })))
}
const ids = (pessoas: { id: string }[]) => pessoas.map(p => p.id).sort()
// Ele mesmo e o vendedor da loja dele; o vendedor da outra loja e o mecânico ficam fora.
const ESPERADOS = () => [auxId, vendedorDaLoja].sort()

test('Showroom: o aux_adm recebe como vendedores só ele e quem vende na loja dele', async () => {
  const html = await abrirComoAux(showroom)
  assert.deepEqual(ids(propsDe<{ usuarios: { id: string }[] }>(html, 'showroom').usuarios), ESPERADOS())
})

test('ficha da moto: o aux_adm recebe como vendedores só ele e quem vende na loja dele', async () => {
  const html = await abrirComoAux(ficha)
  assert.deepEqual(ids(propsDe<{ usuarios: { id: string }[] }>(html, 'ficha').usuarios), ESPERADOS())
})

test('Peças: o campo Responsável do aux_adm traz só ele e quem vende na loja dele', async () => {
  const html = await abrirComoAux(pecas)
  const { escolhaDoResponsavel } = propsDe<{ escolhaDoResponsavel: { opcoes: { id: string }[] } }>(html, 'pecas')
  assert.deepEqual(ids(escolhaDoResponsavel.opcoes), ESPERADOS())
})

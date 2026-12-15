// Teste de banco do Relatório Fábrica impresso (#631, PR3): a impressão segue a regra do menu da tela /relatorio-fabrica. Quem tem
// o CD como loja (ou o item bloqueado por pessoa) volta ao Dashboard; quem opera uma loja comum abre como sempre. Grupo ativo e
// consultas rodam de verdade no Postgres; só a sessão, o cookie e o redirect são simulados (paginaPorConta).
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, semearCd, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const P = 'CD631R'
const p = paginaPorConta(P)
let Page: typeof import('./page')['default']
let a: Base
let cdId: string

before(async () => {
  ;({ default: Page } = await import('./page'))
  a = await p.conta('A', cnpjDeTeste())
  cdId = await semearCd(p.db(), a.grupoId, `CD ${P}`)
})

const abrirComo = async (papel: string, extra: Record<string, unknown> = {}) => {
  p.entrar({ ...sessaoDe(a, papel, `${P}-${papel}`), ...extra }, a.grupoId)
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
}

test('aux_adm com o CD como loja volta ao Dashboard', async () => {
  await assert.rejects(abrirComo('aux_adm', { lojaId: cdId, lojaTipo: 'cd' }), /redirect \/dashboard/)
})

test('aux_adm de loja comum e admin_socio com o CD como loja abrem o relatório, como sempre', async () => {
  assert.match(await abrirComo('aux_adm', { lojaTipo: 'loja' }), /Relatório de Vendas — Fábrica/)
  assert.match(await abrirComo('admin_socio', { lojaId: cdId, lojaTipo: 'cd' }), /Relatório de Vendas — Fábrica/)
})

test('aux_adm com o Relatório Fábrica bloqueado por pessoa volta ao Dashboard', async () => {
  await assert.rejects(abrirComo('aux_adm', { lojaTipo: 'loja', modulosBloqueados: ['relatorio-fabrica'] }), /redirect \/dashboard/)
})

test('vendedor volta ao Dashboard', async () => {
  await assert.rejects(abrirComo('vendedor', { lojaTipo: 'loja' }), /redirect \/dashboard/)
})

// Teste de banco da folha impressa (#631, PR3): a impressão respeita o bloqueio por pessoa, como a tela /folha-pagamento. Grupo ativo
// e consultas rodam de verdade no Postgres; só a sessão, o cookie e o redirect são simulados (paginaPorConta).
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const P = 'CD631F'
const p = paginaPorConta(P)
let Page: typeof import('./page')['default']
let a: Base

before(async () => {
  ;({ default: Page } = await import('./page'))
  a = await p.conta('A', cnpjDeTeste())
})

const abrirComo = async (papel: string, extra: Record<string, unknown> = {}) => {
  p.entrar({ ...sessaoDe(a, papel, `${P}-${papel}`, { gruposAcesso: [a.grupoId] }), lojaTipo: 'loja', ...extra }, a.grupoId)
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
}

test('admin_socio com a Folha bloqueada por pessoa volta ao Dashboard', async () => {
  await assert.rejects(abrirComo('admin_socio', { modulosBloqueados: ['folha'] }), /redirect \/dashboard/)
})

test('admin_socio sem bloqueio abre a folha, como sempre', async () => {
  assert.match(await abrirComo('admin_socio'), /Folha de pagamento/)
})

test('aux_adm volta ao Dashboard, mesmo com a Folha liberada por pessoa', async () => {
  await assert.rejects(abrirComo('aux_adm', { modulosExtras: ['folha'] }), /redirect \/dashboard/)
})

// Teste de banco da página /caixa/novo (#631, PR3): quem tem o CD como loja volta ao Dashboard, e quem opera uma loja comum entra
// como sempre. Grupo ativo, lojas e categorias rodam de verdade no Postgres; só a sessão, o cookie e o redirect são simulados
// (paginaPorConta), e o formulário vira um marcador que mostra a loja que a página lhe passa.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, semearCd, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const P = 'CD631X'
const p = paginaPorConta(P)
const formulario = mock.module('./components/novo-lancamento-form', { namedExports: {
  NovoLancamentoForm: ({ lojaUsuarioId }: { lojaUsuarioId: string | null }) => createElement('output', { id: 'loja-do-form' }, String(lojaUsuarioId)),
} })
after(() => formulario.restore())

let Page: typeof import('./page')['default']
let a: Base
let cdId: string

before(async () => {
  ;({ default: Page } = await import('./page'))
  a = await p.conta('A', cnpjDeTeste())
  cdId = await semearCd(p.db(), a.grupoId, `CD ${P}`)
})

const entrarComo = (papel: string, extra: Record<string, unknown> = {}) =>
  p.entrar({ ...sessaoDe(a, papel, `${P}-${papel}`), ...extra }, a.grupoId)
const lojaDoFormulario = async () => /<output id="loja-do-form">([^<]*)<\/output>/.exec(renderToStaticMarkup(await Page()))?.[1]

test('aux_adm com o CD como loja volta ao Dashboard', async () => {
  entrarComo('aux_adm', { lojaId: cdId, lojaTipo: 'cd' })
  await assert.rejects(Page(), /redirect \/dashboard/)
})

// Mudou no PR4: a lista de lojas do formulário não traz o CD, então ele não pode ser a loja inicial (o formulário cai na 1ª da lista).
test('admin_socio e admin_geral com o CD como loja abrem o formulário, sem o CD como loja inicial', async () => {
  for (const papel of ['admin_socio', 'admin_geral']) {
    entrarComo(papel, { lojaId: cdId, lojaTipo: 'cd' })
    assert.equal(await lojaDoFormulario(), 'null', papel)
  }
})

test('aux_adm de loja comum abre o formulário na loja dele', async () => {
  entrarComo('aux_adm', { lojaTipo: 'loja' })
  assert.equal(await lojaDoFormulario(), a.lojaId)
})

test('vendedor volta ao Dashboard, mesmo com o Caixa liberado por pessoa: o papel de lançar é da action', async () => {
  entrarComo('vendedor', { lojaTipo: 'loja', modulosExtras: ['caixa'] })
  await assert.rejects(Page(), /redirect \/dashboard/)
})

test('aux_adm com o Caixa bloqueado por pessoa volta ao Dashboard', async () => {
  entrarComo('aux_adm', { lojaTipo: 'loja', modulosBloqueados: ['caixa'] })
  await assert.rejects(Page(), /redirect \/dashboard/)
})

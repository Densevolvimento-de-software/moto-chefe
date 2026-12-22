// Teste de banco da página /entrada (#993): quem pode mudar o preço de venda da peça existente na conferência é decidido no servidor
// pelo papel (o lápis, `podeEditarLapis`), e a página o entrega ao formulário como `podeMudarPreco`. aux_adm com a Entrada liberada
// vê o preço só como texto. Só a fronteira de fora é simulada (sessão, cookie e redirect, em `paginaPorConta`); o componente de
// cliente vira um que escreve as props que recebe.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { cnpjDeTeste, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const pagina = paginaPorConta('EN993P')
const stub = mock.module('./components/entrada-form', { namedExports: { EntradaForm: escreveProps('entradaForm') } })
after(() => stub.restore())

let Pagina: typeof import('./page')['default']
let base: Base

before(async () => {
  ;({ default: Pagina } = await import('./page'))
  base = await pagina.conta('A', cnpjDeTeste())
})

async function podeMudarPreco(papel: string, extra: Record<string, unknown> = {}) {
  const grupoInteiro = papel !== 'aux_adm'
  pagina.entrar({
    ...sessaoDe(base, papel, `EN993P-${papel}`, { lojaId: grupoInteiro ? null : base.lojaId, gruposAcesso: grupoInteiro ? [base.grupoId] : [] }),
    lojaTipo: 'loja', grupoLiberado: null, papeisExtras: [], ...extra,
  }, base.grupoId)
  const html = renderToStaticMarkup(createElement('div', null, await Pagina()))
  return propsDe<{ podeMudarPreco: boolean }>(html, 'entradaForm').podeMudarPreco
}

test('aux_adm com a Entrada liberada: a conferência mostra o preço da peça só como texto', async () => {
  assert.equal(await podeMudarPreco('aux_adm', { modulosExtras: ['entrada'] }), false)
})

test('admin_socio e admin_geral: a conferência deixa mudar o preço de venda da peça existente', async () => {
  assert.equal(await podeMudarPreco('admin_socio'), true)
  assert.equal(await podeMudarPreco('admin_geral'), true)
})

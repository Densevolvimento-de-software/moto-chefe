// Cabeçalho do Estoque por papel (#474): o admin_geral, que vê só o grupo ativo, lê o nome dele; o sócio, o texto
// da visão de grupos; o aux_adm, a loja própria. Página inteira renderizada contra o banco (renderizarComo): a
// sessão é simulada, grupo, lojas e consultas rodam de verdade.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { nomeDaLoja, nomeDoGrupo } from '@/test/nomes-de-loja-e-grupo'

const P = 'EST474'
const p = paginaPorConta(P)

let Page: typeof import('./page')['default']
let A: Awaited<ReturnType<typeof p.conta>>
let nomeDoGrupoDaConta = ''
let nomeDaLojaDaConta = ''

before(async () => {
  // Importado aqui: o módulo de banco lê DATABASE_URL, que o paginaPorConta define antes.
  ;({ default: Page } = await import('./page'))
  A = await p.conta('A', '47400000000909')
  nomeDoGrupoDaConta = await nomeDoGrupo(A.grupoId)
  nomeDaLojaDaConta = await nomeDaLoja(A.lojaId)
})

const pagina = () => Page({ searchParams: Promise.resolve({}) })

test('admin_geral: o subtítulo da tela do Estoque diz "Motos do grupo" com o nome do grupo ativo', async () => {
  const html = await p.renderizarComo(pagina, A, 'admin_geral', 'geral')
  assert.ok(html.includes(`Motos do grupo ${nomeDoGrupoDaConta}`), `cabeçalho do admin_geral sem o nome do grupo ativo: "${nomeDoGrupoDaConta}"`)
})

test('admin_socio: o subtítulo da tela do Estoque segue o texto da visão de grupos', async () => {
  const html = await p.renderizarComo(pagina, A, 'admin_socio', 'socio')
  assert.ok(html.includes('Motos das lojas dos grupos que você vê.'))
})

test('aux_adm: o subtítulo da tela do Estoque diz a loja própria', async () => {
  const html = await p.renderizarComo(pagina, A, 'aux_adm', 'aux')
  assert.ok(html.includes(`Motos da loja ${nomeDaLojaDaConta}`))
})

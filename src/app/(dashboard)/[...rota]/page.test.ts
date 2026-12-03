import test from 'node:test'
import assert from 'node:assert/strict'
import RotaInexistente from './page'

// notFound() lança um erro com digest NEXT_HTTP_ERROR_FALLBACK;404: é o que mostra a página não encontrada do sistema.
test('URL que nenhuma rota casa: a página chama notFound() e cai na mesma tela das rotas desligadas', () => {
  assert.throws(
    () => RotaInexistente(),
    (erro: unknown) => (erro as { digest?: string }).digest?.startsWith('NEXT_HTTP_ERROR_FALLBACK;404') === true,
  )
})

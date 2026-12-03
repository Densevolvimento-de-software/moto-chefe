import test from 'node:test'
import assert from 'node:assert/strict'
import * as apiRaiz from './api/route'
import * as apiCoringa from './api/[...rota]/route'
import * as avaliarCoringa from './avaliar/[codigo]/[...rota]/route'
import AssinarSemToken from './assinar/page'
import AssinarCoringa from './assinar/[token]/[...rota]/page'
import AdesaoCoringa from './adesao/[...rota]/page'
import AvaliarSemCodigo from './avaliar/page'
import LoginCoringa from './(auth)/login/[...rota]/page'

// Página que chama notFound(): o erro tem o digest que o Next usa para mostrar o 404 da área.
function chamaNotFound(pagina: () => unknown): boolean {
  try {
    pagina()
    return false
  } catch (erro) {
    return (erro as { digest?: string }).digest?.startsWith('NEXT_HTTP_ERROR_FALLBACK;404') === true
  }
}

test('API sem rota: GET e POST respondem 404 em JSON, sem passar pelo login', async () => {
  for (const modulo of [apiRaiz, apiCoringa]) {
    for (const metodo of [modulo.GET, modulo.POST]) {
      const resposta = await metodo()
      assert.equal(resposta.status, 404)
      assert.equal(resposta.headers.get('content-type')?.startsWith('application/json'), true)
    }
  }
})

test('área pública sem a rota: assinar, adesao e login chamam notFound() (404 da própria área)', () => {
  assert.equal(chamaNotFound(AssinarSemToken), true, 'assinar')
  assert.equal(chamaNotFound(AssinarCoringa), true, 'assinar/[token]/x')
  assert.equal(chamaNotFound(AdesaoCoringa), true, 'adesao/x')
  assert.equal(chamaNotFound(AvaliarSemCodigo), true, 'avaliar')
  assert.equal(chamaNotFound(LoginCoringa), true, 'login/x')
})

test('link de avaliação com caminho a mais: 404 em texto simples, sem login', async () => {
  const resposta = await avaliarCoringa.GET()
  assert.equal(resposta.status, 404)
  assert.equal(resposta.headers.get('content-type')?.startsWith('text/plain'), true)
})

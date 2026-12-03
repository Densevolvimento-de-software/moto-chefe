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

// Confere só o erro que notFound() lança (digest NEXT_HTTP_ERROR_FALLBACK;404). Não confere a tela nem o roteamento:
// isso é provado por curl e navegador na Etapa 6.
function lancaNotFound(pagina: () => unknown): boolean {
  try {
    pagina()
    return false
  } catch (erro) {
    return (erro as { digest?: string }).digest?.startsWith('NEXT_HTTP_ERROR_FALLBACK;404') === true
  }
}

test('handlers de API sem rota devolvem 404 em JSON quando chamados direto', async () => {
  for (const modulo of [apiRaiz, apiCoringa]) {
    for (const metodo of [modulo.GET, modulo.POST]) {
      const resposta = await metodo()
      assert.equal(resposta.status, 404)
      assert.equal(resposta.headers.get('content-type')?.startsWith('application/json'), true)
    }
  }
})

test('páginas de assinar, adesao, avaliar e login lançam o erro de notFound() quando chamadas direto', () => {
  assert.equal(lancaNotFound(AssinarSemToken), true, 'assinar')
  assert.equal(lancaNotFound(AssinarCoringa), true, 'assinar/[token]/x')
  assert.equal(lancaNotFound(AdesaoCoringa), true, 'adesao/x')
  assert.equal(lancaNotFound(AvaliarSemCodigo), true, 'avaliar')
  assert.equal(lancaNotFound(LoginCoringa), true, 'login/x')
})

test('handler de avaliar com caminho a mais devolve 404 em texto simples quando chamado direto', async () => {
  const resposta = await avaliarCoringa.GET()
  assert.equal(resposta.status, 404)
  assert.equal(resposta.headers.get('content-type')?.startsWith('text/plain'), true)
})

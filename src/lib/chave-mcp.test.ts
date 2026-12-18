import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const FRASE_SEM_HTTPS = 'A chave do mcp.ai precisa ser a URL do endpoint, começando com https://'
const URL_DE_TESTE = 'https://mcp.invalido.test/mcp/segredo-ficticio'

async function carregar() {
  const [{ cifrarChaveMcp, cifrarUrlMcp }, { decifrar }, { RecusaUsuario }] = await Promise.all([
    import('./chave-mcp'), import('./cripto'), import('./resultado-action'),
  ])
  return { cifrarChaveMcp, cifrarUrlMcp, decifrar, RecusaUsuario }
}

test('a URL cifrada não guarda o texto e abre de volta com a chave do cofre', async () => {
  const { cifrarUrlMcp, decifrar } = await carregar()
  const cifrada = cifrarUrlMcp(URL_DE_TESTE)
  assert.ok(!cifrada.includes('segredo-ficticio'))
  assert.equal(decifrar(cifrada).toString('utf8'), URL_DE_TESTE)
})

test('URL sem https recusa com a frase do Editar grupo', async () => {
  const { cifrarUrlMcp, cifrarChaveMcp, RecusaUsuario } = await carregar()
  assert.throws(() => cifrarUrlMcp('http://mcp.invalido.test/x'), new RecusaUsuario(FRASE_SEM_HTTPS))
  assert.throws(() => cifrarChaveMcp({ mcpaiEndpointUrl: 'mcp.invalido.test/x' }), new RecusaUsuario(FRASE_SEM_HTTPS))
})

test('campo em branco não mexe na coluna, remover apaga e URL nova vem cifrada (sem espaços nas pontas)', async () => {
  const { cifrarChaveMcp, decifrar } = await carregar()
  assert.equal(cifrarChaveMcp({}), undefined)
  assert.equal(cifrarChaveMcp({ mcpaiEndpointUrl: '   ' }), undefined)
  assert.equal(cifrarChaveMcp({ mcpaiRemover: true, mcpaiEndpointUrl: URL_DE_TESTE }), null)
  const nova = cifrarChaveMcp({ mcpaiEndpointUrl: `  ${URL_DE_TESTE} ` })
  assert.equal(typeof nova, 'string')
  assert.equal(decifrar(nova as string).toString('utf8'), URL_DE_TESTE)
})

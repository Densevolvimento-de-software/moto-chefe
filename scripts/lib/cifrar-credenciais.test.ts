import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { cifrar, decifrar, pacoteCifrado } from '../../src/lib/cripto'
import { cifradoPorOutraChave } from '../../src/test/cifrado-por-outra-chave'
import {
  COLUNAS_CREDENCIAL, colunasParaReverter, contarColuna, linhasDoStatus, motivoDeRecusa, nomeDaColuna, planejarAplicar, planejarReverter, situacaoDoValor,
  type ColunaCredencial, type LinhaDaColuna,
} from './cifrar-credenciais'

const CHAVE = 'a'.repeat(64)
beforeEach(() => { process.env.CERT_MASTER_KEY = CHAVE })

const PARA_CIFRAR: ColunaCredencial = { tabela: 'tabela_a', coluna: 'segredo', chave: 'id', acao: 'cifrar', reverte: true }
const PARA_APAGAR: ColunaCredencial = { tabela: 'tabela_b', coluna: 'token', chave: 'id', acao: 'apagar', reverte: false }
const linha = (id: string, valor: string | null): LinhaDaColuna => ({ id, valor })

test('a lista tem as colunas de cifrar e de apagar, sem repetir tabela.coluna', () => {
  const nomes = COLUNAS_CREDENCIAL.map(nomeDaColuna)
  assert.equal(new Set(nomes).size, nomes.length)
  assert.equal(COLUNAS_CREDENCIAL.filter(c => c.acao === 'cifrar').length, 4)
  assert.equal(COLUNAS_CREDENCIAL.filter(c => c.acao === 'apagar').length, 3)
  assert.ok(nomes.includes('lojas.fabrica_senha'))
  assert.ok(COLUNAS_CREDENCIAL.every(c => c.chave.length > 0))
})

test('o --reverter só pega as 3 colunas do Bling: a senha da fábrica (cifrada desde antes) e o Kommo ficam de fora', () => {
  assert.deepEqual(colunasParaReverter(COLUNAS_CREDENCIAL).map(nomeDaColuna), [
    'grupos.bling_client_secret', 'bling_config.access_token', 'bling_config.refresh_token',
  ])
  assert.deepEqual(colunasParaReverter([PARA_CIFRAR, PARA_APAGAR]), [PARA_CIFRAR])
})

test('situacaoDoValor separa vazio, texto puro, cifrado que abre e cifrado que não abre', () => {
  assert.equal(situacaoDoValor(null), 'vazio')
  assert.equal(situacaoDoValor(''), 'vazio')
  assert.equal(situacaoDoValor('segredo'), 'texto-puro')
  // Texto puro com dois ":" ou com cara de JWT não é pacote.
  assert.equal(situacaoDoValor('a:b:c'), 'texto-puro')
  assert.equal(situacaoDoValor('eyJhbGciOi.eyJzdWIiOi.assinatura'), 'texto-puro')
  assert.equal(situacaoDoValor(cifrar('segredo')), 'cifrado-abre')
  assert.equal(situacaoDoValor(cifradoPorOutraChave('segredo')), 'cifrado-nao-abre')
})

test('contarColuna conta as linhas por situação', () => {
  const c = contarColuna([
    linha('1', 'puro-1'), linha('2', 'puro-2'), linha('3', cifrar('x')), linha('4', cifradoPorOutraChave('y')), linha('5', null), linha('6', ''),
  ])
  assert.deepEqual(c, { total: 6, comValor: 4, textoPuro: 2, cifradoAbre: 1, cifradoNaoAbre: 1 })
})

test('planejarAplicar cifra só o texto puro, e cada pacote volta ao valor original', () => {
  const linhas = [linha('1', 'puro-1'), linha('2', cifrar('ja-cifrado')), linha('3', null), linha('4', ''), linha('5', 'puro-5')]
  const passos = planejarAplicar(PARA_CIFRAR, linhas)
  assert.deepEqual(passos.map(p => p.id), ['1', '5'])
  for (const p of passos) {
    assert.equal(pacoteCifrado(p.novo ?? ''), true)
    assert.equal(decifrar(p.novo as string).toString('utf8'), p.antigo)
  }
  assert.deepEqual(passos.map(p => p.antigo), ['puro-1', 'puro-5'])
})

test('planejarAplicar é idempotente: sobre o que já foi cifrado não sobra passo', () => {
  const primeiro = planejarAplicar(PARA_CIFRAR, [linha('1', 'puro-1'), linha('2', 'puro-2')])
  const depois = primeiro.map(p => linha(p.id, p.novo))
  assert.deepEqual(planejarAplicar(PARA_CIFRAR, depois), [])
})

test('planejarAplicar apaga todo valor da coluna de apagar, cifrado ou não, e ignora o vazio', () => {
  const pacote = cifrar('x')
  const passos = planejarAplicar(PARA_APAGAR, [linha('1', 'puro'), linha('2', pacote), linha('3', null), linha('4', '')])
  assert.deepEqual(passos, [{ id: '1', antigo: 'puro', novo: null }, { id: '2', antigo: pacote, novo: null }])
})

test('planejarReverter devolve o texto puro do cifrado que abre e não mexe no resto', () => {
  const pacote = cifrar('segredo:com:dois-pontos')
  const passos = planejarReverter(PARA_CIFRAR, [linha('1', pacote), linha('2', 'ja-puro'), linha('3', null)])
  assert.deepEqual(passos, [{ id: '1', antigo: pacote, novo: 'segredo:com:dois-pontos' }])
})

test('planejarReverter recusa o valor que, aberto, ainda parece um pacote (cifrado duas vezes)', () => {
  const duplo = cifrar(cifrar('x'))
  assert.throws(() => planejarReverter(PARA_CIFRAR, [linha('1', duplo)]), /Conferência falhou em tabela_a\.segredo/)
})

test('motivoDeRecusa nomeia a coluna e a contagem do cifrado que não abre, sem valor nenhum', () => {
  const nao = cifradoPorOutraChave('valor-sigiloso-xyz')
  const status = [
    { coluna: PARA_CIFRAR, contagem: contarColuna([linha('1', nao), linha('2', 'puro-sigiloso-abc')]) },
    { coluna: PARA_APAGAR, contagem: contarColuna([linha('1', nao)]) },
  ]
  const motivo = motivoDeRecusa(status)
  assert.ok(motivo)
  assert.match(motivo, /tabela_a\.segredo \(1\)/)
  // A coluna de apagar não decifra nada: o pacote ali não conta como chave errada.
  assert.doesNotMatch(motivo, /tabela_b/)
  for (const proibido of [nao, 'valor-sigiloso-xyz', 'puro-sigiloso-abc']) assert.equal(motivo.includes(proibido), false)
  assert.equal(motivoDeRecusa([{ coluna: PARA_CIFRAR, contagem: contarColuna([linha('1', 'puro'), linha('2', cifrar('x'))]) }]), null)
})

test('linhasDoStatus mostra as contagens por tabela.coluna e nenhum valor', () => {
  const nao = cifradoPorOutraChave('valor-sigiloso-xyz')
  const linhas = linhasDoStatus([
    { coluna: PARA_CIFRAR, contagem: contarColuna([linha('1', 'puro-sigiloso-abc'), linha('2', cifrar('y')), linha('3', nao), linha('4', null)]) },
    { coluna: PARA_APAGAR, contagem: contarColuna([linha('1', 'token-sigiloso-def'), linha('2', null)]) },
  ])
  assert.equal(linhas.length, 2)
  assert.match(linhas[0], /^tabela_a\.segredo: total 4, texto puro 1, cifrado que abre 1, cifrado que não abre 1$/)
  assert.match(linhas[1], /^tabela_b\.token: total 2, com valor 1 \(o --aplicar apaga\)$/)
  const tudo = linhas.join('\n')
  for (const proibido of [nao, 'valor-sigiloso-xyz', 'puro-sigiloso-abc', 'token-sigiloso-def']) assert.equal(tudo.includes(proibido), false)
})

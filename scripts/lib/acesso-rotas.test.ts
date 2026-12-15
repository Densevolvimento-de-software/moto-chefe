import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ITENS, type ItemNav } from '../../src/lib/navegacao'
import { CHAVE_DOS_TESTES } from '../../src/test/semear-liberacao'
import { ROTAS_MATRIZ, USUARIOS_MATRIZ, destinoSemAcesso, esperado, falhaDaVisita, usuariosDaMatriz } from './acesso-rotas'
import { ROTA_PAINEL_FABRICA } from '../../src/lib/painel-fabrica'
import { PAPEL_FABRICA } from '../../src/lib/login-fabrica'

test('a matriz cobre toda rota da tabela de navegação e os 6 papéis do seed', () => {
  for (const i of ITENS.filter(i => !i.semTela)) assert.ok(ROTAS_MATRIZ.includes(i.href), i.href)
  assert.deepEqual(USUARIOS_MATRIZ.map(u => u.papel), ['admin_geral', 'admin_socio', 'aux_adm', 'vendedor', 'mecanico', 'motorista'])
})

test('permissão sem tela (Gerenciar cargos) não vira rota da matriz (#617)', () => {
  const semTela = ITENS.filter(i => i.semTela)
  assert.ok(semTela.length > 0)
  for (const i of semTela) assert.ok(!ROTAS_MATRIZ.includes(i.href), i.href)
})

test('o esperado segue a regra do papel', () => {
  assert.equal(esperado('admin_geral', '/admin/grupos'), 'abre')
  assert.equal(esperado('admin_socio', '/admin/grupos'), 'volta')
  // Lojas: o admin_socio só lê, e a página abre (#632); aux_adm e os demais voltam.
  assert.equal(esperado('admin_geral', '/admin/lojas'), 'abre')
  assert.equal(esperado('admin_socio', '/admin/lojas'), 'abre')
  assert.equal(esperado('aux_adm', '/admin/lojas'), 'volta')
  assert.equal(esperado('vendedor', '/admin/lojas'), 'volta')
  assert.equal(esperado('vendedor', '/admin/kommo'), 'volta')
  // Bling e Kommo: só admin_geral, igual às actions (#579).
  assert.equal(esperado('admin_socio', '/admin/bling'), 'volta')
  assert.equal(esperado('admin_socio', '/admin/kommo'), 'volta')
  assert.equal(esperado('vendedor', '/dashboard'), 'abre')
})

const v = (caminhoFinal: string, extra: Partial<Parameters<typeof falhaDaVisita>[1]> = {}) =>
  ({ href: '/admin/grupos', caminhoFinal, status: 200, telaDeErro: false, ...extra })

test('sem permissão: passa só voltando ao Dashboard sem tela de erro (#579)', () => {
  assert.equal(falhaDaVisita('volta', v('/dashboard')), null)
  assert.equal(falhaDaVisita('volta', v('/admin/grupos', { telaDeErro: true })), 'mostrou "Erro ao carregar a página"')
  assert.equal(falhaDaVisita('volta', v('/admin/grupos')), 'sem permissão e ficou em /admin/grupos')
})

test('com permissão: passa abrindo a própria rota', () => {
  assert.equal(falhaDaVisita('abre', v('/admin/grupos')), null)
  assert.equal(falhaDaVisita('abre', v('/dashboard')), 'com permissão e foi para /dashboard')
  assert.equal(falhaDaVisita('abre', v('/login')), 'caiu no /login')
  assert.equal(falhaDaVisita('abre', v('/admin/grupos', { status: 500 })), 'status 500')
})

test('a lista de usuários pode vir de fora (cópia local, #594); sem ela, os do seed', () => {
  assert.deepEqual(usuariosDaMatriz(undefined), USUARIOS_MATRIZ)
  const lista = [{ email: 'x@a.com', papel: 'vendedor', rotulo: 'x***@a.com' }]
  assert.deepEqual(usuariosDaMatriz(JSON.stringify(lista)), lista)
  assert.throws(() => usuariosDaMatriz('[{"email":"x@a.com"}]'), /MATRIZ_USUARIOS/)
  assert.throws(() => usuariosDaMatriz('[]'), /MATRIZ_USUARIOS/)
})

test('login da fábrica (#901): só o painel abre; toda outra rota tem que terminar no painel', () => {
  assert.equal(esperado(PAPEL_FABRICA, ROTA_PAINEL_FABRICA), 'abre')
  assert.equal(esperado(PAPEL_FABRICA, '/dashboard'), 'volta')
  assert.equal(destinoSemAcesso(PAPEL_FABRICA), ROTA_PAINEL_FABRICA)
  assert.equal(destinoSemAcesso('vendedor'), '/dashboard')
  assert.equal(falhaDaVisita('volta', v(ROTA_PAINEL_FABRICA), destinoSemAcesso(PAPEL_FABRICA)), null)
  assert.equal(falhaDaVisita('volta', v('/dashboard'), destinoSemAcesso(PAPEL_FABRICA)), 'sem permissão e ficou em /dashboard')
})

// Nenhum item real tem liberação gradual ainda: o item fictício entra em ITENS só enquanto o teste roda.
const ITEM_FICTICIO: ItemNav = {
  id: 'tela-ficticia', href: '/tela-ficticia', label: 'Tela fictícia', icon: ITENS[0].icon, categoria: 'gestao',
  papeis: ['admin_geral', 'admin_socio', 'aux_adm'], regraPropria: true, soPeloPapel: true, liberacao: CHAVE_DOS_TESTES,
}
function comItemFicticio(corpo: () => void) {
  ITENS.push(ITEM_FICTICIO)
  try { corpo() } finally { ITENS.splice(ITENS.indexOf(ITEM_FICTICIO), 1) }
}

test('rota com liberação gradual (#363): a matriz roda com a liberação desligada e espera "não encontrado" para todo papel', () => comItemFicticio(() => {
  for (const papel of ['admin_geral', 'admin_socio', 'aux_adm', 'vendedor']) {
    assert.equal(esperado(papel, ITEM_FICTICIO.href), 'nao_encontrada', papel)
  }
}))

test('o login da fábrica vai ao painel antes da página: na rota com liberação, o esperado é voltar', () => comItemFicticio(() => {
  assert.equal(esperado(PAPEL_FABRICA, ITEM_FICTICIO.href), 'volta')
}))

test('"não encontrado" (decisão do Luis na #363): 404, ou 200 com a tela de não encontrado na própria rota', () => {
  const rota = { href: '/tela-ficticia', caminhoFinal: '/tela-ficticia', telaDeErro: false, telaNaoEncontrada: false }
  assert.equal(falhaDaVisita('nao_encontrada', { ...rota, status: 404 }), null)
  assert.equal(falhaDaVisita('nao_encontrada', { ...rota, status: 200, telaNaoEncontrada: true }), null)
  assert.equal(falhaDaVisita('nao_encontrada', { ...rota, status: 200 }), 'esperava "não encontrado" e veio status 200 sem a tela de não encontrado')
  assert.equal(
    falhaDaVisita('nao_encontrada', { ...rota, status: 200, telaNaoEncontrada: true, caminhoFinal: '/dashboard' }),
    'esperava "não encontrado" e foi para /dashboard')
  assert.equal(
    falhaDaVisita('nao_encontrada', { ...rota, status: 200, telaDeErro: true }),
    'mostrou "Erro ao carregar a página"')
})

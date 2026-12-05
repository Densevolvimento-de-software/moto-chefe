import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filtrosDoShowroom, paramsDoShowroom } from './showroom-filtros'

// A escolha de lojas chega já validada (filtroDeLoja, em lojasDaTelaDoShowroom): aqui só a regra da tela sobre ela.
// A validação contra as lojas visíveis e ativas está nos testes de banco (showroom-lojas.db.test.ts).
const grupo = ['loja-1', 'loja-2']
const socio = { papel: 'admin_socio', lojaId: null }
const vendedor = { papel: 'vendedor', lojaId: 'loja-2' }
const semEscolha = { escopo: grupo, escolhidas: [] }

test('escolha validada vale para admin e para não-admin', () => {
  assert.deepEqual(filtrosDoShowroom({}, socio, { escopo: grupo, escolhidas: ['loja-1'] }).lojaId, ['loja-1'])
  assert.deepEqual(filtrosDoShowroom({}, vendedor, { escopo: grupo, escolhidas: ['loja-1'] }).lojaId, ['loja-1'])
})

test('sem escolha: admin vê o escopo inteiro, os demais a própria loja', () => {
  assert.deepEqual(filtrosDoShowroom({}, socio, semEscolha).lojaId, grupo)
  assert.deepEqual(filtrosDoShowroom({}, { papel: 'admin_geral', lojaId: null }, semEscolha).lojaId, grupo)
  assert.deepEqual(filtrosDoShowroom({}, vendedor, semEscolha).lojaId, ['loja-2'])
  assert.deepEqual(filtrosDoShowroom({}, { papel: 'aux_adm', lojaId: null }, semEscolha).lojaId, [], 'sem loja, nada')
})

test('o parâmetro cru da loja na URL não decide o filtro', () => {
  assert.deepEqual(filtrosDoShowroom({ loja: 'loja-de-outra-conta' }, socio, semEscolha).lojaId, grupo)
})

test('demais filtros: cada parâmetro vai para o campo certo; ordem ou direção fora da lista caem no padrão', () => {
  const f = filtrosDoShowroom(
    { status: 'caixa,montada', disponibilidade: 'disponivel', modelo: 'm1', cor: 'PRETO', q: 'ABC', transf: '1', ord: 'cor', dir: 'desc' },
    socio, semEscolha,
  )
  assert.deepEqual(f, {
    status: ['caixa', 'montada'], disponibilidade: ['disponivel'], excluirVendidas: true, chassiBusca: 'ABC',
    lojaId: grupo, modeloId: ['m1'], cor: ['PRETO'], apenasTransferencia: true, ord: 'cor', dir: 'desc',
  })
  const padrao = filtrosDoShowroom({ ord: 'preco', dir: 'x' }, socio, semEscolha)
  assert.equal(padrao.ord, 'modelo')
  assert.equal(padrao.dir, 'asc')
  assert.equal(padrao.disponibilidade, undefined)
})

test('paramsDoShowroom repassa só os filtros preenchidos', () => {
  assert.equal(paramsDoShowroom({ q: 'ABC', loja: 'loja-1', ord: 'cor' }), 'q=ABC&loja=loja-1')
  assert.equal(paramsDoShowroom({}), '')
})

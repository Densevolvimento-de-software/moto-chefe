import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clienteDaApi, clienteDoCadastroOuSolto, type DadosDoComprador } from './api-leitura-cliente'

const dados = (extra: Partial<DadosDoComprador> = {}): DadosDoComprador => ({
  nome: ' Fulano Sintético ', tipoPessoa: 'fisica', documento: '12345678909', email: '', telefone: '(35) 91111-2222',
  logradouro: 'Rua Sintética', numero: '10', complemento: '  ', bairro: 'Centro', cep: '37500-000', cidade: 'Cidade Sintética', uf: 'MG',
  ...extra,
})

test('sai sem espaço nas pontas, documento com pontuação, telefone e CEP só dígitos; vazio sai nulo', () => {
  assert.deepEqual(clienteDaApi(dados()), {
    nome: 'Fulano Sintético', tipoPessoa: 'fisica', documento: '123.456.789-09', email: null, telefone: '35911112222',
    endereco: { logradouro: 'Rua Sintética', numero: '10', complemento: null, bairro: 'Centro', cep: '37500000', cidade: 'Cidade Sintética', uf: 'MG' },
  })
})

test('sem nome, sem documento e sem telefone não há comprador: o tipo de pessoa sozinho não conta', () => {
  assert.equal(clienteDaApi({ nome: null, documento: null, telefone: null, tipoPessoa: 'fisica' }), null)
  assert.equal(clienteDaApi({ nome: '  ', documento: '', telefone: '( ) -', tipoPessoa: 'juridica' }), null)
})

test('um só de nome, documento ou telefone já é comprador', () => {
  assert.equal(clienteDaApi({ nome: 'Fulano Sintético' })?.nome, 'Fulano Sintético')
  assert.equal(clienteDaApi({ documento: '12345678909' })?.documento, '123.456.789-09')
  assert.equal(clienteDaApi({ telefone: '35911112222' })?.telefone, '35911112222')
})

test('sem tipo gravado, o documento diz o tipo: CNPJ é jurídica; tamanho estranho sai como gravado e sem tipo', () => {
  const cnpj = clienteDaApi(dados({ tipoPessoa: null, documento: '12345678000195' }))
  assert.equal(cnpj?.documento, '12.345.678/0001-95')
  assert.equal(cnpj?.tipoPessoa, 'juridica')
  assert.equal(clienteDaApi(dados({ tipoPessoa: null }))?.tipoPessoa, 'fisica')
  const estranho = clienteDaApi(dados({ tipoPessoa: null, documento: '123' }))
  assert.equal(estranho?.documento, '123')
  assert.equal(estranho?.tipoPessoa, null)
})

test('tipo gravado válido vale; tipo gravado fora da lista cai no documento', () => {
  assert.equal(clienteDaApi(dados({ tipoPessoa: 'juridica', documento: null }))?.tipoPessoa, 'juridica')
  assert.equal(clienteDaApi(dados({ tipoPessoa: 'outro', documento: '12345678000195' }))?.tipoPessoa, 'juridica')
})

test('cadastro ligado vale inteiro: o que falta nele não é completado pelos campos soltos', () => {
  const cliente = clienteDoCadastroOuSolto(dados({ nome: 'Nome do Cadastro', telefone: null }), { nome: 'Nome Solto', telefone: '35922223333' })
  assert.equal(cliente?.nome, 'Nome do Cadastro')
  assert.equal(cliente?.telefone, null)
})

test('sem cadastro valem os campos soltos; o que o registro não guarda sai nulo, com o endereço sempre presente', () => {
  assert.deepEqual(clienteDoCadastroOuSolto(null, { nome: 'Nome Solto', tipoPessoa: 'juridica', documento: '12345678000195' }), {
    nome: 'Nome Solto', tipoPessoa: 'juridica', documento: '12.345.678/0001-95', email: null, telefone: null,
    endereco: { logradouro: null, numero: null, complemento: null, bairro: null, cep: null, cidade: null, uf: null },
  })
  assert.equal(clienteDoCadastroOuSolto(null, { nome: null, documento: null, tipoPessoa: 'fisica' }), null)
})

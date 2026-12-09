import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cnpjValido, cpfValido } from '../../src/lib/documento'
import { gerarCpf } from './seed-dados'
import {
  cepFalso, cnpjFalso, cpfFalso, DOMINIO_FALSO_EMAIL, documentoFalso, emailFalso, falsoDe, falsosDoTipo, identidadeDe,
  idExternoFalso, mascaraDigitos, nomeFalso, placaFalsa, semValores, telefoneFalso,
} from './anonimizacao'

test('CPF falso tem dígitos verificadores válidos, com e sem pontuação', () => {
  for (const chave of ['111.222.333-44', '52998224725', 'x', 'y']) {
    assert.equal(cpfValido(cpfFalso(chave, false)), true)
    assert.equal(cpfValido(cpfFalso(chave, true)), true)
  }
  assert.match(cpfFalso('52998224725', true), /^\d{3}\.\d{3}\.\d{3}-\d{2}$/)
  assert.match(cpfFalso('52998224725', false), /^\d{11}$/)
})

test('CNPJ falso tem dígitos verificadores válidos e filial 0001', () => {
  for (const chave of ['11.222.333/0001-81', 'a', 'b']) {
    const nu = cnpjFalso(chave, false)
    assert.equal(cnpjValido(nu), true)
    assert.equal(nu.slice(8, 12), '0001')
  }
})

test('documento falso mantém o tamanho do original: CPF vira CPF, CNPJ vira CNPJ', () => {
  assert.equal(documentoFalso('529.982.247-25', 'k').length, 14)
  assert.equal(documentoFalso('11222333000181', 'k').length, 14)
  assert.equal(cnpjValido(documentoFalso('11222333000181', 'k')), true)
})

test('valor que não é CPF nem CNPJ vira outro valor da mesma forma (sem placeholder fixo, que repetiria)', () => {
  const f = documentoFalso('isento', 'k')
  assert.equal(f.length, 6)
  assert.match(f, /^[a-z]{6}$/)
  assert.notEqual(documentoFalso('isento', 'k'), documentoFalso('outro', 'k'))
})

test('mesmo original gera o mesmo falso; originais diferentes geram falsos diferentes', () => {
  assert.equal(falsoDe('nome', 'Maria Silva'), falsoDe('nome', 'Maria Silva'))
  assert.notEqual(falsoDe('nome', 'Maria Silva'), falsoDe('nome', 'Joao Souza'))
  assert.equal(falsoDe('doc', '52998224725'), falsoDe('doc', '52998224725'))
})

test('nenhum falso sai igual ao original', () => {
  const casos: [Parameters<typeof falsoDe>[0], string][] = [
    ['doc', '52998224725'], ['nome', 'Pessoa Teste 1234'], ['email', 'pessoa.0000@exemplo.invalid'],
    ['tel', '35999990000'], ['cep', '37000000'], ['cep', '37000-000'], ['id_externo', 'anon-abc'],
    ['numero', '100'], ['placa', 'ABC1D23'], ['ie', '0000000000000'], ['pix_aleatoria', 'x'],
  ]
  for (const [tipo, original] of casos) {
    assert.notEqual(falsoDe(tipo, original), original, `${tipo} repetiu o original`)
  }
})

test('e-mail falso usa o domínio reservado .invalid', () => {
  const e = emailFalso('alguem@exemplo.com.br')
  assert.ok(e.endsWith(`@${DOMINIO_FALSO_EMAIL}`))
  assert.doesNotMatch(e, /exemplo\.com/)
})

test('telefone falso preserva a máscara e a quantidade de dígitos', () => {
  const f = telefoneFalso('(35) 99999-1234', 'c')
  assert.match(f, /^\(\d{2}\) \d{5}-\d{4}$/)
  assert.equal(mascaraDigitos('a1b2', 'z').replace(/\d/g, ''), 'ab')
})

test('CEP falso mantém os 5 primeiros dígitos (região), troca o sufixo e preserva a máscara', () => {
  const sem = cepFalso('37001234', 'c')
  assert.match(sem, /^37001\d{3}$/)
  assert.notEqual(sem, '37001234')
  assert.match(cepFalso('37001-234', 'c'), /^37001-\d{3}$/)
  assert.equal(cepFalso('37001234', 'c'), sem, 'mesmo original, mesmo falso')
})

test('placa falsa segue o padrão Mercosul LLLNLNN', () => {
  assert.match(placaFalsa('x'), /^[A-Z]{3}\d[A-Z]\d{2}$/)
})

test('id externo falso é prefixado e diferente para originais diferentes', () => {
  assert.match(idExternoFalso('123'), /^anon-[0-9a-f]{24}$/)
  assert.notEqual(idExternoFalso('123'), idExternoFalso('124'))
})

test('nome falso segue o formato Pessoa Teste NNNNNN (seis dígitos)', () => {
  assert.match(nomeFalso('Maria'), /^Pessoa Teste \d{6}$/)
})

test('CPF com e sem máscara é a mesma identidade: mesmo número falso, máscara de cada original', () => {
  const comMascara = '529.982.247-25'
  const semMascara = '52998224725'
  assert.equal(identidadeDe('doc', comMascara), semMascara)
  assert.equal(identidadeDe('doc', semMascara), semMascara)
  assert.equal(identidadeDe('doc', 'isento'), 'isento')
  const mapa = falsosDoTipo('doc', [comMascara, semMascara])
  const a = mapa.get(comMascara)!
  const b = mapa.get(semMascara)!
  assert.match(a, /^\d{3}\.\d{3}\.\d{3}-\d{2}$/)
  assert.match(b, /^\d{11}$/)
  assert.equal(a.replace(/\D/g, ''), b)
})

test('20 mil nomes distintos recebem 20 mil falsos distintos, nenhum igual ao próprio original', () => {
  const nomes = Array.from({ length: 20000 }, (_, i) => `Cliente ${i}`)
  const mapa = falsosDoTipo('nome', nomes)
  assert.equal(mapa.size, nomes.length)
  assert.equal(new Set(mapa.values()).size, nomes.length)
  for (const n of nomes) assert.notEqual(mapa.get(n), n)
})

test('CPFs falsos são únicos e não repetem os CPFs reservados (usuários de teste)', () => {
  const reservados = new Set(Array.from({ length: 16 }, (_, i) => gerarCpf(i + 1)))
  const originais = Array.from({ length: 3000 }, (_, i) => String(10_000_000_000 + i * 7919).padStart(11, '0'))
  const mapa = falsosDoTipo('doc', originais, reservados)
  const fakes = [...mapa.values()].map(f => f.replace(/\D/g, ''))
  assert.equal(new Set(fakes).size, originais.length)
  for (const f of fakes) assert.equal(reservados.has(f), false)
  for (const f of fakes) assert.equal(cpfValido(f), true)
})

test('semValores tira os valores de uma mensagem de erro do Postgres', () => {
  const msg = 'duplicate key value violates unique constraint "clientes_conta_cpf_key" Key (conta_id, cpf)=(abc-123, 52998224725) already exists.'
  const limpa = semValores(msg)
  assert.doesNotMatch(limpa, /52998224725|abc-123/)
  assert.match(limpa, /Key \(…\)=\(…\)/)
})

test('CEP e telefone com e sem máscara são a mesma identidade: mesmo número falso, máscara de cada original', () => {
  const mapa = falsosDoTipo('cep', ['01310-100', '01310100'])
  const a = mapa.get('01310-100')!
  const b = mapa.get('01310100')!
  assert.equal(a.replace(/\D/g, ''), b)
  assert.match(a, /^\d{5}-\d{3}$/)
  assert.match(b, /^\d{8}$/)
})

test('falso numérico nunca repete um valor original de outro tipo (CPF reservado entre tipos)', () => {
  const telefones = ['(11) 99999-0001', '(11) 99999-0002']
  const cpfs = ['529.982.247-25']
  const reservados = new Set(telefones.map(t => t.replace(/\D/g, '')))
  const cpfFalsos = falsosDoTipo('doc', cpfs, reservados)
  for (const [, falso] of cpfFalsos) assert.equal(reservados.has(falso.replace(/\D/g, '')), false)
})

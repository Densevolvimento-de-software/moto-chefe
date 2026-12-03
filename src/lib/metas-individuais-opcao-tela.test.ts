// Regras da tela Metas individuais (#441): o que cada linha de grupo mostra e o texto da confirmação.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linhaDoGrupo, textoDaConfirmacao } from './metas-individuais-opcao-tela'

const LIGADO = { id: 'g1', nome: 'Grupo Sul', contaNome: 'Conta A', ligada: true }
const DESLIGADO = { id: 'g2', nome: 'Grupo Norte', contaNome: 'Conta B', ligada: false }

test('grupo ligado mostra Ligada e o botão Desligar; desligado mostra Desligada e o botão Ligar', () => {
  assert.deepEqual(linhaDoGrupo(LIGADO), { id: 'g1', nome: 'Grupo Sul', conta: 'Conta A', ligada: true, situacao: 'Ligada', acao: 'Desligar' })
  assert.deepEqual(linhaDoGrupo(DESLIGADO), { id: 'g2', nome: 'Grupo Norte', conta: 'Conta B', ligada: false, situacao: 'Desligada', acao: 'Ligar' })
})

test('confirmação de ligar diz o grupo e que vale na hora', () => {
  const c = textoDaConfirmacao(true, 'Grupo Norte')
  assert.equal(c.titulo, 'Ligar metas individuais?')
  assert.equal(c.rotuloEnviar, 'Ligar')
  assert.match(c.texto, /Grupo Norte/)
  assert.match(c.texto, /Vale na hora/)
})

test('confirmação de desligar diz que o card some e que as metas ficam guardadas', () => {
  const c = textoDaConfirmacao(false, 'Grupo Sul')
  assert.equal(c.titulo, 'Desligar metas individuais?')
  assert.equal(c.rotuloEnviar, 'Desligar')
  assert.match(c.texto, /Grupo Sul/)
  assert.match(c.texto, /O card some/)
  assert.match(c.texto, /ficam guardadas/)
})

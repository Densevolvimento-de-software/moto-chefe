// Regra dos três estados da Liberação gradual (#361). Sem banco: a leitura do estado fica na casca.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CHAVE_DOS_TESTES } from '@/test/semear-liberacao'
import { liberadaNoGrupo, montarLinhas } from './liberacao-gradual-regra'

const CHAVE = CHAVE_DOS_TESTES
const A = 'grupo-a'
const B = 'grupo-b'

test('sem linha, a liberação vale desligada para qualquer grupo', () => {
  assert.equal(liberadaNoGrupo(undefined, A), false)
})

test('desligada não libera nem o grupo que estaria na lista', () => {
  assert.equal(liberadaNoGrupo({ estado: 'desligada', gruposEscolhidos: [A] }, A), false)
})

test('escolhidos libera só os grupos da lista', () => {
  const linha = { estado: 'escolhidos' as const, gruposEscolhidos: [A] }
  assert.equal(liberadaNoGrupo(linha, A), true)
  assert.equal(liberadaNoGrupo(linha, B), false)
})

test('escolhidos com lista vazia não libera ninguém', () => {
  assert.equal(liberadaNoGrupo({ estado: 'escolhidos', gruposEscolhidos: [] }, A), false)
})

test('todos libera qualquer grupo, inclusive o que não estava na lista', () => {
  const linha = { estado: 'todos' as const, gruposEscolhidos: [] }
  assert.equal(liberadaNoGrupo(linha, A), true)
  assert.equal(liberadaNoGrupo(linha, 'grupo-criado-depois'), true)
})

test('montarLinhas descarta a chave que não está na lista do código', () => {
  const mapa = montarLinhas([{ chave: 'chave_removida', estado: 'todos', grupoId: null }])
  assert.equal(mapa.size, 0)
})

test('montarLinhas junta os grupos escolhidos de cada chave e ignora os da chave órfã', () => {
  const mapa = montarLinhas([
    { chave: CHAVE, estado: 'escolhidos', grupoId: A },
    { chave: 'chave_removida', estado: 'escolhidos', grupoId: B },
  ])
  assert.deepEqual(mapa.get(CHAVE), { estado: 'escolhidos', gruposEscolhidos: [A] })
})

test('montarLinhas de liberação sem grupo fica com lista vazia', () => {
  const mapa = montarLinhas([{ chave: CHAVE, estado: 'escolhidos', grupoId: null }])
  assert.deepEqual(mapa.get(CHAVE), { estado: 'escolhidos', gruposEscolhidos: [] })
})

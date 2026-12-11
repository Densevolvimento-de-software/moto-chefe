import { test } from 'node:test'
import assert from 'node:assert/strict'
import { redirect } from 'next/navigation'
import { DrizzleQueryError } from 'drizzle-orm'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ForaDaProducao } from './ambiente'
import { NfeRecusada } from './client'
import { ERRO_GENERICO, fraseParaTela } from './erro-tela'

test('recusa nossa, recusa da NG e frase documentada da NG vão à tela, sem log', (t) => {
  const erros = t.mock.method(console, 'error', () => {})
  assert.equal(fraseParaTela(new RecusaUsuario('Nota não encontrada'), true, '[teste]'), 'Nota não encontrada')
  assert.equal(fraseParaTela(new NfeRecusada('Nota Gateway recusou a nota: x'), true, '[teste]'), 'Nota Gateway recusou a nota: x')
  assert.equal(fraseParaTela(new Error('Nota Gateway com erro interno (500): x'), true, '[teste]'), 'Nota Gateway com erro interno (500): x')
  assert.equal(fraseParaTela(new Error('Falha ao consultar a nota: HTTP 400'), true, '[teste]'), 'Falha ao consultar a nota: HTTP 400')
  assert.equal(erros.mock.callCount(), 0)
})

test('frase de ambiente segue o papel de quem chamou', (t) => {
  t.mock.method(console, 'error', () => {})
  assert.equal(fraseParaTela(new ForaDaProducao(), false, '[teste]'), 'Fora da produção, a Nota Gateway só roda em homologação. Peça à administração.')
})

test('a consulta da carta de correção que falhou vai à tela com a frase documentada da NG', (t) => {
  const erros = t.mock.method(console, 'error', () => {})
  assert.equal(fraseParaTela(new Error('Falha ao consultar a carta de correção: HTTP 500'), true, '[teste]'), 'Falha ao consultar a carta de correção: HTTP 500')
  assert.equal(erros.mock.callCount(), 0)
})

test('erro sem frase (rede, banco) não vai à tela: a frase fica nula e o motivo vai ao log com a origem', (t) => {
  const erros = t.mock.method(console, 'error', () => {})
  assert.equal(fraseParaTela(new TypeError('fetch failed'), true, '[nf-teste]'), null)
  assert.deepEqual(erros.mock.calls.map(c => c.arguments), [['[nf-teste]', 'fetch failed']])
})

test('erro do Drizzle vai ao log só com a causa do Postgres, sem o SQL nem os params', (t) => {
  const erros = t.mock.method(console, 'error', () => {})
  assert.equal(fraseParaTela(new DrizzleQueryError('select segredo from x', ['segredo'], new Error('uuid inválido')), false, '[teste]'), null)
  assert.deepEqual(erros.mock.calls.map(c => c.arguments), [['[teste]', 'uuid inválido']])
})

test('o redirect do Next (sessão expirada) sai do tratamento: não vira frase nem log', (t) => {
  const erros = t.mock.method(console, 'error', () => {})
  const desvio = (() => { try { redirect('/login') } catch (e) { return e } throw new Error('redirect não lançou') })()
  assert.match((desvio as { digest?: string }).digest ?? '', /^NEXT_REDIRECT;/)
  assert.throws(() => fraseParaTela(desvio, true, '[teste]'), (e: unknown) => e === desvio)
  assert.equal(erros.mock.callCount(), 0)
})

test('a frase genérica é a mesma de sempre', () => {
  assert.equal(ERRO_GENERICO, 'Não foi possível concluir. Tente de novo.')
})

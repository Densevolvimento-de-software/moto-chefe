import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ambienteDaNg, ambienteLiberado, divergenciaDeAmbiente, ForaDaProducao, mensagemDeErroDaNg } from './ambiente'
import { ErroDaNg } from './erro-da-ng'

const ABRA_ADMIN = 'Fora da produção, a Nota Gateway só roda em homologação: troque o ambiente do grupo em Admin → Notas fiscais'
const PECA_ADMIN = 'Fora da produção, a Nota Gateway só roda em homologação. Peça à administração.'

test('erro de ambiente: quem administra a NF vê onde trocar o ambiente; quem só opera a venda recebe a frase da administração', () => {
  const erro = new ForaDaProducao()
  assert.equal(erro.message, ABRA_ADMIN)
  assert.equal(mensagemDeErroDaNg(erro, true), ABRA_ADMIN)
  assert.equal(mensagemDeErroDaNg(erro, false), PECA_ADMIN)
})

test('outro erro segue com a mensagem dele, sem a frase de ambiente, para quem for', () => {
  assert.equal(mensagemDeErroDaNg(new Error('Consultar Empresa: falhou'), false), 'Consultar Empresa: falhou')
  assert.equal(mensagemDeErroDaNg(new Error('Consultar Empresa: falhou'), true), 'Consultar Empresa: falhou')
})

test('homologação passa em qualquer lugar: produção, preview e máquina de dev', () => {
  for (const vercelEnv of ['production', 'preview', 'development', undefined]) {
    assert.equal(ambienteLiberado('Homologacao', vercelEnv), true, String(vercelEnv))
  }
})

test('produção só passa no app publicado em produção', () => {
  assert.equal(ambienteLiberado('Producao', 'production'), true)
  for (const vercelEnv of ['preview', 'development', undefined]) {
    assert.equal(ambienteLiberado('Producao', vercelEnv), false, String(vercelEnv))
  }
})

test('ambiente da nota diferente do grupo: orienta a voltar o ambiente; igual: nada', () => {
  assert.equal(divergenciaDeAmbiente('Producao', 'Producao', 'cancelá-la'), null)
  assert.equal(
    divergenciaDeAmbiente('Producao', 'Homologacao', 'cancelá-la'),
    'Esta nota é de produção e o grupo está em homologação. Volte o ambiente em Admin, Notas fiscais, para cancelá-la',
  )
})

test('ambiente gravado vira um dos dois da NG; qualquer outro valor é homologação, que nunca vale na SEFAZ', () => {
  assert.equal(ambienteDaNg('Producao'), 'Producao')
  assert.equal(ambienteDaNg('Homologacao'), 'Homologacao')
  assert.equal(ambienteDaNg(''), 'Homologacao')
})

test('erro da Nota Gateway: quem administra vê o texto dela; quem só opera vê a forma da lista ou o status', () => {
  const erro = new ErroDaNg('Nota Gateway recusou a nota: corpo cru', 'Nota Gateway recusou a nota: HTTP 400')
  assert.equal(mensagemDeErroDaNg(erro, true), 'Nota Gateway recusou a nota: corpo cru')
  assert.equal(mensagemDeErroDaNg(erro, false), 'Nota Gateway recusou a nota: HTTP 400')
})

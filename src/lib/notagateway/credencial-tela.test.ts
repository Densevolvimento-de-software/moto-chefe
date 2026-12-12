import { test } from 'node:test'
import assert from 'node:assert/strict'
import { credencialCompleta, credencialParaTela } from './credencial-tela'

const cfg = {
  empresaId: 'ID-DA-EMPRESA-NA-NG', ambiente: 'Producao',
  serieNfe: '2', proximoNumero: 10, certificadoEnviadoEm: new Date('2026-10-20T12:00:00Z'),
}

test('o que vai para a tela não leva o empresaId, só se está cadastrado', () => {
  const c = credencialParaTela(cfg)
  assert.deepEqual(c, {
    temEmpresa: true, ambiente: 'Producao',
    certificadoEnviadoEm: '2026-10-20T12:00:00.000Z',
  })
  assert.ok(!JSON.stringify(c).includes('ID-DA-EMPRESA-NA-NG'))
})

test('sem empresa cadastrada na NG: temEmpresa falso', () => {
  assert.equal(credencialParaTela({ ...cfg, empresaId: null }).temEmpresa, false)
})

test('credencial completa é a empresa gravada: sem empresa, a NG não é chamada (#597)', () => {
  assert.equal(credencialCompleta({ empresaId: 'emp' }), true)
  assert.equal(credencialCompleta({ empresaId: null }), false)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { descreverAlvo, REF_PRODUCAO } from './alvo-banco'
import { motivoRecusaCopiaLocal } from './copia-local'

const LOCAL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

test('cópia local sem a marca não passa: o script ainda não pode gravar', () => {
  assert.notEqual(motivoRecusaCopiaLocal(descreverAlvo(LOCAL), false), null)
})

test('cópia local com a marca passa', () => {
  assert.equal(motivoRecusaCopiaLocal(descreverAlvo(LOCAL), true), null)
})

test('antes de conectar, a cópia local passa pelo host e pelo ref (a marca vem depois)', () => {
  assert.equal(motivoRecusaCopiaLocal(descreverAlvo(LOCAL)), null)
})

test('túnel para a produção em 127.0.0.1:54322, usuário sem ref, é recusado porque a produção não tem a marca', () => {
  const tunel = 'postgresql://postgres:x@127.0.0.1:54322/postgres'
  assert.notEqual(motivoRecusaCopiaLocal(descreverAlvo(tunel), false), null)
})

test('usuário com ref de projeto é recusado mesmo com a marca', () => {
  const comRef = `postgresql://postgres.${REF_PRODUCAO}:x@127.0.0.1:54322/postgres`
  assert.notEqual(motivoRecusaCopiaLocal(descreverAlvo(comRef), true), null)
})

test('outro host ou porta é recusado mesmo com a marca', () => {
  for (const url of [
    'postgresql://postgres:x@127.0.0.1:5432/postgres',
    'postgresql://postgres:x@localhost:54322/postgres',
    'postgresql://postgres:x@db.exemplo.com:54322/postgres',
  ]) {
    assert.notEqual(motivoRecusaCopiaLocal(descreverAlvo(url), true), null, url)
  }
})

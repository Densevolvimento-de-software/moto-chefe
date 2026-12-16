// Teste de banco da planilha contábil (#631, PR3): a rota respeita o bloqueio por pessoa, como a tela /admin/dre, que a chama. Grupo ativo
// e consultas rodam de verdade no Postgres; só a sessão e o cookie são simulados (paginaPorConta).
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const P = 'CD631E'
const p = paginaPorConta(P)
let GET: typeof import('./route')['GET']
let a: Base

before(async () => {
  ;({ GET } = await import('./route'))
  a = await p.conta('A', cnpjDeTeste())
})

const baixarComo = (papel: string, extra: Record<string, unknown> = {}) => {
  p.entrar({ ...sessaoDe(a, papel, `${P}-${papel}`, { gruposAcesso: [a.grupoId] }), lojaTipo: 'loja', ...extra }, a.grupoId)
  return GET(new NextRequest('http://localhost/api/relatorios/contabilidade?de=2026-10&ate=2026-10'))
}

test('admin_socio com o DRE bloqueado por pessoa recebe 403', async () => {
  const r = await baixarComo('admin_socio', { modulosBloqueados: ['dre'] })
  assert.equal(r.status, 403)
  assert.deepEqual(await r.json(), { error: 'Sem permissão' })
})

test('admin_socio sem bloqueio baixa a planilha, como sempre', async () => {
  const r = await baixarComo('admin_socio')
  assert.equal(r.status, 200)
  assert.match(r.headers.get('content-type') ?? '', /spreadsheetml/)
})

test('aux_adm recebe 403, mesmo com o DRE liberado por pessoa', async () => {
  assert.equal((await baixarComo('aux_adm', { modulosExtras: ['dre'] })).status, 403)
})

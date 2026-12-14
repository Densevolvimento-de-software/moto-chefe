// Teste de banco da página /admin/maquininhas (#633), contra o Postgres descartável. Só a fronteira de fora é simulada
// (sessão, cookies, redirect do Next, em `paginaPorConta`): o CNPJ de cada maquininha e o texto do topo seguem o número de CNPJs
// do grupo ativo, e a página não traz maquininha nem CNPJ de outra Conta.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, cnpjIdDoGrupo } from '@/test/semear-conta'

const pagina = paginaPorConta('MQP633')
let Pagina: typeof import('./page')['default']

before(async () => {
  ;({ default: Pagina } = await import('./page'))
})

const maquininha = (grupoId: string, cnpjGrupoId: string, nome: string, operadora: string) =>
  pagina.db().execute(sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora) values (${grupoId}, ${cnpjGrupoId}, ${nome}, ${operadora})`)

const linhaDaTabela = (html: string, nome: string) => html.split('<tr').find(l => l.includes(nome)) ?? ''

test('grupo de 2 CNPJs: o topo diz "Cada CNPJ tem as suas." e cada maquininha mostra o CNPJ dela', async () => {
  const s = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  await maquininha(s.grupoId, s.cnpjAId, 'Stone do A', 'stone')
  await maquininha(s.grupoId, s.cnpjBId, 'Rede do B', 'rede')
  const html = await pagina.renderizarComo(Pagina, s, 'admin_socio', 'socio')
  assert.ok(html.includes('Cada CNPJ tem as suas.'))
  assert.equal(html.includes('Cada grupo tem as suas.'), false)
  const [doA, doB] = [linhaDaTabela(html, 'Stone do A'), linhaDaTabela(html, 'Rede do B')]
  assert.deepEqual([doA.includes(formatarCpfCnpj(s.cnpjA)), doA.includes(formatarCpfCnpj(s.cnpjB))], [true, false])
  assert.deepEqual([doB.includes(formatarCpfCnpj(s.cnpjB)), doB.includes(formatarCpfCnpj(s.cnpjA))], [true, false])
})

test('grupo de 1 CNPJ: o topo diz "Cada grupo tem as suas." e a página não cita CNPJ', async () => {
  const base = await pagina.conta(randomUUID().slice(0, 8), cnpjDeTeste())
  await maquininha(base.grupoId, await cnpjIdDoGrupo(pagina.db(), base.grupoId), 'Stone unica', 'stone')
  const html = await pagina.renderizarComo(Pagina, base, 'admin_socio', 'socio')
  assert.ok(html.includes('Cada grupo tem as suas.'))
  assert.ok(html.includes('Stone unica'))
  assert.equal(html.includes('CNPJ'), false)
})

test('a lista do grupo de 2 CNPJs não traz maquininha nem CNPJ de outra Conta', async () => {
  const a = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const b = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  await maquininha(a.grupoId, a.cnpjAId, 'Stone da Conta A', 'stone')
  await maquininha(b.grupoId, b.cnpjAId, 'Stone da Conta B', 'stone')
  const html = await pagina.renderizarComo(Pagina, a, 'admin_socio', 'socio-a')
  assert.ok(html.includes('Stone da Conta A'))
  assert.deepEqual([html.includes('Stone da Conta B'), html.includes(formatarCpfCnpj(b.cnpjA)), html.includes(formatarCpfCnpj(b.cnpjB))], [false, false, false])
})

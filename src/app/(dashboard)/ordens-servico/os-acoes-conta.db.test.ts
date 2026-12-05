// Abrir e editar OS contra o banco: OS ou loja de outra Conta recebem a mesma frase que o id inexistente, e nada
// é gravado. Sócio com o segundo grupo: a ação grava. Só a sessão é simulada (paginaPorConta); as ações e as
// consultas rodam de verdade no Postgres descartável.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { idDoInsert, semearGrupo, semearUsuario, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const P = 'OSA475'
const p = paginaPorConta(P)
const mocksDaAcao = [mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })]

let execRows: typeof import('@/lib/db')['execRows']
let atualizarOSAction: typeof import('./actions')['atualizarOSAction']
let abrirOSAction: typeof import('./actions')['abrirOSAction']
let A: Base, B: Base
let grupoA2: string, lojaA2: string
let socioId: string, auxId: string, auxBId: string
let osA2: string, osB: string

const socioA = () => sessaoDe(A, 'admin_socio', socioId, { lojaId: null, gruposAcesso: [A.grupoId, grupoA2] })

const descricaoDa = async (osId: string) =>
  (await execRows(sql`select descricao from ordens_servico where id = ${osId}`))[0].descricao

before(async () => {
  // Importado aqui: o módulo de banco lê DATABASE_URL, que o paginaPorConta define antes.
  ;({ execRows } = await import('@/lib/db'))
  ;({ atualizarOSAction, abrirOSAction } = await import('./actions'))
  const db = p.db()
  A = await p.conta('A', '47611000000101')
  const grupo2 = await semearGrupo(db, A.contaId, { prefixo: P, nome: 'A2', cnpj: '47611000000202' })
  grupoA2 = grupo2.grupoId
  lojaA2 = grupo2.lojaId
  socioId = await semearUsuario(db, A, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true, comConta: true })
  auxId = await semearUsuario(db, A, { papel: 'aux_adm', rotulo: 'aux', comConta: true })
  osA2 = await idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao) values (${lojaA2}, ${auxId}, 'OS sintética A2') returning id`)

  B = await p.conta('B', '47611000000303')
  auxBId = await semearUsuario(db, B, { papel: 'aux_adm', rotulo: 'auxB', comConta: true })
  osB = await idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao) values (${B.lojaId}, ${auxBId}, 'OS sintética B') returning id`)
})

after(() => { for (const m of mocksDaAcao) m.restore() })

test('sócio edita OS de loja do segundo grupo que ele vê: a ação grava', async () => {
  p.entrar(socioA(), A.grupoId)
  const r = await atualizarOSAction(osA2, { descricao: 'editada pelo sócio' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(await descricaoDa(osA2), 'editada pelo sócio')
})

test('sócio edita OS de outra Conta: recusa com a mesma frase de OS inexistente, e a OS da outra Conta não muda', async () => {
  p.entrar(socioA(), A.grupoId)
  const deOutraConta = await atualizarOSAction(osB, { descricao: 'tentativa cruzada' })
  const inexistente = await atualizarOSAction(randomUUID(), { descricao: 'tentativa cruzada' })
  assert.deepEqual(deOutraConta, { ok: false, erro: 'OS não encontrada' })
  assert.deepEqual(inexistente, deOutraConta)
  assert.equal(await descricaoDa(osB), 'OS sintética B')
})

test('sócio abre OS em loja do segundo grupo que ele vê: a OS entra nessa loja', async () => {
  p.entrar(socioA(), A.grupoId)
  try {
    const r = await abrirOSAction({ lojaId: lojaA2, descricao: 'aberta pelo sócio' })
    assert.equal(r.ok, true, JSON.stringify(r))
    const n = await execRows(sql`select count(*)::int as n from ordens_servico where loja_id = ${lojaA2} and descricao = 'aberta pelo sócio'`)
    assert.equal(n[0].n, 1)
  } finally {
    await p.db().execute(sql`delete from ordens_servico where loja_id = ${lojaA2} and descricao = 'aberta pelo sócio'`)
  }
})

test('sócio abre OS em loja de outra Conta: recusa com a mesma frase de loja inexistente, e nenhuma OS com essa descrição entra', async () => {
  p.entrar(socioA(), A.grupoId)
  const comDescricaoCruzada = async () => (await execRows(sql`select count(*)::int as n from ordens_servico where descricao = 'abertura cruzada'`))[0].n
  const antes = await comDescricaoCruzada()
  const deOutraConta = await abrirOSAction({ lojaId: B.lojaId, descricao: 'abertura cruzada' })
  const inexistente = await abrirOSAction({ lojaId: randomUUID(), descricao: 'abertura cruzada' })
  assert.deepEqual(deOutraConta, { ok: false, erro: 'Sem permissão para esta loja' })
  assert.deepEqual(inexistente, deOutraConta)
  assert.equal(await comDescricaoCruzada(), antes, 'nenhuma OS com a descrição da tentativa entrou, em loja nenhuma')
})

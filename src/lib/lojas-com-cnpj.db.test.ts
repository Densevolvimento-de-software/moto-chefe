// Teste de banco (#632, PR3, Q4): a lista de lojas com o CNPJ de cada uma, só leitura. Cada um vê o que `listarGruposVisiveis`, a
// regra de grupos que o seletor e o /admin/usuarios já usam, deixa ver: admin_geral tudo; admin_socio e admin_rede, os grupos que
// enxergam; os demais papéis nada. Postgres descartável, sem mock; cada cenário roda numa transação desfeita. A sessão de cada
// papel passa por `usuarioDaRede`, a função que o getUsuarioLogado usa (o admin_rede chega ao servidor como admin_socio).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, idDoInsert, semearContaBase, semearDoisCnpjs, semearGrupo, semearLoja, semearSegundoCnpj } from '@/test/semear-conta'
import { formatarCpfCnpj } from '@/lib/documento'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let listarLojasComCnpj: typeof import('./lojas-com-cnpj')['listarLojasComCnpj']
let cnpjsDosGrupos: typeof import('./lojas-com-cnpj')['cnpjsDosGrupos']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarLojasComCnpj, cnpjsDosGrupos } = await import('./lojas-com-cnpj'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PREFIXO = 'LC632'

class Desfazer extends Error {}
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

type Sessao = Parameters<typeof listarLojasComCnpj>[0]
type Liberado = { grupoId: string; contaId: string }
const sessaoDe = (papel: string, o: { contaId: string | null; lojaId?: string | null; gruposAcesso?: string[] }, liberados: Liberado[] = [], grupoNoCookie: string | null = null): Sessao =>
  usuarioDaRede({ papel, lojaId: o.lojaId ?? null, contaId: o.contaId, gruposAcesso: o.gruposAcesso ?? [], gruposAprovacao: [] }, liberados, grupoNoCookie)

// Rede A: o grupo A1, de 2 CNPJs, com um CD e uma loja inativa; o grupo A2, com 1 loja. Rede B: um grupo com 1 loja.
async function cenario(tx: Tx) {
  const a1 = await semearDoisCnpjs(tx, { prefixo: PREFIXO, nome: `A1 ${randomUUID()}` })
  const cd = await idDoInsert(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo)
    values (${`CD ${PREFIXO} ${randomUUID()}`}, 'C', 'R', ${a1.grupoId}, 'cd') returning id`)
  const inativa = await semearLoja(tx, a1.grupoId, `Inativa ${PREFIXO} ${randomUUID()}`, a1.cnpjAId)
  await tx.execute(sql`update lojas set ativa = false where id = ${inativa}`)
  const cnpjA2 = cnpjDeTeste()
  const a2 = await semearGrupo(tx, a1.contaId, { prefixo: PREFIXO, nome: `A2 ${randomUUID()}`, cnpj: cnpjA2 })
  const cnpjB = cnpjDeTeste()
  const b = await semearContaBase(tx, { prefixo: PREFIXO, nome: `B ${randomUUID()}`, cnpj: cnpjB })
  return { a1, cd, inativa, a2, cnpjA2, b, cnpjB }
}
type Cenario = Awaited<ReturnType<typeof cenario>>

// O que cada loja mostra: tipo, se está ativa, o CNPJ com máscara (o CD não tem) e a razão social.
type Linha = { tipo: string; ativa: boolean; cnpj: string | null; razaoSocial: string | null; grupoId: string }
const doA1 = (c: Cenario): Record<string, Linha> => ({
  [c.a1.lojaId]: { tipo: 'loja', ativa: true, cnpj: formatarCpfCnpj(c.a1.cnpjA), razaoSocial: 'EMPRESA A', grupoId: c.a1.grupoId },
  [c.a1.lojaBId]: { tipo: 'loja', ativa: true, cnpj: formatarCpfCnpj(c.a1.cnpjB), razaoSocial: 'EMPRESA B', grupoId: c.a1.grupoId },
  [c.cd]: { tipo: 'cd', ativa: true, cnpj: null, razaoSocial: null, grupoId: c.a1.grupoId },
  [c.inativa]: { tipo: 'loja', ativa: false, cnpj: formatarCpfCnpj(c.a1.cnpjA), razaoSocial: 'EMPRESA A', grupoId: c.a1.grupoId },
})
const doA2 = (c: Cenario): Record<string, Linha> => ({
  [c.a2.lojaId]: { tipo: 'loja', ativa: true, cnpj: formatarCpfCnpj(c.cnpjA2), razaoSocial: null, grupoId: c.a2.grupoId },
})
const doB = (c: Cenario): Record<string, Linha> => ({
  [c.b.lojaId]: { tipo: 'loja', ativa: true, cnpj: formatarCpfCnpj(c.cnpjB), razaoSocial: null, grupoId: c.b.grupoId },
})

const lidasPor = async (sessao: Sessao, tx: Tx): Promise<Record<string, Linha>> =>
  Object.fromEntries((await listarLojasComCnpj(sessao, tx)).map(l => [l.id, { tipo: l.tipo, ativa: l.ativa, cnpj: l.cnpj, razaoSocial: l.razaoSocial, grupoId: l.grupoId }]))

test('admin_geral lê as lojas de todas as Redes, ativas ou não, com o CNPJ e a razão social de cada uma e sem CNPJ no CD', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx)
  const esperado = { ...doA1(c), ...doA2(c), ...doB(c) }

  const lidas = await lidasPor(sessaoDe('admin_geral', { contaId: null }), tx)

  // O banco de teste tem lojas de outros arquivos: só as deste cenário entram na conta.
  assert.deepEqual(Object.fromEntries(Object.entries(lidas).filter(([id]) => id in esperado)), esperado)
}))

test('admin_socio lê só o grupo dele (o da própria loja ou o marcado no cadastro), nunca outro grupo da Rede nem de outra Rede', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx)

  assert.deepEqual(await lidasPor(sessaoDe('admin_socio', { contaId: c.a1.contaId, gruposAcesso: [c.a1.grupoId] }), tx), doA1(c))
  assert.deepEqual(await lidasPor(sessaoDe('admin_socio', { contaId: c.a1.contaId, lojaId: c.a2.lojaId }), tx), doA2(c))
}))

test('admin_rede lê os grupos que o cadastro dele alcança; o admin_rede e o sócio da Rede B não leem nada da Rede A', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx)

  assert.deepEqual(await lidasPor(sessaoDe('admin_rede', { contaId: c.a1.contaId, gruposAcesso: [c.a1.grupoId, c.a2.grupoId] }), tx), { ...doA1(c), ...doA2(c) })
  assert.deepEqual(await lidasPor(sessaoDe('admin_rede', { contaId: c.b.contaId, gruposAcesso: [c.b.grupoId] }), tx), doB(c))
  assert.deepEqual(await lidasPor(sessaoDe('admin_socio', { contaId: c.b.contaId, lojaId: c.b.lojaId }), tx), doB(c))
  // C11: o grupo da Rede A marcado no cadastro de quem é da Rede B não vale (ADR-0018): sem loja própria, não lê nada.
  assert.deepEqual(await lidasPor(sessaoDe('admin_socio', { contaId: c.b.contaId, gruposAcesso: [c.a1.grupoId] }), tx), {})
  assert.deepEqual(await lidasPor(sessaoDe('admin_rede', { contaId: c.b.contaId, gruposAcesso: [c.a1.grupoId, c.a2.grupoId] }), tx), {})
}))

test('os demais papéis, com loja e grupo marcado, não leem nada', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx)

  for (const papel of ['aux_adm', 'vendedor', 'mecanico', 'motorista', 'cargo', 'fabrica']) {
    assert.deepEqual(await lidasPor(sessaoDe(papel, { contaId: c.a1.contaId, lojaId: c.a1.lojaId, gruposAcesso: [c.a1.grupoId] }), tx), {}, papel)
  }
}))

// ADR-0019: o admin_rede num grupo liberado de outra Rede opera como sócio daquele grupo, e só dele.
test('admin_rede na persona de um grupo liberado de outra Rede lê só esse grupo, não os outros grupos da Rede dona; fora da persona, só o que é da própria Rede', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx)
  const linhaDaRede = { contaId: c.b.contaId, gruposAcesso: [c.b.grupoId] }
  const liberado: Liberado = { grupoId: c.a1.grupoId, contaId: c.a1.contaId }

  assert.deepEqual(await lidasPor(sessaoDe('admin_rede', linhaDaRede, [liberado], c.a1.grupoId), tx), doA1(c))
  assert.deepEqual(await lidasPor(sessaoDe('admin_rede', linhaDaRede, [liberado], null), tx), doB(c))
  // O grupo A2 não foi liberado, mesmo sendo da mesma Rede do A1: o cookie apontando para ele não abre nada.
  assert.deepEqual(await lidasPor(sessaoDe('admin_rede', linhaDaRede, [liberado], c.a2.grupoId), tx), doB(c))
}))

test('grupo inativo some para o sócio e o admin_rede; o admin_geral segue lendo as lojas dele', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx)
  await tx.execute(sql`update grupos set ativo = false where id = ${c.a2.grupoId}`)

  assert.deepEqual(await lidasPor(sessaoDe('admin_rede', { contaId: c.a1.contaId, gruposAcesso: [c.a1.grupoId, c.a2.grupoId] }), tx), doA1(c))
  assert.deepEqual(await lidasPor(sessaoDe('admin_socio', { contaId: c.a1.contaId, lojaId: c.a2.lojaId }), tx), {})
  const geral = await lidasPor(sessaoDe('admin_geral', { contaId: null }), tx)
  assert.deepEqual(geral[c.a2.lojaId], doA2(c)[c.a2.lojaId])
}))

// A tela de Lojas passa ao Editar loja o CEP e o login do portal da fábrica; a senha nunca sai do banco, só se há uma. Só o admin_geral os recebe.
test('CEP e login do portal da fábrica só chegam ao admin_geral; a senha nunca, só se há uma', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx)
  await tx.execute(sql`update lojas set cep = '37550000', fabrica_email = 'portal@fabrica.example', fabrica_senha = 'cifrada' where id = ${c.a1.lojaId}`)
  const portalDe = async (sessao: Sessao) =>
    (await listarLojasComCnpj(sessao, tx)).filter(l => l.id === c.a1.lojaId).map(({ cep, fabricaEmail, temFabricaSenha, ...resto }) => ({ cep, fabricaEmail, temFabricaSenha, senhaNaLinha: 'fabricaSenha' in resto }))

  assert.deepEqual(await portalDe(sessaoDe('admin_geral', { contaId: null })), [{ cep: '37550000', fabricaEmail: 'portal@fabrica.example', temFabricaSenha: true, senhaNaLinha: false }])
  for (const papel of ['admin_socio', 'admin_rede']) {
    assert.deepEqual(await portalDe(sessaoDe(papel, { contaId: c.a1.contaId, gruposAcesso: [c.a1.grupoId] })), [{ cep: null, fabricaEmail: null, temFabricaSenha: false, senhaNaLinha: false }], papel)
  }
}))

// As opções do "CNPJ da loja" no cadastro de loja: os CNPJs de todos os grupos, com quantas lojas usam cada um (inativas contam, o CD não tem CNPJ).
test('os CNPJs de cada grupo com quantas lojas usam cada um, inclusive as inativas, e 0 para o CNPJ sem loja', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx)
  const semLoja = await semearSegundoCnpj(tx, c.a2.grupoId)

  const lidos = await cnpjsDosGrupos(sessaoDe('admin_geral', { contaId: null }), tx)
  const doGrupo = (grupoId: string) => lidos.filter(l => l.grupoId === grupoId).map(l => [l.id, l.cnpj, l.razaoSocial, l.lojas])

  const aOuB = [[c.a1.cnpjAId, c.a1.cnpjA, 'EMPRESA A', 2], [c.a1.cnpjBId, c.a1.cnpjB, 'EMPRESA B', 1]].sort((x, y) => String(x[1]).localeCompare(String(y[1])))
  assert.deepEqual(doGrupo(c.a1.grupoId), aOuB)
  assert.deepEqual(doGrupo(c.a2.grupoId).map(l => l[3]).sort(), [0, 1])
  assert.equal(doGrupo(c.a2.grupoId).some(l => l[0] === semLoja && l[3] === 0), true)
  assert.deepEqual(doGrupo(c.b.grupoId), [[await cnpjIdDoGrupo(tx, c.b.grupoId), c.cnpjB, null, 1]])
  // Lê todas as Contas: o admin_socio e o admin_rede, mesmo dentro do próprio grupo, não recebem nada.
  for (const papel of ['admin_socio', 'admin_rede', 'aux_adm']) {
    assert.deepEqual(await cnpjsDosGrupos(sessaoDe(papel, { contaId: c.a1.contaId, gruposAcesso: [c.a1.grupoId] }), tx), [], papel)
  }
}))

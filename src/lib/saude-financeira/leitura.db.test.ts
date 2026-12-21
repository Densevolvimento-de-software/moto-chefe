// Teste de banco (#971): a leitura da Saúde financeira. Cada caso roda numa transação desfeita e filtra o que volta pelos ids que
// ele mesmo semeou: a leitura é de todas as lojas do banco, e os arquivos do test:db rodam em paralelo no mesmo banco.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, idDoInsert, nomeDeTeste, semearAdesao, semearCd, semearContaBase, semearLoja, type Executor } from '@/test/semear-conta'
import { fichasSemLojaDoCron } from '@/lib/mensalidade/ficha-sem-loja'
import { resumirSaudeFinanceira } from './resumo'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const P = 'SFN971'
const HOJE = '2026-12-19'

type Db = typeof import('@/lib/db')['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
let db: Db
let lerSaudeFinanceira: typeof import('./leitura')['lerSaudeFinanceira']

before(async () => {
  ({ db } = await import('@/lib/db'))
  ;({ lerSaudeFinanceira } = await import('./leitura'))
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
async function emTransacaoDesfeita(corpo: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await corpo(tx); throw new Desfazer() }), Desfazer)
}

type OpcoesGrupo = {
  acesso?: boolean; isento?: boolean; ficha?: 'com-valor' | 'sem-valor' | 'sem-ficha' | 'sem-loja'; contrato?: 'assinado' | 'pendente'
  grupoAtivo?: boolean; lojaAtiva?: boolean; valorMensal?: string; taxa?: string | null
}

/** Uma Conta com um grupo e a loja dele, no estado pedido. Devolve os ids para a asserção. */
async function grupo(tx: Executor, nome: string, { acesso = true, isento = false, ficha = 'com-valor', contrato, grupoAtivo = true, lojaAtiva = true, valorMensal = '499', taxa }: OpcoesGrupo = {}) {
  const base = await semearContaBase(tx, { prefixo: P, nome, cnpj: cnpjDeTeste() })
  await tx.execute(sql`update grupos set ativo = ${grupoAtivo}, primeiro_acesso_em = ${acesso ? sql`now() - interval '60 days'` : null} where id = ${base.grupoId}`)
  await tx.execute(sql`update lojas set ativa = ${lojaAtiva} where id = ${base.lojaId}`)
  if (isento) await tx.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${base.grupoId}, true)`)
  if (ficha !== 'sem-ficha') {
    await semearAdesao(tx, base, {
      lojaId: ficha === 'sem-loja' ? undefined : base.lojaId, valorMensal: ficha === 'sem-valor' ? null : valorMensal, taxa,
      ...(contrato && { versao: 1 as const, statusContrato: contrato }),
    })
  }
  return base
}

const dezembro = (dia: number) => `2026-12-${String(dia).padStart(2, '0')}`

/** Insere a cobrança direto: o que importa aqui é só o que a leitura devolve. */
async function cobranca(tx: Executor, b: { grupoId: string; lojaId: string }, o: {
  tipo?: 'mensalidade' | 'adesao'; competencia?: string | null; status?: string; vencimento?: string; valor?: string; taxa?: string; pagoEm?: string | null
}) {
  const tipo = o.tipo ?? 'mensalidade'
  return idDoInsert(tx, sql`insert into mensalidades (grupo_id, loja_id, tipo, competencia, valor, taxa_implantacao, acrescimo, vencimento, status, pago_em, link_pagamento)
    values (${b.grupoId}, ${b.lojaId}, ${tipo}, ${tipo === 'adesao' ? null : (o.competencia === undefined ? '2026-12' : o.competencia)}, ${o.valor ?? '499.00'}, ${o.taxa ?? '0'},
      0, ${o.vencimento ?? dezembro(25)}, ${o.status ?? 'aberta'}, ${o.pagoEm ?? null}, 'https://pagar.teste.invalid/x') returning id`)
}

test('as lojas voltam classificadas pelo critério do cron, com o motivo de cada uma que não cobra; inativa e grupo inativo ficam de fora', () => emTransacaoDesfeita(async tx => {
  const elegivel = await grupo(tx, 'Elegivel')
  const isenta = await grupo(tx, 'Isenta', { isento: true })
  const semFicha = await grupo(tx, 'SemFicha', { ficha: 'sem-ficha' })
  const semValor = await grupo(tx, 'SemValor', { ficha: 'sem-valor' })
  const semAcesso = await grupo(tx, 'SemAcesso', { acesso: false })
  const lojaInativa = await grupo(tx, 'LojaInativa', { lojaAtiva: false })
  const grupoInativo = await grupo(tx, 'GrupoInativo', { grupoAtivo: false })
  const cd = await grupo(tx, 'ComCd', { ficha: 'sem-ficha' })
  const cdId = await semearCd(tx, cd.grupoId, nomeDeTeste(P, 'Cd', 'Loja'))

  const { lojas } = await lerSaudeFinanceira(HOJE, tx)
  const da = (id: string) => lojas.filter(l => l.id === id)
  assert.deepEqual(da(lojaInativa.lojaId), [], 'loja inativa não volta')
  assert.deepEqual(da(grupoInativo.lojaId), [], 'loja de grupo inativo não volta')

  const flags = (id: string) => { const [l] = da(id); return l && { tipo: l.tipo, elegivel: l.elegivel, que_paga: l.que_paga, isento: l.isento, teve_primeiro_acesso: l.teve_primeiro_acesso, tem_ficha: l.tem_ficha, tem_valor: l.tem_valor } }
  // `que_paga` é loja e grupo que pagam, como o cron, sem exigir o valor mensal: a loja sem ficha ou sem valor paga, só não é elegível.
  const loja = { tipo: 'loja', isento: false, teve_primeiro_acesso: true, tem_ficha: true, tem_valor: true, elegivel: false, que_paga: true }
  assert.deepEqual(flags(elegivel.lojaId), { ...loja, elegivel: true })
  assert.deepEqual(flags(isenta.lojaId), { ...loja, isento: true, que_paga: false })
  assert.deepEqual(flags(semFicha.lojaId), { ...loja, tem_ficha: false, tem_valor: false })
  assert.deepEqual(flags(semValor.lojaId), { ...loja, tem_valor: false })
  assert.deepEqual(flags(semAcesso.lojaId), { ...loja, teve_primeiro_acesso: false, que_paga: false })
  assert.deepEqual(flags(cdId), { ...loja, tipo: 'cd', tem_ficha: false, tem_valor: false, que_paga: false })
  assert.equal(da(elegivel.lojaId)[0].nome, nomeDeTeste(P, 'Elegivel', 'Loja'))
}))

test('cada loja volta com o valor e a taxa da ficha e com a 1ª competência cobrada (a menor mensalidade não cancelada, de qualquer mês)', () => emTransacaoDesfeita(async tx => {
  const jaCobrada = await grupo(tx, 'JaCobrada', { valorMensal: '329.90', taxa: '650' })
  const doisMeses = await grupo(tx, 'DoisMeses')
  const soCancelada = await grupo(tx, 'SoCancelada')
  const soAdesao = await grupo(tx, 'SoAdesaoPaga', { taxa: '0' })
  const semFicha = await grupo(tx, 'SemFichaV8', { ficha: 'sem-ficha' })
  const semValor = await grupo(tx, 'SemValorV8', { ficha: 'sem-valor', taxa: '700' })
  await cobranca(tx, jaCobrada, { competencia: '2026-10', status: 'paga', vencimento: '2026-10-20' })
  await cobranca(tx, doisMeses, { competencia: '2026-12', vencimento: dezembro(20) })
  await cobranca(tx, doisMeses, { competencia: '2026-11', status: 'paga', vencimento: '2026-11-20' })
  await cobranca(tx, soCancelada, { competencia: '2026-09', status: 'cancelada', vencimento: '2026-09-20' })
  await cobranca(tx, soCancelada, { competencia: '2026-12', vencimento: dezembro(20) })
  await cobranca(tx, soAdesao, { tipo: 'adesao', status: 'paga', pagoEm: '2026-12-03T15:00:00Z' })

  const { lojas } = await lerSaudeFinanceira(HOJE, tx)
  const ficha = (id: string) => { const l = lojas.find(x => x.id === id); return l && { valor_mensal: l.valor_mensal, taxa_ficha: l.taxa_ficha, primeira_competencia: l.primeira_competencia } }
  assert.deepEqual(ficha(jaCobrada.lojaId), { valor_mensal: '329.90', taxa_ficha: '650.00', primeira_competencia: '2026-10' }, 'a mensalidade paga de outro mês já conta')
  assert.deepEqual(ficha(doisMeses.lojaId), { valor_mensal: '499.00', taxa_ficha: '399.00', primeira_competencia: '2026-11' }, 'a menor das duas')
  assert.deepEqual(ficha(soCancelada.lojaId), { valor_mensal: '499.00', taxa_ficha: '399.00', primeira_competencia: '2026-12' }, 'a cancelada de setembro não conta')
  assert.deepEqual(ficha(soAdesao.lojaId), { valor_mensal: '499.00', taxa_ficha: '0.00', primeira_competencia: null }, 'a adesão paga não é mensalidade')
  assert.deepEqual(ficha(semFicha.lojaId), { valor_mensal: null, taxa_ficha: null, primeira_competencia: null }, 'sem ficha, sem valor nem taxa')
  assert.deepEqual(ficha(semValor.lojaId), { valor_mensal: null, taxa_ficha: '700.00', primeira_competencia: null })
}))

test('o contrato da ficha volta como assinado só quando há contrato assinado; pendente e sem contrato não contam', () => emTransacaoDesfeita(async tx => {
  const assinado = await grupo(tx, 'ContratoAssinado', { contrato: 'assinado' })
  const pendente = await grupo(tx, 'ContratoPendente', { contrato: 'pendente' })
  const semContrato = await grupo(tx, 'SemContrato')
  const semFicha = await grupo(tx, 'SemFichaContrato', { ficha: 'sem-ficha' })

  const { lojas } = await lerSaudeFinanceira(HOJE, tx)
  const assinou = (id: string) => lojas.find(l => l.id === id)?.contrato_assinado
  assert.deepEqual([assinado, pendente, semContrato, semFicha].map(g => assinou(g.lojaId)), [true, false, false, false])
}))

test('as fichas que o cron não cobra voltam como o cron as acusa: sem loja ou ligada a loja desativada; a que cobra e a de grupo isento ficam de fora', () => emTransacaoDesfeita(async tx => {
  // Duas lojas ativas no grupo: o cron não liga a ficha sem loja sozinho, e ela segue acusada.
  const semLoja = await grupo(tx, 'FichaSemLoja', { ficha: 'sem-loja' })
  await semearLoja(tx, semLoja.grupoId, nomeDeTeste(P, 'FichaSemLoja', 'Outra'))
  const desativada = await grupo(tx, 'FichaEmLojaDesativada', { lojaAtiva: false })
  const cobra = await grupo(tx, 'FichaQueCobra')
  const isento = await grupo(tx, 'FichaDeGrupoIsento', { ficha: 'sem-loja', isento: true })
  await semearLoja(tx, isento.grupoId, nomeDeTeste(P, 'FichaDeGrupoIsento', 'Outra'))

  const { fichas } = await lerSaudeFinanceira(HOJE, tx)
  const nomes = [semLoja, desativada, cobra, isento].map(g => g.nome)
  const doTeste = fichas.filter(f => nomes.includes(f.ficha))
  // Na ordem do grupo (o nome do grupo da desativada vem antes).
  assert.deepEqual(doTeste, [
    { grupo: nomeDeTeste(P, desativada.nome), ficha: desativada.nome, loja: nomeDeTeste(P, desativada.nome, 'Loja') },
    { grupo: nomeDeTeste(P, semLoja.nome), ficha: semLoja.nome, loja: null },
  ])

  // O cron, rodando agora, acusa as mesmas fichas.
  const grupos = [semLoja, desativada].map(g => nomeDeTeste(P, g.nome))
  const doCron = (await fichasSemLojaDoCron(tx)).filter(r => grupos.includes(r.grupo))
  assert.deepEqual(doCron.map(r => r.erro), [
    `adesão de ${desativada.nome} ligada à loja desativada ${nomeDeTeste(P, desativada.nome, 'Loja')}: não foi cobrada`,
    `adesão de ${semLoja.nome} sem loja: não foi cobrada`,
  ])
}))

test('as cobranças voltam só as mensalidades do mês e sem as canceladas, com valor e implantação', () => emTransacaoDesfeita(async tx => {
  const a = await grupo(tx, 'A')
  const b = await grupo(tx, 'B')
  const c = await grupo(tx, 'C')
  const d = await grupo(tx, 'D')
  await cobranca(tx, a, { status: 'paga', vencimento: dezembro(5), valor: '898.00', taxa: '399.00', pagoEm: '2026-12-05T15:00:00Z' })
  await cobranca(tx, b, { vencimento: dezembro(10), valor: '599.90' })
  await cobranca(tx, c, { status: 'cancelada' })
  await cobranca(tx, d, { competencia: '2026-11', vencimento: '2026-11-20' })
  await cobranca(tx, a, { tipo: 'adesao', valor: '399.00' })

  const { cobrancas } = await lerSaudeFinanceira(HOJE, tx)
  const ids = [a, b, c, d].map(x => x.lojaId)
  const doTeste = cobrancas.filter(x => ids.includes(x.loja_id))
  assert.deepEqual(doTeste.map(x => x.loja_id).sort(), [a.lojaId, b.lojaId].sort(), 'só a paga e a aberta de dezembro')
  const deA = doTeste.find(x => x.loja_id === a.lojaId)
  assert.deepEqual(deA, { loja_id: a.lojaId, status: 'paga', vencimento: dezembro(5), valor: '898.00', taxa_implantacao: '399.00' })
  const deB = doTeste.find(x => x.loja_id === b.lojaId)
  assert.deepEqual(deB, { loja_id: b.lojaId, status: 'aberta', vencimento: dezembro(10), valor: '599.90', taxa_implantacao: '0.00' })
}))

test('as adesões voltam a paga (com o instante do pagamento) e a aberta; a cancelada fica de fora', () => emTransacaoDesfeita(async tx => {
  const paga = await grupo(tx, 'AdesaoPaga')
  const aberta = await grupo(tx, 'AdesaoAberta')
  const cancelada = await grupo(tx, 'AdesaoCancelada')
  await cobranca(tx, paga, { tipo: 'adesao', status: 'paga', valor: '399.00', pagoEm: '2026-12-03T15:00:00Z' })
  await cobranca(tx, aberta, { tipo: 'adesao', valor: '250.50' })
  await cobranca(tx, cancelada, { tipo: 'adesao', status: 'cancelada' })

  const { adesoes } = await lerSaudeFinanceira(HOJE, tx)
  const ids = [paga, aberta, cancelada].map(x => x.lojaId)
  const doTeste = adesoes.filter(x => ids.includes(x.loja_id))
  assert.deepEqual(doTeste.map(x => x.loja_id).sort(), [paga.lojaId, aberta.lojaId].sort())
  const dePaga = doTeste.find(x => x.loja_id === paga.lojaId)!
  assert.deepEqual({ ...dePaga, pago_em: new Date(dePaga.pago_em!).toISOString() }, { loja_id: paga.lojaId, status: 'paga', valor: '399.00', pago_em: '2026-12-03T15:00:00.000Z' })
  assert.deepEqual(doTeste.find(x => x.loja_id === aberta.lojaId), { loja_id: aberta.lojaId, status: 'aberta', valor: '250.50', pago_em: null })
}))

test('adesões pendentes do resumo: só a adesão aberta de loja que paga; loja desativada, grupo inativo, grupo isento e grupo sem 1º acesso ficam de fora', () => emTransacaoDesfeita(async tx => {
  const paga = await grupo(tx, 'AdesaoDaPaga')
  const isenta = await grupo(tx, 'AdesaoDaIsenta', { isento: true })
  const semAcesso = await grupo(tx, 'AdesaoSemAcesso', { acesso: false })
  const lojaInativa = await grupo(tx, 'AdesaoLojaInativa', { lojaAtiva: false })
  const grupoInativo = await grupo(tx, 'AdesaoGrupoInativo', { grupoAtivo: false })
  // Sem CD aqui: o banco recusa mensalidade e adesão de CD (0256), então esse caso não existe na leitura.
  const todas = [paga, isenta, semAcesso, lojaInativa, grupoInativo]
  const valores = ['100.00', '200.00', '300.00', '400.00', '500.00']
  for (const [i, g] of todas.entries()) await cobranca(tx, g, { tipo: 'adesao', valor: valores[i] })

  const leitura = await lerSaudeFinanceira(HOJE, tx)
  const ids = todas.map(g => g.lojaId)
  const doTeste = {
    fichas: [],
    lojas: leitura.lojas.filter(l => ids.includes(l.id)),
    cobrancas: leitura.cobrancas.filter(c => ids.includes(c.loja_id)),
    adesoes: leitura.adesoes.filter(a => ids.includes(a.loja_id)),
  }
  assert.equal(doTeste.adesoes.length, 5, 'a leitura traz as cinco adesões; quem decide o que soma é o resumo')
  assert.equal(resumirSaudeFinanceira(doTeste, HOJE).visaoGeral.adesoesPendentes, 100, 'só a da loja que paga')
}))

test('nada de dado pessoal: as linhas só têm as chaves da lista fixa, sem e-mail, CNPJ nem link de pagamento', () => emTransacaoDesfeita(async tx => {
  const g = await grupo(tx, 'SemDadoPessoal')
  await cobranca(tx, g, { vencimento: dezembro(10) })
  const outra = await grupo(tx, 'SemDadoPessoalAdesao')
  await cobranca(tx, outra, { tipo: 'adesao' })

  const { lojas, cobrancas, adesoes } = await lerSaudeFinanceira(HOJE, tx)
  const chaves = (x: object) => Object.keys(x).sort()
  assert.deepEqual(chaves(lojas.find(l => l.id === g.lojaId)!), ['contrato_assinado', 'elegivel', 'id', 'isento', 'nome', 'primeira_competencia', 'que_paga', 'taxa_ficha', 'tem_ficha', 'tem_valor', 'teve_primeiro_acesso', 'tipo', 'valor_mensal'])
  assert.deepEqual(chaves(cobrancas.find(c => c.loja_id === g.lojaId)!), ['loja_id', 'status', 'taxa_implantacao', 'valor', 'vencimento'])
  assert.deepEqual(chaves(adesoes.find(a => a.loja_id === outra.lojaId)!), ['loja_id', 'pago_em', 'status', 'valor'])
}))

test('banco com falha: a leitura rejeita, não devolve zero', () => emTransacaoDesfeita(async tx => {
  // Sem as tabelas do schema no caminho, a leitura da 1ª consulta falha como falharia um banco fora do ar.
  await tx.execute(sql`set local search_path = pg_catalog`)
  await assert.rejects(lerSaudeFinanceira(HOJE, tx), (e: unknown) => (e as { cause?: { code?: string } }).cause?.code === '42P01')
}))

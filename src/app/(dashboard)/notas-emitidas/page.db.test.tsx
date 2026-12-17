// Teste de banco da página /notas-emitidas, parte do "Enviar ao contador" por CNPJ (#629, PR3), contra o Postgres descartável. Só a
// fronteira de fora é simulada (sessão, cookies e redirect do Next, em `paginaPorConta`) e os componentes de cliente, trocados por um que
// escreve as props que recebem: o que a página manda a cada diálogo, mais a linha "Último envio ao contador" que ela mesma desenha.
// Com 1 CNPJ a tela é a de sempre; com 2 ou mais, o diálogo por CNPJ.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { paginaPorConta, type PapelDaSessao } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { cnpjDeTeste, cnpjIdDoGrupo, nomeDeTeste, semearSegundoCnpj, type Base } from '@/test/semear-conta'
import type { ResumoEnvio } from './components/enviar-contador'
import type { ResumoPorCnpj } from './components/enviar-contador-por-cnpj'

const P = 'NEP629'
// Registrado antes do `after` do paginaPorConta, que apaga as Contas: notas e log apontam para o grupo e saem primeiro.
after(async () => {
  const { db } = await import('@/lib/db')
  const doTeste = sql`(select id from grupos where nome like ${`${P} %`})`
  await db.execute(sql`delete from notas_fiscais_saida where grupo_id in ${doTeste}`)
  await db.execute(sql`delete from log_acoes where grupo_id in ${doTeste}`)
})
const pagina = paginaPorConta(P)
const mocks = [
  mock.module('./components/enviar-contador', { namedExports: { EnviarContador: escreveProps('um') } }),
  mock.module('./components/enviar-contador-por-cnpj', { namedExports: { EnviarContadorPorCnpj: escreveProps('varios') } }),
  mock.module('./components/notas-filtros', { namedExports: { NotasFiltros: escreveProps('filtros') } }),
  mock.module('./components/notas-tabela', { namedExports: { NotasTabela: escreveProps('tabela') } }),
  mock.module('./components/inutilizar-faixa-dialogo', { namedExports: { InutilizarFaixaDialogo: escreveProps('faixa') } }),
  mock.module('./components/historico-faixas', { namedExports: { HistoricoFaixas: escreveProps('historico') } }),
]
after(() => { for (const m of mocks) m.restore() })

let Pagina: typeof import('./page')['default']
before(async () => { ;({ default: Pagina } = await import('./page')) })

const nome = () => randomUUID().slice(0, 8)
const abrir = (base: Base, papel: PapelDaSessao = 'admin_geral', params: { de?: string; ate?: string } = {}) =>
  pagina.renderizarComo(() => Pagina({ searchParams: Promise.resolve(params) }), base, papel, nome())
const db = () => pagina.db()

let sequencia = 0
const nota = (grupoId: string, cnpjGrupoId: string, status: string) =>
  db().execute(sql`insert into notas_fiscais_saida (grupo_id, cnpj_grupo_id, venda_numero, id_externo, ambiente, status, numero, serie, payload)
    values (${grupoId}, ${cnpjGrupoId}, 1, ${`ext629p${++sequencia}${randomUUID()}`}, 'Producao', ${status}, ${String(sequencia)}, '1', '{}'::jsonb)`)
const envio = (s: Base, quando: string, detalhe: Record<string, unknown>) =>
  db().execute(sql`insert into log_acoes (conta_id, grupo_id, usuario_id, tipo, detalhe, dia, criado_em)
    values (${s.contaId}, ${s.grupoId}, ${randomUUID()}, 'notas_enviadas_contador', ${JSON.stringify(detalhe)}::jsonb, ${quando.slice(0, 10)}, ${quando}::timestamptz)`)
const ULTIMO = /Último envio ao contador: ([^<]*)</

test('grupo de 1 CNPJ: o diálogo de sempre, com o e-mail do CNPJ e o último envio, mesmo o de antes da separação por CNPJ', async () => {
  const s = await pagina.conta(nome(), cnpjDeTeste())
  const cnpjId = await cnpjIdDoGrupo(db(), s.grupoId)
  await db().execute(sql`update cnpjs_grupo set email_contador = 'unico@escritorio.test' where id = ${cnpjId}`)
  await nota(s.grupoId, cnpjId, 'Autorizada')
  await nota(s.grupoId, cnpjId, 'Cancelada')

  let html = await abrir(s)
  assert.equal(ULTIMO.exec(html)![1], 'nenhum ainda')
  assert.equal(html.includes('id="varios"'), false)
  const { resumo } = propsDe<{ resumo: ResumoEnvio }>(html, 'um')
  assert.deepEqual([resumo.grupo, resumo.autorizadas, resumo.canceladas, resumo.emailSalvo, resumo.ultimoEnvio], [nomeDeTeste(P, s.nome), 1, 1, 'unico@escritorio.test', null])

  await envio(s, '2026-12-01T15:00:00Z', { para: 'velho@escritorio.test', notas: 38 }) // sem cnpjGrupoId: log antigo
  html = await abrir(s)
  assert.equal(ULTIMO.exec(html)![1], '01/12/2026, para velho@escritorio.test, 38 notas')
  assert.equal(propsDe<{ resumo: ResumoEnvio }>(html, 'um').resumo.ultimoEnvio, '01/12/2026, para velho@escritorio.test, 38 notas')
})

test('grupo de 2 ou mais CNPJs: uma linha por CNPJ na ordem do rótulo, inativo só com nota, e-mail e último envio de cada um, só o envio mais recente na página', async () => {
  const s = await pagina.doisCnpjs(nome())
  const cnpjCId = await semearSegundoCnpj(db(), s.grupoId)
  const cnpjDId = await semearSegundoCnpj(db(), s.grupoId)
  await db().execute(sql`update cnpjs_grupo set razao_social = 'EMPRESA C', ativo = false where id = ${cnpjCId}`)
  await db().execute(sql`update cnpjs_grupo set razao_social = 'EMPRESA D', ativo = false where id = ${cnpjDId}`)
  await db().execute(sql`update cnpjs_grupo set email_contador = 'a@escritorio.test' where id = ${s.cnpjAId}`)
  for (const [cnpj, status] of [[s.cnpjAId, 'Autorizada'], [s.cnpjAId, 'Autorizada'], [s.cnpjAId, 'Cancelada'], [s.cnpjBId, 'Autorizada'], [cnpjCId, 'Cancelada']]) {
    await nota(s.grupoId, cnpj, status)
  }
  await envio(s, '2026-11-20T15:00:00Z', { para: 'velho@escritorio.test', notas: 40 })
  await envio(s, '2026-12-01T15:00:00Z', { para: 'a@escritorio.test', notas: 5, cnpjGrupoId: s.cnpjAId })

  const html = await abrir(s)
  assert.equal(html.includes('id="um"'), false)
  const { resumo } = propsDe<{ resumo: ResumoPorCnpj }>(html, 'varios')
  assert.deepEqual(resumo.linhas.map(l => l.razao), ['EMPRESA A', 'EMPRESA B', 'EMPRESA C'], 'o inativo sem nota (D) fica de fora')
  const [a, b, c] = resumo.linhas
  assert.deepEqual([a.id, a.cnpj, a.ativo, a.autorizadas, a.canceladas, a.emailSalvo, a.ultimoEnvio], [s.cnpjAId, formatarCpfCnpj(s.cnpjA), true, 2, 1, 'a@escritorio.test', '01/12/2026, 5 notas'])
  assert.deepEqual([b.autorizadas, b.canceladas, b.emailSalvo, b.ultimoEnvio], [1, 0, null, null])
  assert.deepEqual([c.ativo, c.autorizadas, c.canceladas, c.tamanho], [false, 0, 1, { texto: 'menos de 1 MB', porLink: false }])
  assert.deepEqual([resumo.envioAntigo, resumo.periodo.length > 0], ['20/11/2026, para velho@escritorio.test, 40 notas', true], 'B ainda não tem envio próprio')
  assert.equal(ULTIMO.exec(html)![1], '01/12/2026, EMPRESA A, para a@escritorio.test, 5 notas')
})

test('grupo de 2 CNPJs sem nenhum envio: "nenhum ainda" e sem aviso do envio antigo; o aviso some quando todos os CNPJs têm envio próprio', async () => {
  const s = await pagina.doisCnpjs(nome())
  await nota(s.grupoId, s.cnpjAId, 'Autorizada')
  let html = await abrir(s)
  assert.equal(ULTIMO.exec(html)![1], 'nenhum ainda')
  assert.equal(propsDe<{ resumo: ResumoPorCnpj }>(html, 'varios').resumo.envioAntigo, null)

  await envio(s, '2026-11-20T15:00:00Z', { para: 'velho@escritorio.test', notas: 40 })
  await envio(s, '2026-12-01T15:00:00Z', { para: 'a@escritorio.test', notas: 5, cnpjGrupoId: s.cnpjAId })
  await envio(s, '2026-12-02T15:00:00Z', { para: 'b@escritorio.test', notas: 1, cnpjGrupoId: s.cnpjBId })
  html = await abrir(s)
  assert.equal(propsDe<{ resumo: ResumoPorCnpj }>(html, 'varios').resumo.envioAntigo, null)
  assert.equal(ULTIMO.exec(html)![1], '02/12/2026, EMPRESA B, para b@escritorio.test, 1 nota')
})

test('o aviso do envio antigo olha só os CNPJs que aparecem na lista: o inativo sem nota no período não o mantém', async () => {
  const s = await pagina.doisCnpjs(nome())
  const cnpjDId = await semearSegundoCnpj(db(), s.grupoId)
  await db().execute(sql`update cnpjs_grupo set razao_social = 'EMPRESA D', ativo = false where id = ${cnpjDId}`)
  await nota(s.grupoId, s.cnpjAId, 'Autorizada')
  await nota(s.grupoId, s.cnpjBId, 'Autorizada')
  await envio(s, '2026-11-20T15:00:00Z', { para: 'velho@escritorio.test', notas: 40 })
  await envio(s, '2026-12-01T15:00:00Z', { para: 'a@escritorio.test', notas: 5, cnpjGrupoId: s.cnpjAId })
  await envio(s, '2026-12-02T15:00:00Z', { para: 'b@escritorio.test', notas: 1, cnpjGrupoId: s.cnpjBId })
  const { resumo } = propsDe<{ resumo: ResumoPorCnpj }>(await abrir(s), 'varios')
  assert.deepEqual(resumo.linhas.map(l => l.razao), ['EMPRESA A', 'EMPRESA B'], 'D, inativo e sem nota, não aparece')
  assert.equal(resumo.envioAntigo, null)
})

test('aux_adm de um grupo de 2 CNPJs vê o diálogo por CNPJ com o que é do grupo dele, sem nada do grupo de outra Conta', async () => {
  const meu = await pagina.doisCnpjs(nome())
  const outro = await pagina.doisCnpjs(nome())
  await db().execute(sql`update cnpjs_grupo set email_contador = 'meu@escritorio.test' where id = ${meu.cnpjAId}`)
  await db().execute(sql`update cnpjs_grupo set email_contador = 'outro@escritorio.test' where id = ${outro.cnpjAId}`)
  await nota(meu.grupoId, meu.cnpjAId, 'Autorizada')
  await nota(outro.grupoId, outro.cnpjAId, 'Autorizada')
  await nota(outro.grupoId, outro.cnpjBId, 'Autorizada')
  await envio(meu, '2026-12-01T15:00:00Z', { para: 'meu@escritorio.test', notas: 1, cnpjGrupoId: meu.cnpjAId })
  await envio(outro, '2026-12-03T15:00:00Z', { para: 'outro@escritorio.test', notas: 2, cnpjGrupoId: outro.cnpjAId })

  const html = await abrir(meu, 'aux_adm')
  assert.equal(html.includes('id="um"'), false)
  const { resumo } = propsDe<{ resumo: ResumoPorCnpj }>(html, 'varios')
  assert.deepEqual(resumo.linhas.map(l => [l.id, l.autorizadas, l.emailSalvo, l.ultimoEnvio]),
    [[meu.cnpjAId, 1, 'meu@escritorio.test', '01/12/2026, 1 nota'], [meu.cnpjBId, 0, null, null]])
  assert.equal(ULTIMO.exec(html)![1], '01/12/2026, EMPRESA A, para meu@escritorio.test, 1 nota')
  assert.equal(html.includes('outro@escritorio.test'), false)
})

test('a chave do diálogo sai dos parâmetros da URL: a mesma sem parâmetros em dias diferentes, outra com de/ate', async () => {
  const s = await pagina.doisCnpjs(nome())
  // Só o relógio é simulado (a página usa o dia de hoje de Brasília quando a URL não traz o período).
  const resumoEm = async (dia: string, params: { de?: string; ate?: string } = {}) => {
    mock.timers.enable({ apis: ['Date'], now: new Date(`${dia}T15:00:00Z`) })
    try { return propsDe<{ resumo: ResumoPorCnpj }>(await abrir(s, 'admin_geral', params), 'varios').resumo } finally { mock.timers.reset() }
  }
  const ontem = await resumoEm('2026-12-15')
  const hoje = await resumoEm('2026-12-16')
  assert.deepEqual([ontem.ate, hoje.ate], ['2026-12-15', '2026-12-16'], 'o período calculado anda com o dia')
  assert.equal(ontem.chave, hoje.chave)
  const novembro = await resumoEm('2026-12-16', { de: '2026-11-01', ate: '2026-11-30' })
  const outro = await resumoEm('2026-12-16', { de: '2026-11-01', ate: '2026-11-29' })
  assert.deepEqual([novembro.de, novembro.ate], ['2026-11-01', '2026-11-30'])
  assert.equal(new Set([hoje.chave, novembro.chave, outro.chave]).size, 3, 'outro de/ate na URL, outra chave')
})

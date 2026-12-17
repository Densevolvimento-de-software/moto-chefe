// Teste de banco da página /financeiro com um CD no grupo (#631, PR4, ADR-0030): o filtro de loja não oferece o CD; os nomes de
// "Despesas por Loja" e o cartão por categoria seguem com ele, para a despesa antiga de loja que virou CD não aparecer como "Loja
// removida" nem sumir; e em "Resultado por Loja" a linha do CD só aparece se teve despesa. Só a fronteira de fora é simulada
// (sessão, cookie e redirect, em `paginaPorConta`) e os componentes que viram props em JSON; a página e as consultas rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { cnpjDeTeste, semearCd, semearUsuario, type Base } from '@/test/semear-conta'
import { semearDespesa } from '@/test/semear-despesas'

const P = 'CD631Y'
// Registrado antes do `after` de `paginaPorConta`, que apaga usuários e grupos: as despesas semeadas apontam para eles e têm de sair antes.
after(async () => {
  const grupos = sql`(select id from grupos where nome like ${`%${P}%`})`
  await pagina.db().execute(sql`delete from despesas where grupo_id in ${grupos}`)
  await pagina.db().execute(sql`delete from categorias_despesa where grupo_id in ${grupos}`)
})
const pagina = paginaPorConta(P)
const stubs = [
  mock.module('./components/financeiro-filtros', { namedExports: { FinanceiroFiltros: escreveProps('filtros') } }),
  mock.module('./components/resumo-lojas', { namedExports: { ResumoLojas: escreveProps('resultado') } }),
  mock.module('./components/resumo-despesas-loja-categoria', { namedExports: { ResumoDespesasLojaCategoria: escreveProps('categorias') } }),
]
after(() => { for (const m of stubs) m.restore() })

let Pagina: typeof import('./page')['default']
type Cenario = { base: Base; cdId: string | null }
let comDespesaNoCd: Cenario
let cdSemMovimento: Cenario
let semCd: Cenario
const OUTUBRO = { de: '2026-10-01', ate: '2026-10-31' }

async function cenario(nome: string, { comCd, despesaNoCd }: { comCd: boolean; despesaNoCd: boolean }): Promise<Cenario> {
  const base = await pagina.conta(nome, cnpjDeTeste())
  const cdId = comCd ? await semearCd(pagina.db(), base.grupoId, `CD ${P} ${nome}`) : null
  await pagina.db().execute(sql`insert into categorias_despesa (grupo_id, nome, grupo_dre, conta_como_despesa) values (${base.grupoId}, 'Aluguel', 'ocupacao', true)`)
  const usuarioId = await semearUsuario(pagina.db(), base, { papel: 'aux_adm', rotulo: 'lancador' })
  await semearDespesa(pagina.db(), { grupoId: base.grupoId, usuarioId, categoria: 'Aluguel', lojaId: base.lojaId, valor: '70.00', data: '2026-10-07' })
  if (cdId && despesaNoCd) await semearDespesa(pagina.db(), { grupoId: base.grupoId, usuarioId, categoria: 'Aluguel', lojaId: cdId, valor: '30.00', data: '2026-10-08' })
  return { base, cdId }
}

before(async () => {
  ;({ default: Pagina } = await import('./page'))
  comDespesaNoCd = await cenario('A', { comCd: true, despesaNoCd: true })
  cdSemMovimento = await cenario('B', { comCd: true, despesaNoCd: false })
  semCd = await cenario('C', { comCd: false, despesaNoCd: false })
})

const abrir = (c: Cenario, rotulo: string) =>
  pagina.renderizarComo(() => Pagina({ searchParams: Promise.resolve(OUTUBRO) }), c.base, 'admin_socio', rotulo)
const idsDoResultado = (html: string) => propsDe<{ resultado: { lojas: { lojaId: string }[] } }>(html, 'resultado').resultado.lojas.map(l => l.lojaId).sort()

test('o filtro de loja não oferece o CD, e a loja comum continua nele', async () => {
  const { lojas } = propsDe<{ lojas: { id: string }[] }>(await abrir(comDespesaNoCd, 'filtro'), 'filtros')
  assert.deepEqual(lojas.map(l => l.id), [comDespesaNoCd.base.lojaId])
})

test('a despesa antiga lançada na loja que virou CD sai com o nome do CD em "Despesas por Loja", não como "Loja removida"', async () => {
  const html = await abrir(comDespesaNoCd, 'despesas-por-loja')
  assert.match(html, new RegExp(`<span[^>]*>CD ${P} A</span>`), 'a linha da despesa do CD leva o nome dele')
  assert.ok(!html.includes('Loja removida'), 'nenhuma linha vira "Loja removida"')
})

test('o cartão de despesa por categoria da loja traz o CD, com o total da despesa antiga dele', async () => {
  const { lojas } = propsDe<{ lojas: { lojaId: string; total: number }[] }>(await abrir(comDespesaNoCd, 'categorias'), 'categorias')
  assert.deepEqual(lojas.map(l => [l.lojaId, l.total]).sort(), [[comDespesaNoCd.cdId, 30], [comDespesaNoCd.base.lojaId, 70]].sort())
})

test('Resultado por Loja: o CD com despesa antiga continua na tabela', async () => {
  assert.deepEqual(idsDoResultado(await abrir(comDespesaNoCd, 'resultado-com-despesa')), [comDespesaNoCd.base.lojaId, comDespesaNoCd.cdId!].sort())
})

test('Resultado por Loja: o CD sem venda e sem despesa não vira linha, e a despesa da loja não muda', async () => {
  const html = await abrir(cdSemMovimento, 'resultado-zerado')
  assert.deepEqual(idsDoResultado(html), [cdSemMovimento.base.lojaId])
  const { resultado } = propsDe<{ resultado: { totais: { despesa: number } } }>(html, 'resultado')
  assert.equal(resultado.totais.despesa, 70)
})

test('grupo sem CD: o filtro, os nomes e o resultado são os de sempre (C19)', async () => {
  const html = await abrir(semCd, 'sem-cd')
  assert.deepEqual(propsDe<{ lojas: { id: string }[] }>(html, 'filtros').lojas.map(l => l.id), [semCd.base.lojaId])
  assert.deepEqual(idsDoResultado(html), [semCd.base.lojaId])
  assert.ok(!html.includes('Loja removida'))
})

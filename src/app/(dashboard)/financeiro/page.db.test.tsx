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
import { semearDespesa, semearLancamentoCaixa, semearSaidaDoExtrato } from '@/test/semear-despesas'

const P = 'CD631Y'
// Registrado antes do `after` de `paginaPorConta`, que apaga usuários e grupos: as despesas semeadas apontam para eles e têm de sair antes.
after(async () => {
  const grupos = sql`(select id from grupos where nome like ${`%${P}%`})`
  await pagina.db().execute(sql`delete from despesas_open_finance where grupo_id in ${grupos}`)
  await pagina.db().execute(sql`delete from lancamentos_caixa where loja_id in (select id from lojas where grupo_id in ${grupos})`)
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
type Cenario = { base: Base; cdId: string | null; usuarioId: string }
let comDespesaNoCd: Cenario
let cdSemMovimento: Cenario
let semCd: Cenario
let comGeral: Cenario
let cdSemMovimentoComGeral: Cenario
let outraConta: Cenario
let contaComGeral: Cenario
const OUTUBRO = { de: '2026-10-01', ate: '2026-10-31' }

async function cenario(nome: string, { comCd, despesaNoCd }: { comCd: boolean; despesaNoCd: boolean }): Promise<Cenario> {
  const base = await pagina.conta(nome, cnpjDeTeste())
  const cdId = comCd ? await semearCd(pagina.db(), base.grupoId, `CD ${P} ${nome}`) : null
  await pagina.db().execute(sql`insert into categorias_despesa (grupo_id, nome, grupo_dre, conta_como_despesa) values (${base.grupoId}, 'Aluguel', 'ocupacao', true)`)
  const usuarioId = await semearUsuario(pagina.db(), base, { papel: 'aux_adm', rotulo: 'lancador' })
  await semearDespesa(pagina.db(), { grupoId: base.grupoId, usuarioId, categoria: 'Aluguel', lojaId: base.lojaId, valor: '70.00', data: '2026-10-07' })
  if (cdId && despesaNoCd) await semearDespesa(pagina.db(), { grupoId: base.grupoId, usuarioId, categoria: 'Aluguel', lojaId: cdId, valor: '30.00', data: '2026-10-08' })
  return { base, cdId, usuarioId }
}

// Despesa sem loja (a despesa geral da estrutura), que o Financeiro rateia entre as lojas da tabela.
const semearGeral = (c: Cenario) =>
  semearDespesa(pagina.db(), { grupoId: c.base.grupoId, usuarioId: c.usuarioId, categoria: 'Aluguel', lojaId: null, valor: '100.00', data: '2026-10-09' })

before(async () => {
  ;({ default: Pagina } = await import('./page'))
  comDespesaNoCd = await cenario('A', { comCd: true, despesaNoCd: true })
  cdSemMovimento = await cenario('B', { comCd: true, despesaNoCd: false })
  semCd = await cenario('C', { comCd: false, despesaNoCd: false })

  // #914: sem venda no mês, a despesa geral (100) se divide pelas linhas da tabela; o CD com despesa antiga (30) é uma delas.
  comGeral = await cenario('D', { comCd: true, despesaNoCd: true })
  await semearGeral(comGeral)
  // Compra de moto lançada no CD: fora do cálculo da despesa, mas dentro do cartão de Compras, que a loja filtrada não pode ver.
  await pagina.db().execute(sql`insert into categorias_despesa (grupo_id, nome, grupo_dre, conta_como_despesa) values (${comGeral.base.grupoId}, 'Compra de Motos', 'ocupacao', false)`)
  await semearDespesa(pagina.db(), { grupoId: comGeral.base.grupoId, usuarioId: comGeral.usuarioId, categoria: 'Compra de Motos', lojaId: comGeral.cdId, valor: '20.00', data: '2026-10-10' })
  cdSemMovimentoComGeral = await cenario('E', { comCd: true, despesaNoCd: false })
  await semearGeral(cdSemMovimentoComGeral)

  // Duas Contas, cada uma com despesa geral; a outra ainda tem CD com despesa antiga, saída do extrato sem loja e saída de caixa.
  contaComGeral = await cenario('F', { comCd: false, despesaNoCd: false })
  await semearGeral(contaComGeral)
  outraConta = await cenario('G', { comCd: true, despesaNoCd: true })
  await semearGeral(outraConta)
  await semearSaidaDoExtrato(pagina.db(), { grupoId: outraConta.base.grupoId, categoria: 'Aluguel', lojaId: null, data: '2026-10-12' })
  await semearLancamentoCaixa(pagina.db(), { lojaId: outraConta.base.lojaId, usuarioId: outraConta.usuarioId, data: '2026-10-13' })
})

const abrir = (c: Cenario, rotulo: string, filtro: Record<string, string> = {}) =>
  pagina.renderizarComo(() => Pagina({ searchParams: Promise.resolve({ ...OUTUBRO, ...filtro }) }), c.base, 'admin_socio', rotulo)
const comFiltro = (c: Cenario, rotulo: string) => abrir(c, rotulo, { loja: c.base.lojaId })
const resultadoDe = (html: string) => propsDe<{ resultado: { lojas: { lojaId: string; despesaPropria: number; despesaRateada: number }[]; totais: { despesa: number } } }>(html, 'resultado').resultado
const COMPRAS = 'Compras \\(Motos, Capacetes, Peças\\)'
/** O valor do cartão (texto da tela) de título `titulo`, que entra numa expressão regular. */
const cartao = (html: string, titulo: string) =>
  new RegExp(`${titulo}</[a-z]+>.*?<p[^>]*>([^<]*)</p>`, 's').exec(html)![1].replace(/\u00a0/g, ' ')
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

test('com filtro de loja, o rateio da despesa geral é o mesmo da visão sem filtro, com o CD de despesa antiga na divisão', async () => {
  const { lojaId } = comGeral.base
  const semFiltro = resultadoDe(await abrir(comGeral, 'rateio-sem-filtro'))
  const comFiltroDeLoja = resultadoDe(await comFiltro(comGeral, 'rateio-com-filtro'))
  assert.equal(semFiltro.lojas.find(l => l.lojaId === lojaId)!.despesaRateada, 50)
  assert.equal(comFiltroDeLoja.lojas.find(l => l.lojaId === lojaId)!.despesaRateada, 50)
})

test('com filtro de loja, o cartão de despesa é a despesa própria mais a fatia rateada (70 + 50)', async () => {
  assert.equal(cartao(await comFiltro(comGeral, 'cartao-despesa'), 'Despesas Operac.'), '-R$ 120,00')
})

test('Resultado por Loja: com filtro de loja a tabela é igual à da visão sem filtro', async () => {
  const semFiltro = resultadoDe(await abrir(comGeral, 'tabela-sem-filtro'))
  const comFiltroDeLoja = resultadoDe(await comFiltro(comGeral, 'tabela-com-filtro'))
  assert.deepEqual(comFiltroDeLoja, semFiltro)
  assert.equal(comFiltroDeLoja.lojas.find(l => l.lojaId === comGeral.cdId)!.despesaPropria, 30)
})

test('com filtro de loja, o CD sem venda e sem despesa fica fora da tabela e a loja recebe a despesa geral inteira', async () => {
  const semFiltro = resultadoDe(await abrir(cdSemMovimentoComGeral, 'cd-zerado-sem-filtro'))
  const comFiltroDeLoja = resultadoDe(await comFiltro(cdSemMovimentoComGeral, 'cd-zerado-com-filtro'))
  assert.deepEqual(comFiltroDeLoja.lojas.map(l => [l.lojaId, l.despesaRateada]), [[cdSemMovimentoComGeral.base.lojaId, 100]])
  assert.deepEqual(comFiltroDeLoja, semFiltro)
})

test('com filtro de loja, as despesas e as compras continuam só as da loja escolhida mais a despesa geral', async () => {
  const sem = await abrir(comGeral, 'recorte-sem-filtro')
  assert.equal(cartao(sem, COMPRAS), 'R$ 20,00')
  const html = await comFiltro(comGeral, 'recorte-com-filtro')
  assert.equal(cartao(html, COMPRAS), 'R$ 0,00')
  const { lojas } = propsDe<{ lojas: { lojaId: string; total: number }[] }>(html, 'categorias')
  assert.deepEqual(lojas.map(l => [l.lojaId, l.total]), [[comGeral.base.lojaId, 70]])
  assert.ok(!new RegExp(`<span[^>]*>CD ${P} D</span>`).test(html), '"Despesas por Loja" não traz o CD')
})

test('a despesa de outra Conta não entra no rateio nem nos cartões, com e sem filtro de loja', async () => {
  const { lojaId } = contaComGeral.base
  for (const [rotulo, html] of [['sem filtro', await abrir(contaComGeral, 'isola-sem-filtro')], ['com filtro', await comFiltro(contaComGeral, 'isola-com-filtro')]]) {
    assert.deepEqual(resultadoDe(html).lojas.map(l => [l.lojaId, l.despesaPropria, l.despesaRateada]), [[lojaId, 70, 100]], rotulo)
    assert.equal(cartao(html, 'Despesas Operac.'), '-R$ 170,00', rotulo)
    assert.ok(!html.includes('Loja removida'), rotulo)
  }
})

test('o cartão de Compras soma a categoria escrita com outra grafia, na despesa e no extrato (#1085)', async () => {
  const c = await cenario('H', { comCd: false, despesaNoCd: false })
  await pagina.db().execute(sql`insert into categorias_despesa (grupo_id, nome, grupo_dre, conta_como_despesa) values (${c.base.grupoId}, 'COMPRA de motos', 'ocupacao', false)`)
  await semearDespesa(pagina.db(), { grupoId: c.base.grupoId, usuarioId: c.usuarioId, categoria: 'COMPRA de motos', lojaId: c.base.lojaId, valor: '20.00', data: '2026-10-10' })
  await semearSaidaDoExtrato(pagina.db(), { grupoId: c.base.grupoId, categoria: ' compra capacetes ', lojaId: c.base.lojaId, data: '2026-10-12' })

  assert.equal(cartao(await abrir(c, 'compras-grafia'), COMPRAS), 'R$ 50,00')
})

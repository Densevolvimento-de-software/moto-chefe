// Teste de banco do início de PIX e Conciliação por grupo (#1086), contra o Postgres descartável: telas, buscas do painel
// e contador do Dashboard num grupo com data própria, lado a lado com outro grupo da mesma Conta e com outra Conta, ambos
// sem data. Simulados: a fronteira de fora do Next (sessão, cookies, redirect e cache) e os componentes de cliente das telas.
import { after, before, mock, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { sessaoDe } from '@/test/sessao'
import { semearVendaPeca } from '@/test/semear-alvos-conciliacao'
import { cnpjDeTeste, idDoInsert, semearGrupo, semearUsuario, type Base } from '@/test/semear-conta'

const pagina = paginaPorConta('INI1086')
const mocks = [
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('@/app/(dashboard)/conciliacao/components/upload-relatorio', { namedExports: { UploadRelatorio: escreveProps('upload') } }),
  mock.module('@/app/(dashboard)/conciliacao/components/transacoes-conciliacao', { namedExports: { TransacoesConciliacao: escreveProps('cartoes') } }),
  mock.module('@/app/(dashboard)/pix-mcp/components/pix-topo', { namedExports: { PixTopo: escreveProps('topo') } }),
  mock.module('@/app/(dashboard)/pix-mcp/components/pix-lista', { namedExports: { PixLista: escreveProps('pix') } }),
]
after(() => { for (const m of mocks) m.restore() })

let Conciliacao: typeof import('./page')['default']
let PixMcp: typeof import('@/app/(dashboard)/pix-mcp/page')['default']
let actions: typeof import('./actions')
let contarPendenciasCartao: typeof import('@/lib/queries/conciliacao-pendentes')['contarPendenciasCartao']
let getGrupoAtivo: typeof import('@/lib/grupo')['getGrupoAtivo']
before(async () => {
  ;({ default: Conciliacao } = await import('./page'))
  ;({ default: PixMcp } = await import('@/app/(dashboard)/pix-mcp/page'))
  actions = await import('./actions')
  ;({ contarPendenciasCartao } = await import('@/lib/queries/conciliacao-pendentes'))
  ;({ getGrupoAtivo } = await import('@/lib/grupo'))
})

// Datas das linhas: antes da data geral (01/08), véspera da data do grupo (01/11) e o 1º dia dela.
const CARTOES = [
  { rotulo: 'julho', dia: '2026-07-31', valor: 100, conciliado: false },
  { rotulo: 'vespera', dia: '2026-10-31', valor: 100, conciliado: false },
  { rotulo: 'inicio', dia: '2026-11-01', valor: 100, conciliado: false },
  { rotulo: 'vespera conciliada', dia: '2026-10-31', valor: 200, conciliado: true },
  { rotulo: 'inicio conciliada', dia: '2026-11-01', valor: 200, conciliado: true },
]
const PIX = [
  { rotulo: 'julho', em: '2026-07-31T23:59:59-03:00' },
  { rotulo: 'vespera', em: '2026-10-31T23:59:59-03:00' },
  { rotulo: 'inicio', em: '2026-11-01T00:00:00-03:00' },
]

/** Um grupo semeado com as linhas acima, uma venda de peça para o painel e quem opera a loja. */
async function semearLinhas(base: Base) {
  const db = pagina.db()
  const rotulos = new Map<string, string>()
  const ids: Record<string, string> = {}
  for (const c of CARTOES) {
    const id = await idDoInsert(db, sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, nsu, valor_bruto, tipo, conciliado)
      values (${base.grupoId}, 'stone', ${c.dia}, ${randomUUID()}, ${c.valor}, 'credito', ${c.conciliado}) returning id`)
    rotulos.set(id, c.rotulo)
    ids[`cartao ${c.rotulo}`] = id
  }
  for (const p of PIX) {
    const id = await idDoInsert(db, sql`insert into pix_recebimentos_mcp (grupo_id, conta_id, banco, transacao_id, data, valor, pagador_nome)
      values (${base.grupoId}, 'conta-sintetica', 'Banco sintético', ${randomUUID()}, ${p.em}::timestamptz, 100, 'Pagador sintético') returning id`)
    rotulos.set(id, p.rotulo)
    ids[`pix ${p.rotulo}`] = id
  }
  const usuarioId = await semearUsuario(db, base, { papel: 'aux_adm' })
  const peca = await semearVendaPeca(db, { lojaId: base.lojaId, usuarioId }, [{ tipo: 'pix', valor: 100 }])
  return { base, ids, rotulos, sessao: sessaoDe(base, 'aux_adm', usuarioId), alvo: { tipo: 'peca' as const, id: peca } }
}
type Semeado = Awaited<ReturnType<typeof semearLinhas>>

/** `g`: grupo com início em 01/11; `h`: outro grupo da mesma Conta e `b`: outra Conta, os dois sem data. */
async function cenario(t: TestContext) {
  const db = pagina.db()
  const contaA = await pagina.conta(randomUUID().slice(0, 8), cnpjDeTeste())
  const contaB = await pagina.conta(randomUUID().slice(0, 8), cnpjDeTeste())
  const nomeH = randomUUID().slice(0, 8)
  const segundoGrupo = { ...contaA, nome: nomeH, ...(await semearGrupo(db, contaA.contaId, { prefixo: contaA.prefixo, nome: nomeH, cnpj: cnpjDeTeste() })) }
  const [g, h, b] = [await semearLinhas(contaA), await semearLinhas(segundoGrupo), await semearLinhas(contaB)]
  await definirInicio(g, '2026-11-01')
  // O helper apaga vendas e grupos sem contar com estas linhas.
  t.after(async () => {
    const grupos = sql.param([g, h, b].map(x => x.base.grupoId))
    await db.execute(sql`delete from pix_recebimentos_mcp where grupo_id = any(${grupos}::uuid[])`)
    await db.execute(sql`delete from conciliacoes_cartao where grupo_id = any(${grupos}::uuid[])`)
  })
  return { g, h, b }
}
const definirInicio = (x: Semeado, dia: string) => pagina.db().execute(sql`update grupos set inicio_conciliacao = ${dia} where id = ${x.base.grupoId}`)

const rotulosDe = (x: Semeado, linhas: { id: string }[]) => linhas.map(l => x.rotulos.get(l.id) ?? 'de outro grupo').sort()

async function telaDaConciliacao(x: Semeado, filtro: 'pendentes' | 'conciliadas' | 'todas') {
  const html = await pagina.renderizarComo(() => Conciliacao({ searchParams: Promise.resolve({ filtro }) }), x.base, 'aux_adm', randomUUID().slice(0, 8))
  return { html, linhas: rotulosDe(x, propsDe<{ linhas: { id: string }[] }>(html, 'cartoes').linhas) }
}

type Topo = { itens: { rotulo: string; valor: string; nota: string }[]; from: string; min: string }
async function telaDoPix(x: Semeado, params: { from?: string; to?: string }) {
  const html = await pagina.renderizarComo(() => PixMcp({ searchParams: Promise.resolve(params) }), x.base, 'vendedor', randomUUID().slice(0, 8))
  const { itens, from, min } = propsDe<Topo>(html, 'topo')
  // O valor formatado vem com espaço que não quebra.
  const total = `${itens[0].valor.replace(/\s/g, ' ')} em ${itens[0].nota}`
  return { from, min, total, linhas: rotulosDe(x, propsDe<{ linhas: { id: string }[] }>(html, 'pix').linhas) }
}

test('/conciliacao: listas e contadores do grupo com data começam nela; outro grupo e outra Conta seguem desde 01/08', async t => {
  const { g, h, b } = await cenario(t)
  const desde0108 = {
    pendentes: ['inicio', 'vespera'], conciliadas: ['inicio conciliada', 'vespera conciliada'],
    todas: ['inicio', 'inicio conciliada', 'vespera', 'vespera conciliada'], cabecalho: '2 pendentes · 2 conciliadas',
  }
  const esperado = [
    [g, { pendentes: ['inicio'], conciliadas: ['inicio conciliada'], todas: ['inicio', 'inicio conciliada'], cabecalho: '1 pendente · 1 conciliada' }],
    [h, desde0108],
    [b, desde0108],
  ] as const
  for (const [x, quer] of esperado) {
    for (const filtro of ['pendentes', 'conciliadas', 'todas'] as const) {
      const tela = await telaDaConciliacao(x, filtro)
      assert.deepEqual(tela.linhas, quer[filtro], filtro)
      assert.ok(tela.html.includes(quer.cabecalho), `${filtro}: ${quer.cabecalho}`)
    }
  }
})

test('o contador do Dashboard conta o mesmo que o cabeçalho da conciliação, em cada grupo', async t => {
  const { g, h, b } = await cenario(t)
  for (const [x, pendentes, frase] of [[g, 1, '1 pendente ·'], [h, 2, '2 pendentes ·'], [b, 2, '2 pendentes ·']] as const) {
    pagina.entrar(x.sessao)
    assert.equal(await contarPendenciasCartao(await getGrupoAtivo(x.sessao)), pendentes)
    assert.ok((await telaDaConciliacao(x, 'pendentes')).html.includes(frase))
  }
})

test('/pix-mcp com data anterior na URL: lista, total, período e mínimo começam à 00:00 de Brasília do dia do grupo', async t => {
  const { g, h, b } = await cenario(t)
  const url = { from: '2026-07-01', to: '2026-12-31' }
  assert.deepEqual(await telaDoPix(g, url), { from: '2026-11-01', min: '2026-11-01', total: 'R$ 100,00 em 1 transações', linhas: ['inicio'] })
  const desde0108 = { from: '2026-08-01', min: '2026-08-01', total: 'R$ 200,00 em 2 transações', linhas: ['inicio', 'vespera'] }
  assert.deepEqual(await telaDoPix(h, url), desde0108)
  assert.deepEqual(await telaDoPix(b, url), desde0108)
})

test('/pix-mcp sem período na URL: o período mostrado e o mínimo não ficam antes da data do grupo', async t => {
  const { g } = await cenario(t)
  // Data no futuro: passa do dia 1º do mês corrente, seja qual for o dia em que o teste roda.
  await definirInicio(g, '2099-03-15')
  assert.deepEqual(await telaDoPix(g, {}), { from: '2099-03-15', min: '2099-03-15', total: 'R$ 0,00 em 0 transações', linhas: [] })
})

test('as buscas de cartão e de PIX do painel não oferecem linha anterior à data do grupo', async t => {
  const { g, h, b } = await cenario(t)
  for (const [x, quer] of [[g, ['inicio']], [h, ['inicio', 'vespera']], [b, ['inicio', 'vespera']]] as const) {
    pagina.entrar(x.sessao)
    assert.deepEqual(rotulosDe(x, await actions.buscarConciliacoesPorValor(100)), quer, 'cartão por valor')
    assert.deepEqual(rotulosDe(x, await actions.buscarConciliacoesLivres('100,00')), quer, 'cartão livre')
    assert.deepEqual(rotulosDe(x, (await actions.buscarPixParaOAlvo(x.alvo, 100)).pix), quer, 'PIX do pagamento')
    assert.deepEqual(rotulosDe(x, await actions.buscarPixLivres('100,00')), quer, 'PIX livre')
  }
})

test('vínculo feito em linha anterior à data do grupo continua no painel da venda', async t => {
  const { g } = await cenario(t)
  const db = pagina.db()
  await db.execute(sql`update conciliacoes_cartao set peca_venda_id = ${g.alvo.id} where id = ${g.ids['cartao vespera conciliada']}`)
  await db.execute(sql`update pix_recebimentos_mcp set tipo_correspondencia = 'peca', peca_venda_id = ${g.alvo.id} where id = ${g.ids['pix vespera']}`)
  pagina.entrar(g.sessao)
  assert.deepEqual(rotulosDe(g, await actions.buscarConciliacoesDoAlvo(g.alvo)), ['vespera conciliada'])
  assert.deepEqual(rotulosDe(g, await actions.buscarPixDoAlvo(g.alvo)), ['vespera'])
})

// Teste de banco do relatório impresso de vendas (#505), contra o Postgres descartável.
// Só a fronteira de fora é simulada: sessão, cookie de grupo ativo e o redirect do Next.
// Escopo de lojas, filtros e a consulta rodam de verdade.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { idDoInsert, semearContaBase, semearGrupo, semearLoja, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { paginaPorConta } from '@/test/pagina-por-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let Pagina: typeof import('./page')['default']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
let gruposLiberadosVivos: typeof import('@/lib/grupos-liberados')['gruposLiberadosVivos']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ default: Pagina } = await import('./page'))
  ;({ usuarioDaRede, gruposLiberadosVivos } = await import('@/lib/grupos-liberados'))
})
// Registrada antes do paginaPorConta (os `after` rodam na ordem de registro). Vendas e pedidos saem antes dos
// usuários, que o paginaPorConta apaga pelo prefixo; liberações de grupo também prendem usuários.
after(async () => {
  await db.execute(sql`delete from vendas where moto_id in (select id from motos where chassi like ${PREFIXO + '%'})`)
  await db.execute(sql`delete from pedidos_venda where moto_id in (select id from motos where chassi like ${PREFIXO + '%'})`)
  await db.execute(sql`delete from motos where chassi like ${PREFIXO + '%'}`)
  await db.execute(sql`delete from grupos_liberados where usuario_id in (select id from usuarios where email like ${'%-' + PREFIXO.toLowerCase() + '-%'})
    or liberado_por in (select id from usuarios where email like ${'%-' + PREFIXO.toLowerCase() + '-%'})`)
})

const PREFIXO = 'IMP505'
const pagina = paginaPorConta(PREFIXO)
const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// Nome cru da loja: a Conta de teste tem um grupo só, então a tela imprime o nome sem o grupo.
const nomeDaLoja = async (lojaId: string): Promise<string> => (await execRows(sql`select nome from lojas where id = ${lojaId}`))[0].nome
const nomeDoGrupo = async (grupoId: string): Promise<string> => (await execRows(sql`select nome from grupos where id = ${grupoId}`))[0].nome

// Uma venda efetivada numa loja, com cliente de nome conhecido e status de conciliação.
async function venda(lojaId: string, vendedorId: string, o: { cliente: string; valor: number; conciliacao?: string; diasAtras?: number }) {
  const modeloId = await semearModelo(db, `M505-${randomUUID().slice(0, 8)}`)
  const chassi = `IMP505${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`
  const motoId = await idDoInsert(db, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status)
    values (${chassi}, ${modeloId}, ${lojaId}, 'CINZA', '1', 'vendida') returning id`)
  const pedidoId = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id, status)
    values (${motoId}, ${lojaId}, ${vendedorId}, 'efetivado') returning id`)
  await db.execute(sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento, status_conciliacao, data_venda)
    values (${pedidoId}, ${motoId}, ${lojaId}, ${vendedorId}, ${vendedorId}, ${o.cliente}, '52998224725', ${o.valor}, 'pix', ${o.conciliacao ?? 'pendente'},
      now() - ${o.diasAtras ?? 0}::int * interval '1 day')`)
  return chassi
}

// Conta A (dois lojas no mesmo grupo), Conta B à parte e Conta C de onde vem o admin de rede, que
// recebe o grupo da Conta A como liberado.
async function cenario() {
  const suf = randomUUID()
  const a = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-a`, cnpj: suf.slice(0, 14) })
  const a2Id = await semearLoja(db, a.grupoId, `${PREFIXO} ${suf} Loja A2`)
  // Segundo grupo da Conta A, com uma loja: só o sócio que vê os dois grupos o enxerga.
  const g2 = await semearGrupo(db, a.contaId, { prefixo: PREFIXO, nome: `${suf}-g2`, cnpj: suf.slice(12, 26) })
  const b = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-b`, cnpj: suf.slice(4, 18) })
  const c = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-c`, cnpj: suf.slice(8, 22) })

  const socioA = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const auxA = await semearUsuario(db, a, { papel: 'aux_adm', rotulo: 'aux' })
  const vendedorA = await semearUsuario(db, a, { papel: 'vendedor', rotulo: 'vend' })
  const socioB = await semearUsuario(db, b, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const redeC = await semearUsuario(db, c, { papel: 'admin_rede', rotulo: 'rede' })

  await venda(a.lojaId, vendedorA, { cliente: 'Cliente A1 pendente', valor: 1000, conciliacao: 'pendente' })
  await venda(a.lojaId, vendedorA, { cliente: 'Cliente A1 antigo', valor: 700, diasAtras: 45 })
  await venda(a2Id, vendedorA, { cliente: 'Cliente A2 conciliada', valor: 2000, conciliacao: 'aprovado' })
  const chassiB1 = await venda(b.lojaId, vendedorA, { cliente: 'Cliente B1', valor: 500 })
  await venda(g2.lojaId, vendedorA, { cliente: 'Cliente G2', valor: 800 })
  await venda(c.lojaId, vendedorA, { cliente: 'Cliente C1 da rede', valor: 300 })
  await db.execute(sql`insert into grupos_liberados (usuario_id, grupo_id, liberado_por) values (${redeC}, ${a.grupoId}, ${socioA})`)

  const nomes = {
    lojaA1: await nomeDaLoja(a.lojaId), lojaA2: await nomeDaLoja(a2Id), lojaB: await nomeDaLoja(b.lojaId),
    grupoA: await nomeDoGrupo(a.grupoId), lojaG2: await nomeDaLoja(g2.lojaId), grupoG2: await nomeDoGrupo(g2.grupoId),
  }
  return { a, a2Id, b, c, socioA, auxA, socioB, redeC, chassiB1, g2, nomes }
}

const sessao = (id: string, base: Base, papel: string, lojaId: string | null = base.lojaId): Record<string, unknown> =>
  ({ id, nome: `${papel}-teste`, email: `${papel}-${id}@teste.invalid`, papel, lojaId, contaId: base.contaId, gruposAcesso: papel === 'admin_socio' ? [base.grupoId] : [], gruposAprovacao: [] })

const abrir = (params: Record<string, string>) => pagina.renderizarSessao(() => Pagina({ searchParams: Promise.resolve(params) }))

test('sócio vê as vendas das lojas do grupo, com o total da lista', async () => {
  const c = await cenario()
  pagina.entrar(sessao(c.socioA, c.a, 'admin_socio', null), undefined)
  const html = await abrir({})
  assert.ok(html.includes('Cliente A1 pendente') && html.includes('Cliente A2 conciliada'))
  assert.ok(!html.includes('Cliente B1') && !html.includes('Cliente C1 da rede'))
  assert.ok(html.includes(reais(3000)))
  // O relatório da Conta A traz o nome das duas lojas dela e não traz a loja nem a moto da Conta B.
  assert.ok(html.includes(c.nomes.lojaA1) && html.includes(c.nomes.lojaA2))
  assert.ok(!html.includes(c.nomes.lojaB) && !html.includes(c.chassiB1))
})

test('sócio com dois grupos: o relatório traz as vendas dos dois e cada loja com o nome do grupo', async () => {
  const c = await cenario()
  pagina.entrar({ ...sessao(c.socioA, c.a, 'admin_socio', null), gruposAcesso: [c.a.grupoId, c.g2.grupoId] })
  const html = await abrir({})
  assert.ok(html.includes('Cliente A1 pendente') && html.includes('Cliente G2'))
  assert.ok(html.includes(`${c.nomes.lojaG2} (${c.nomes.grupoG2})`), 'a loja do segundo grupo sai com o grupo')
  assert.ok(html.includes(`${c.nomes.lojaA1} (${c.nomes.grupoA})`), 'a loja do grupo A sai com o grupo')
})

test('aux_adm com grupo marcado (459): sem URL, o relatório traz só a própria loja; com "todas", as vendas dos dois grupos; a da Conta B fica de fora', async () => {
  const c = await cenario()
  pagina.entrar({ ...sessao(c.auxA, c.a, 'aux_adm'), gruposAcesso: [c.a.grupoId, c.g2.grupoId] })
  const padrao = await abrir({})
  assert.ok(padrao.includes('Cliente A1 pendente') && !padrao.includes('Cliente A2 conciliada') && !padrao.includes('Cliente G2'), 'sem URL: só a própria loja')
  assert.ok(padrao.includes(reais(1000)), 'total da própria loja')
  const html = await abrir({ loja: 'todas' })
  assert.ok(html.includes('Cliente A1 pendente') && html.includes('Cliente A2 conciliada') && html.includes('Cliente G2'), '"todas" traz as lojas dos dois grupos')
  assert.ok(!html.includes('Cliente B1') && !html.includes(c.nomes.lojaB))
  assert.ok(html.includes(reais(3800)))
})

test('aux_adm escolhe qualquer loja do próprio grupo na URL (459, 02/12): sai só a loja escolhida; a loja de outra Conta cai no padrão', async () => {
  const c = await cenario()
  pagina.entrar(sessao(c.auxA, c.a, 'aux_adm'))
  const html = await abrir({ loja: c.a2Id })
  assert.ok(html.includes('Cliente A2 conciliada'), 'a loja escolhida sai')
  assert.ok(!html.includes('Cliente A1 pendente'), 'a outra loja do grupo, não escolhida, fica fora')
  assert.ok(html.includes(`Loja: ${c.nomes.lojaA2}`))
  const padrao = await abrir({ loja: c.b.lojaId })
  assert.ok(padrao.includes('Cliente A1 pendente') && !padrao.includes('Cliente A2 conciliada'), 'a loja da Conta B na URL cai no padrão: a própria loja do aux (A1)')
  assert.ok(!padrao.includes(c.nomes.lojaB))
  const todas = await abrir({ loja: 'todas' })
  assert.ok(todas.includes('Cliente A1 pendente') && todas.includes('Cliente A2 conciliada'), '"Todas as lojas" traz as lojas do grupo')
})

test('vendedor é recusado: manda para o dashboard e não recebe nenhuma venda', async () => {
  const c = await cenario()
  pagina.entrar(sessao(c.auxA, c.a, 'vendedor'))
  await assert.rejects(abrir({}), /redirect \/dashboard/)
})

test('Conta B com a loja da Conta A na URL não recebe nada da Conta A', async () => {
  const c = await cenario()
  pagina.entrar(sessao(c.socioB, c.b, 'admin_socio', null), undefined)
  const html = await abrir({ loja: c.a.lojaId })
  assert.ok(html.includes('Cliente B1'))
  assert.ok(!html.includes('Cliente A1 pendente') && !html.includes('Cliente A2 conciliada'))
  assert.ok(html.includes(c.chassiB1) && html.includes(`Loja: ${c.nomes.lojaB}`))
  assert.ok(!html.includes(c.nomes.lojaA1) && !html.includes(c.nomes.lojaA2))
})

test('filtro de conciliação do relatório traz só o status pedido na URL', async () => {
  const c = await cenario()
  pagina.entrar(sessao(c.socioA, c.a, 'admin_socio', null), undefined)
  const html = await abrir({ conc: 'conciliada' })
  assert.ok(html.includes('Cliente A2 conciliada'))
  assert.ok(!html.includes('Cliente A1 pendente'))
})

test('admin de rede no grupo liberado vê o grupo liberado, não as vendas da própria Conta', async () => {
  const c = await cenario()
  const liberados = await gruposLiberadosVivos(c.redeC)
  const crua = { id: c.redeC, nome: 'rede-teste', email: `rede-${c.redeC}@teste.invalid`, papel: 'admin_rede', lojaId: null, contaId: c.c.contaId, gruposAcesso: [], gruposAprovacao: [] }
  pagina.entrar(usuarioDaRede(crua, liberados, c.a.grupoId) as unknown as Record<string, unknown>, c.a.grupoId)
  const html = await abrir({})
  assert.ok(html.includes('Cliente A1 pendente') && html.includes('Cliente A2 conciliada'))
  assert.ok(!html.includes('Cliente C1 da rede'))
})

test('sem período na URL, o relatório traz os últimos 30 dias; com período, traz o que o período pede', async () => {
  const c = await cenario()
  pagina.entrar(sessao(c.socioA, c.a, 'admin_socio', null), undefined)
  const padrao = await abrir({})
  assert.ok(padrao.includes('Cliente A1 pendente'))
  assert.ok(!padrao.includes('Cliente A1 antigo'))
  const comPeriodo = await abrir({ de: '2000-01-01' })
  assert.ok(comPeriodo.includes('Cliente A1 antigo'))
})

test('filtro que não acha venda mostra o aviso de vazio e nenhum total', async () => {
  const c = await cenario()
  pagina.entrar(sessao(c.socioA, c.a, 'admin_socio', null), undefined)
  const html = await abrir({ q: 'CHASSI-QUE-NAO-EXISTE' })
  assert.ok(html.includes('Nenhuma venda com estes filtros.'))
  assert.ok(!html.includes('Total:'))
})

// O total da impressão é a soma das linhas que ela mostra, o mesmo número da lista para cada papel.
const totalNaPagina = (valor: number) => new RegExp(`Total: (<!-- -->)?${reais(valor).replace(/[.$]/g, '\\$&')}`)

test('o total bate com a soma das vendas que cada papel vê', async () => {
  const c = await cenario()

  pagina.entrar(sessao(c.socioA, c.a, 'admin_socio', null), undefined)
  const socio = await abrir({})
  assert.ok(typeof socio === 'string' && totalNaPagina(3000).test(socio))

  pagina.entrar(sessao(c.auxA, c.a, 'aux_adm'))
  // Padrão do aux de um grupo: a própria loja (A1: 1000; a venda de 45 dias fica fora). "Todas as lojas" traz o grupo: 3000.
  const aux = await abrir({})
  assert.ok(typeof aux === 'string' && totalNaPagina(1000).test(aux))
  const auxTodas = await abrir({ loja: 'todas' })
  assert.ok(typeof auxTodas === 'string' && totalNaPagina(3000).test(auxTodas))

  pagina.entrar(sessao(c.socioB, c.b, 'admin_socio', null), undefined)
  const contaB = await abrir({})
  assert.ok(typeof contaB === 'string' && totalNaPagina(500).test(contaB))

  const liberados = await gruposLiberadosVivos(c.redeC)
  pagina.entrar(usuarioDaRede({ id: c.redeC, nome: 'rede-teste', email: `rede-${c.redeC}@teste.invalid`, papel: 'admin_rede', lojaId: null, contaId: c.c.contaId, gruposAcesso: [], gruposAprovacao: [] }, liberados, c.a.grupoId) as unknown as Record<string, unknown>, c.a.grupoId)
  const rede = await abrir({})
  assert.ok(typeof rede === 'string' && totalNaPagina(3000).test(rede))
})

test('impressão: "Todas as lojas" do sócio deixa a loja inativa de fora, também com ela na URL; a ativa continua', async () => {
  const c = await cenario()
  const lojaFechada = await semearLoja(db, c.a.grupoId, `${PREFIXO} loja fechada da impressão`)
  await venda(lojaFechada, c.auxA, { cliente: 'Cliente loja fechada', valor: 400 })
  await db.execute(sql`update lojas set ativa = false where id = ${lojaFechada}`)
  pagina.entrar(sessao(c.socioA, c.a, 'admin_socio', null), undefined)
  try {
    const semUrl = await abrir({})
    const daFechada = await abrir({ loja: lojaFechada })
    assert.ok(semUrl.includes('Cliente A1 pendente'), 'controle: a loja ativa entra em "Todas as lojas"')
    assert.ok(!semUrl.includes('Cliente loja fechada'), 'sem URL, "Todas as lojas" deixa a loja inativa de fora')
    assert.ok(!daFechada.includes('Cliente loja fechada'), 'loja inativa na URL cai em "Todas as lojas": a venda dela fica de fora')
    assert.ok(daFechada.includes('Cliente A1 pendente'), 'loja inativa na URL cai em "Todas as lojas": a ativa continua')
  } finally {
    await db.execute(sql`delete from vendas where loja_id = ${lojaFechada}`)
    await db.execute(sql`delete from pedidos_venda where loja_id = ${lojaFechada}`)
    await db.execute(sql`delete from motos where loja_id = ${lojaFechada}`)
    await db.execute(sql`delete from lojas where id = ${lojaFechada}`)
  }
})

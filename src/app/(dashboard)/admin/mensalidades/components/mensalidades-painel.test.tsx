// Admin > Mensalidades por loja (#704, PR4, variante A): o grupo com as lojas embaixo. O selo do grupo é o pior caso das lojas, o CD
// aparece como loja que não paga, a loja sem ficha manda ligar uma em Adesões (a que tem ficha e não tem valor manda preencher a
// ficha), o grupo isento "não cobra e não bloqueia" e a linha vermelha do topo conta lojas, não grupos. Só as Server Actions e o toast
// são a fronteira de fora.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { botao, clicar, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { GrupoMensalidade } from '../actions'

const { dom, desmontar: desmontarDom } = montarDom()
after(desmontarDom)
const confirmou: string[] = []
;(dom.window as unknown as { confirm: (t: string) => boolean }).confirm = texto => { confirmou.push(texto); return true }

const isentar = mock.fn(async (_id: string, _isento: boolean): Promise<{ ok: true } | { ok: false; erro: string }> => ({ ok: true }))
const conferir = mock.fn(async (_id: string): Promise<{ ok: true; paga: boolean; motivo: string } | { ok: false; erro: string }> => ({ ok: true, paga: false, motivo: 'Nenhum pagamento aprovado encontrado' }))
const toast = { success: mock.fn(), error: mock.fn(), info: mock.fn() }
const mocks = [
  mock.module('../actions', { namedExports: { marcarIsentoAction: (id: string, v: boolean) => isentar(id, v), conferirPagamentoAction: (id: string) => conferir(id) } }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [isentar, conferir, ...Object.values(toast)]) m.mock.resetCalls()
  isentar.mock.mockImplementation(async () => ({ ok: true }))
  confirmou.length = 0
  for (const d of montados.splice(0)) await d()
})

const HOJE = '2026-12-14'
type Cobranca = GrupoMensalidade['lojas'][number]['abertas'][number]
const cobranca = (o: Partial<Cobranca> = {}): Cobranca => ({
  id: 'c-1', grupoId: 'g', lojaId: 'l', tipo: 'mensalidade', competencia: '2026-12', valor: '399.00', acrescimo: '8.78', vencimento: '2026-12-08', temLink: true, total: 407.78, recusa: null, ...o,
})
const loja = (nome: string, o: Partial<GrupoMensalidade['lojas'][number]> = {}): GrupoMensalidade['lojas'][number] => ({
  id: `id-${nome}`, nome, tipo: 'loja', ativa: true, paga: true, valor_mensal: '399.00', tem_ficha: true, bloqueada: false, abertas: [], ...o,
})
const grupo = (nome: string, lojas: GrupoMensalidade['lojas'], o: Partial<GrupoMensalidade> = {}): GrupoMensalidade => ({
  id: `g-${nome}`, nome, isento: false, primeiro_acesso_em: '2026-10-10', lojas, ...o,
})
const atrasada = (id = 'c-1') => cobranca({ id })
// Na ordem do servidor: as lojas que pagam primeiro, o CD no fim.
const norte = (o: Partial<GrupoMensalidade> = {}, bairro: Partial<GrupoMensalidade['lojas'][number]> = { bloqueada: true, abertas: [atrasada()] }) =>
  grupo('Grupo Norte', [loja('Loja Bairro', bairro), loja('Loja Centro'), loja('CD Norte', { tipo: 'cd', paga: false, valor_mensal: null })], o)
const sul = () => grupo('Grupo Sul', [loja('Loja Única', { abertas: [cobranca({ id: 'c-sul', vencimento: '2026-12-20', total: 399 })] }), loja('CD Sul', { tipo: 'cd', paga: false, valor_mensal: null })],
  { primeiro_acesso_em: '2026-11-03' })

async function montar(grupos: GrupoMensalidade[], hoje = HOJE) {
  const { MensalidadesPainel } = await import('./mensalidades-painel')
  const t = await montarDialogo(MensalidadesPainel, { grupos, hoje })
  montados.push(t.desmontar)
  return t
}
const chevron = (nome: string) => document.querySelector(`button[aria-label$="${nome}"]`)

test('visão geral: o grupo com loja bloqueada vem aberto, com as lojas, o selo "1 loja bloqueada" e o CD como loja que não paga; o grupo a vencer vem recolhido', async () => {
  await montar([norte(), sul()])
  const tela = textoDaTela()
  assert.match(tela, /1 loja com mensalidade vencida: Loja Bairro \(Grupo Norte\)/)
  assert.match(tela, /Grupo Norte1 loja bloqueada/)
  assert.match(tela, /2 lojas pagantes · 1 CD · 1º acesso em 10\/10\/2026/)
  assert.match(tela, /Loja CentroEm diaR\$ 399,00 por mês/)
  assert.match(tela, /Loja BairroBloqueadaR\$ 399,00 por mês2026-12 · R\$ 407,78 · vence 08\/12\/2026Conferir agora/)
  assert.match(tela, /CD NorteCDnão paga/)
  assert.match(tela, /Grupo SulEm aberto/)
  assert.match(tela, /1 loja pagante · 1 CD · 1º acesso em 03\/11\/2026/)
  assert.ok(!tela.includes('Loja Única'), 'o grupo a vencer, com um CD, vem recolhido: o CD não pede atenção')
})

test('o chevron abre e recolhe o grupo, sem mexer nos outros', async () => {
  const t = await montar([norte(), sul()])
  await t.act(async () => clicar(chevron('Grupo Sul')))
  assert.match(textoDaTela(), /Loja ÚnicaEm abertoR\$ 399,00 por mês2026-12 · R\$ 399,00 · vence 20\/12\/2026Conferir agora/)
  assert.match(textoDaTela(), /Loja BairroBloqueada/)
  await t.act(async () => clicar(chevron('Grupo Norte')))
  assert.ok(!textoDaTela().includes('Loja BairroBloqueada'), 'recolhido, só a linha vermelha do topo cita a loja')
  assert.match(textoDaTela(), /Loja Única/)
})

test('a seta do grupo é um botão de 44 px no celular, com o mesmo rótulo aberta ou recolhida e aria-controls que aponta para a lista de lojas aberta', async () => {
  const t = await montar([norte(), sul()])
  const seta = (nome: string) => chevron(nome) as HTMLButtonElement
  const listaDe = (nome: string) => document.getElementById(seta(nome).getAttribute('aria-controls') ?? 'sem-id')
  // Em 390 px o alvo de 44 px com a caixa inteira empurraria o "Isentar" para a linha de baixo (o protótipo o põe na linha do nome).
  assert.ok(['size-11', '-mx-2.5'].every(c => seta('Grupo Norte').className.includes(c)), 'alvo de 44 px no celular, com a caixa ocupando só o ícone')
  assert.deepEqual([seta('Grupo Norte').getAttribute('aria-label'), seta('Grupo Norte').getAttribute('aria-expanded')], ['Ver lojas de Grupo Norte', 'true'])
  assert.ok(listaDe('Grupo Norte')?.querySelector('li'), 'aberta: aria-controls aponta para a lista de lojas')
  assert.deepEqual([seta('Grupo Sul').getAttribute('aria-label'), seta('Grupo Sul').getAttribute('aria-expanded'), seta('Grupo Sul').getAttribute('aria-controls')],
    ['Ver lojas de Grupo Sul', 'false', null], 'recolhida: o mesmo rótulo, e nada para apontar')
  await t.act(async () => clicar(seta('Grupo Sul')))
  assert.deepEqual([seta('Grupo Sul').getAttribute('aria-label'), seta('Grupo Sul').getAttribute('aria-expanded')], ['Ver lojas de Grupo Sul', 'true'], 'o rótulo não muda ao abrir')
  assert.ok(listaDe('Grupo Sul')?.querySelector('li'))
})

test('grupo isento: selo "Isento", "Voltar a cobrar", as lojas isentas, "não cobra e não bloqueia" e nenhuma linha vermelha; a cobrança vencida segue com "Conferir agora"', async () => {
  await montar([norte({ isento: true }), sul()])
  const tela = textoDaTela()
  assert.match(tela, /Grupo NorteIsento/)
  assert.match(tela, /1º acesso em 10\/10\/2026 · não cobra e não bloqueia/)
  assert.match(tela, /Loja CentroIsentoR\$ 399,00 por mês/)
  assert.match(tela, /Loja BairroIsentoR\$ 399,00 por mês2026-12 · R\$ 407,78 · vence 08\/12\/2026Conferir agora/)
  assert.ok(botao('Voltar a cobrar'))
  assert.ok(!tela.includes('mensalidade vencida'), 'grupo isento não entra na lista de vencidas')
})

test('adesão aberta: a loja aparece bloqueada e a cobrança, sem competência, vem como "Adesão" com "Conferir agora"', async () => {
  await montar([norte({}, { bloqueada: true, abertas: [cobranca({ id: 'c-adesao', tipo: 'adesao', competencia: null, valor: '1500.00', acrescimo: '0', vencimento: '2026-12-14', total: 1500 })] }), sul()])
  const tela = textoDaTela()
  assert.match(tela, /Grupo Norte1 loja bloqueada/)
  assert.match(tela, /Loja BairroBloqueadaR\$ 399,00 por mêsAdesão · R\$ 1\.500,00 · vence 14\/12\/2026Conferir agora/)
  assert.ok(!tela.includes('mensalidade vencida'), 'a adesão que vence hoje bloqueia sem estar vencida')
})

test('loja sem ficha: "Sem ficha" e a ordem de ligar uma em Adesões, sem cobrança; o grupo sem problema fica "Em dia"', async () => {
  await montar([norte({}, { valor_mensal: null, tem_ficha: false }), sul()])
  assert.match(textoDaTela(), /Loja BairroSem fichaSem valor \(ligue uma ficha à loja em Adesões\)/)
  assert.match(textoDaTela(), /Grupo NorteEm dia/)
})

test('loja com ficha e sem valor mensal: "Sem valor" e a ordem de preencher a ficha, não "Sem ficha"; o grupo vem aberto por causa dela', async () => {
  await montar([norte({}, { valor_mensal: null, tem_ficha: true }), sul()])
  assert.match(textoDaTela(), /Loja BairroSem valorSem valor \(preencha na ficha, em Adesões\)/)
  assert.ok(!textoDaTela().includes('Sem ficha') && !textoDaTela().includes('ligue uma ficha'))
})

test('a linha vermelha conta lojas, não grupos: duas lojas vencidas do mesmo grupo e uma de outro somam três', async () => {
  const doisAtrasos = grupo('Grupo Dois', [loja('Loja A', { abertas: [atrasada('a')] }), loja('Loja B', { abertas: [atrasada('b')] })])
  await montar([doisAtrasos, norte()])
  const tela = textoDaTela()
  assert.match(tela, /3 lojas com mensalidade vencida: Loja A \(Grupo Dois\), Loja B \(Grupo Dois\), Loja Bairro \(Grupo Norte\)/)
  assert.match(tela, /Grupo Dois2 lojas vencidas/)
})

// 25/12/2026 é feriado numa sexta (prazo sem multa na segunda, 28/12); 11/12/2026 é sexta útil.
for (const [vencimento, hoje, vencida] of [
  ['2026-12-25', '2026-12-26', false], ['2026-12-25', '2026-12-28', false], ['2026-12-25', '2026-12-29', true],
  ['2026-12-11', '2026-12-11', false], ['2026-12-11', '2026-12-12', true],
] as const) {
  test(`vencimento ${vencimento} visto em ${hoje}: ${vencida ? 'loja vencida, na linha vermelha' : 'loja em aberto, fora da linha vermelha'}`, async () => {
    const t = await montar([grupo('Grupo Prazo', [loja('Loja Bairro', { abertas: [cobranca({ vencimento, acrescimo: '0', total: 399 })] })])], hoje)
    assert.equal(textoDaTela().includes('1 loja com mensalidade vencida: Loja Bairro (Grupo Prazo)'), vencida)
    assert.match(textoDaTela(), vencida ? /Grupo Prazo1 loja vencida/ : /Grupo PrazoEm aberto/)
    // Vencida já vem aberto; a vencer, recolhido.
    if (!vencida) await t.act(async () => clicar(chevron('Grupo Prazo')))
    assert.match(textoDaTela(), vencida ? /Loja BairroVencida/ : /Loja BairroEm aberto/)
  })
}

test('grupo sem 1º acesso e grupo sem loja: "ainda sem 1º acesso", "Sem 1º acesso" e "0 lojas pagantes"', async () => {
  const semValor = { valor_mensal: null, tem_ficha: true }
  await montar([
    grupo('Grupo Novo', [loja('Loja Nova')], { primeiro_acesso_em: null }),
    grupo('Grupo Rascunho Novo', [loja('Loja Rascunho', semValor)], { primeiro_acesso_em: null }),
    grupo('Grupo Vazio', []),
  ])
  const tela = textoDaTela()
  assert.match(tela, /Grupo NovoSem 1º acessoIsentar1 loja pagante · ainda sem 1º acesso/)
  assert.match(tela, /Grupo Rascunho NovoSem 1º acessoIsentar1 loja pagante · ainda sem 1º acesso/, 'sem 1º acesso vale mais que "Sem valor"')
  assert.match(tela, /Grupo VazioSem fichaIsentar0 lojas pagantes · 1º acesso em 10\/10\/2026/)
  assert.ok(chevron('Grupo Novo'), 'o grupo com loja tem como abrir a lista')
  assert.ok(!chevron('Grupo Vazio'), 'o grupo sem loja não tem lista para abrir')
})

test('grupo com 1º acesso em que nenhuma loja está em dia mostra "Sem valor" se alguma loja tem ficha sem valor, senão "Sem ficha", nunca "Em dia"; com uma loja em dia, volta a "Em dia"', async () => {
  const semFicha = { valor_mensal: null, tem_ficha: false }
  const semValor = { valor_mensal: null, tem_ficha: true }
  await montar([
    grupo('Grupo Sem', [loja('Loja A', semFicha), loja('Loja B', semFicha)]),
    grupo('Grupo Rascunho', [loja('Loja V', semValor)]),
    grupo('Grupo Misto', [loja('Loja E', semFicha), loja('Loja F', semValor)]),
    grupo('Grupo Metade', [loja('Loja C', semFicha), loja('Loja D')]),
    grupo('Grupo Outra', [loja('Loja G', semValor), loja('Loja H')]),
  ])
  assert.match(textoDaTela(), /Grupo SemSem fichaIsentar2 lojas pagantes/)
  assert.match(textoDaTela(), /Grupo RascunhoSem valorIsentar1 loja pagante/)
  assert.match(textoDaTela(), /Grupo MistoSem valorIsentar2 lojas pagantes/, 'uma loja com ficha sem valor basta, mesmo com outra sem ficha')
  assert.match(textoDaTela(), /Grupo MetadeEm diaIsentar2 lojas pagantes/)
  assert.match(textoDaTela(), /Grupo OutraEm diaIsentar2 lojas pagantes/, 'a loja em dia vale mais que a de ficha sem valor')
})

test('loja desativada com cobrança em aberto: aparece como "Desativada" e "não paga", com a cobrança e "Conferir agora"', async () => {
  await montar([grupo('Grupo Fechou', [loja('Loja Fechada', { ativa: false, paga: false, abertas: [atrasada()] }), loja('Loja Aberta', { bloqueada: true, abertas: [atrasada('b')] })])])
  assert.match(textoDaTela(), /Loja FechadaDesativadanão paga2026-12 · R\$ 407,78 · vence 08\/12\/2026Conferir agora/)
  assert.match(textoDaTela(), /1 loja pagante/)
})

test('loja desativada com cobrança bloqueada: o selo do grupo e a abertura dele contam com ela, e ela não entra nas lojas pagantes', async () => {
  await montar([grupo('Grupo Fechou', [loja('Loja Aberta'), loja('Loja Fechada', { ativa: false, paga: false, bloqueada: true, abertas: [atrasada()] })])])
  const tela = textoDaTela()
  assert.match(tela, /Grupo Fechou1 loja bloqueada/)
  assert.match(tela, /1 loja pagante · 1º acesso/)
  assert.match(tela, /Loja FechadaDesativadanão paga2026-12 · R\$ 407,78/, 'o grupo vem aberto por causa dela')
})

test('cobrança sem link: "o cron tenta de novo" só para loja que paga em grupo que cobra; loja desativada e grupo isento só dizem "sem link"', async () => {
  const semLink = [cobranca({ id: 'c-sem-link', temLink: false })]
  await montar([
    grupo('Grupo Cobra', [loja('Loja Paga', { abertas: semLink })]),
    grupo('Grupo Fechou', [loja('Loja Fechada', { ativa: false, paga: false, abertas: semLink }), loja('Loja Aberta')]),
    grupo('Grupo Isento', [loja('Loja Isenta', { abertas: semLink })], { isento: true }),
  ])
  const tela = textoDaTela()
  assert.equal(tela.split('sem link (o cron tenta de novo)').length - 1, 1, 'só a loja que paga, do grupo que cobra')
  assert.match(tela, /Loja PagaVencida.*?vence 08\/12\/2026 · sem link \(o cron tenta de novo\)Conferir agora/)
  assert.match(tela, /Loja FechadaDesativadanão paga.*?vence 08\/12\/2026 · sem linkConferir agora/)
  assert.match(tela, /Loja IsentaIsento.*?vence 08\/12\/2026 · sem linkConferir agora/)
})

// A frase "(o cron tenta de novo)" só aparece onde o cron pede o link (`adesoesPendentes`, `lojasCobraveis`): loja com ficha ligada; a
// mensalidade também precisa de valor na ficha, a adesão não. O teste lê só o texto da tela, nas quatro combinações.
test('cobrança sem link de loja sem ficha ou de ficha sem valor: a tela só promete o cron para a adesão de ficha sem valor', async () => {
  const sem = (id: string, o: Partial<Cobranca> = {}) => [cobranca({ id, temLink: false, ...o })]
  const adesao = { tipo: 'adesao', competencia: null } as const
  const linhaDaLoja = (nome: string) => [...document.querySelectorAll('li')].find(li => li.textContent?.startsWith(nome))?.textContent ?? ''
  const lojas = {
    'Solta Mensal': { tem_ficha: false, valor_mensal: null, abertas: sem('a') },
    'Solta Adesao': { tem_ficha: false, valor_mensal: null, abertas: sem('b', adesao) },
    'Rascunho Mensal': { tem_ficha: true, valor_mensal: null, abertas: sem('c') },
    'Rascunho Adesao': { tem_ficha: true, valor_mensal: null, abertas: sem('d', adesao) },
  }
  await montar([grupo('Grupo Fichas', Object.entries(lojas).map(([nome, o]) => loja(nome, o)))])
  for (const nome of Object.keys(lojas)) assert.ok(linhaDaLoja(nome).includes('sem link'), `${nome}: a cobrança sem link aparece`)
  assert.deepEqual(Object.keys(lojas).map(nome => linhaDaLoja(nome).includes('sem link (o cron tenta de novo)')), [false, false, false, true])
})

test('pagamento recusado: o grupo a vencer vem aberto por causa dele, com a linha embaixo da cobrança no dia de Brasília; sem recusa, segue recolhido', async () => {
  const aVencer = (o: Partial<Cobranca> = {}) => cobranca({ vencimento: '2026-12-20', acrescimo: '0', total: 399, ...o })
  // 01h30 de 29/12 em UTC ainda é 28/12 em Brasília.
  const recusa = { em: new Date('2026-12-29T01:30:00.000Z'), motivo: 'valor pago R$ 399,00 menor que o devido R$ 407,38' }
  await montar([
    grupo('Grupo Recusa', [loja('Loja Recusada', { abertas: [aVencer({ recusa })] })]),
    grupo('Grupo Calmo', [loja('Loja Calma', { abertas: [aVencer({ id: 'c-2' })] })]),
  ])
  const tela = textoDaTela()
  assert.match(tela, /Grupo RecusaEm aberto/)
  assert.match(tela, /Loja RecusadaEm abertoR\$ 399,00 por mês2026-12 · R\$ 399,00 · vence 20\/12\/2026Pagamento recusado em 28\/12: valor pago R\$ 399,00 menor que o devido R\$ 407,38Conferir agora/)
  assert.ok(!tela.includes('Loja Calma'), 'o grupo sem recusa e a vencer segue recolhido')
  assert.equal(tela.split('Pagamento recusado').length - 1, 1)
})

test('"Conferir agora" pede a conferência da cobrança dela e mostra o resultado; o erro do servidor aparece no toast', async () => {
  const t = await montar([norte()])
  await t.clique('Conferir agora')
  assert.deepEqual(conferir.mock.calls.map(c => c.arguments[0]), ['c-1'])
  assert.deepEqual(toast.info.mock.calls.map(c => c.arguments[0]), ['Nenhum pagamento aprovado encontrado'])
  conferir.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'Não deu para consultar o Mercado Pago agora' }))
  await t.clique('Conferir agora')
  assert.deepEqual(toast.error.mock.calls.map(c => c.arguments[0]), ['Não deu para consultar o Mercado Pago agora'])
})

test('"Isentar" confirma antes, chama a action do grupo e trava os botões enquanto envia', async () => {
  let liberar: () => void = () => {}
  isentar.mock.mockImplementationOnce(() => new Promise(ok => { liberar = () => ok({ ok: true }) }))
  const t = await montar([norte(), sul()])
  await t.act(async () => { clicar(botao('Isentar')); await esperar(20) })
  assert.match(confirmou[0], /^Isentar Grupo Norte\?/)
  assert.deepEqual(isentar.mock.calls.map(c => c.arguments), [['g-Grupo Norte', true]])
  assert.ok([...document.querySelectorAll('button')].filter(b => ['Isentar', 'Conferir agora'].includes((b.textContent ?? '').trim())).every(b => (b as HTMLButtonElement).disabled),
    'enquanto envia, nenhum botão de ação está liberado')
  await t.act(async () => { liberar(); await esperar(20) })
  assert.ok([...document.querySelectorAll('button')].filter(b => (b.textContent ?? '').trim() === 'Conferir agora').every(b => !(b as HTMLButtonElement).disabled))
  assert.deepEqual(toast.success.mock.calls.map(c => c.arguments[0]), ['Grupo isento'])
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { vencimento, cobrancasDevidas, valorBase, acrescimoAtraso, bloqueiaEm, prazoSemMulta, estaVencida, competencia, estaBloqueado, podePagarMensalidade, valorAtualizado, adesaoACobrar, ehRegimeNovo, basePrimeiraMensalidade, taxaDaPrimeiraMensalidade, deveCairNaTela, lojasBloqueadas, veFaixaDaMensalidade, valorDevidoNoPagamento, type AbertaDaLoja } from './regras'
import { usuarioDaRede } from '@/lib/grupos-liberados'
import { usuarioComCargo } from '@/lib/usuario-com-cargo'

// 15/03/2027 às 10h em Brasília.
const ACESSO = new Date('2027-03-15T13:00:00Z')

test('1ª mensalidade vence 30 dias após o 1º acesso', () => {
  assert.equal(vencimento(ACESSO, 0), '2027-04-14')
})

test('as seguintes vencem no mesmo dia dos meses seguintes', () => {
  assert.equal(vencimento(ACESSO, 1), '2027-05-14')
  assert.equal(vencimento(ACESSO, 9), '2028-01-14')
})

test('1º acesso às 22h de Brasília conta no dia de Brasília, não no UTC', () => {
  // 31/03 22h BRT = 01/04 01h UTC.
  assert.equal(vencimento(new Date('2027-04-01T01:00:00Z'), 0), '2027-04-30')
})

test('dia 29, 30 ou 31 vira 28 a partir da 2ª mensalidade', () => {
  const acesso = new Date('2027-03-31T13:00:00Z') // 1ª vence 30/04
  assert.equal(vencimento(acesso, 0), '2027-04-30')
  assert.equal(vencimento(acesso, 1), '2027-05-28')
  assert.equal(vencimento(acesso, 2), '2027-06-28')
})

test('competência é o mês do vencimento', () => {
  assert.equal(competencia('2027-04-14'), '2027-04')
})

test('a cobrança nasce quando faltam 10 dias ou menos', () => {
  assert.deepEqual(cobrancasDevidas(ACESSO, '2027-04-03'), [])
  assert.deepEqual(cobrancasDevidas(ACESSO, '2027-04-04').map(c => c.vencimento), ['2027-04-14'])
})

test('cron parado: devolve também as que ficaram para trás', () => {
  assert.deepEqual(cobrancasDevidas(ACESSO, '2027-06-05').map(c => c.competencia), ['2027-04', '2027-05', '2027-06'])
})

test('implantação vai só na 1ª', () => {
  assert.equal(valorBase(0, 499, 999), 1498)
  assert.equal(valorBase(1, 499, 999), 499)
})

test('sem atraso, sem acréscimo', () => {
  assert.equal(acrescimoAtraso(499, '2027-04-14', '2027-04-14'), 0)
  assert.equal(acrescimoAtraso(499, '2027-04-14', '2027-04-10'), 0)
})

test('atraso: multa de 2% mais 1% ao mês pro rata dia', () => {
  // 30 dias: 9,98 + 4,99
  assert.equal(acrescimoAtraso(499, '2027-04-14', '2027-05-14'), 14.97)
  // 1 dia: 9,98 + 0,17
  assert.equal(acrescimoAtraso(499, '2027-04-14', '2027-04-15'), 10.15)
})

test('vencimento em dia útil: o prazo é o próprio dia, e o dia seguinte já é 1 dia de atraso', () => {
  assert.equal(prazoSemMulta('2026-12-24'), '2026-12-24')
  assert.equal(acrescimoAtraso(399, '2026-12-24', '2026-12-24'), 0)
  // 1 dia: multa de 7,98 + juros de 0,13.
  assert.equal(acrescimoAtraso(399, '2027-04-14', '2027-04-15'), 8.11)
})

test('venceu no Natal de 2026, uma sexta: sem multa nem juros até segunda 28/12; em 29/12 conta 1 dia, não 4', () => {
  for (const hoje of ['2026-12-26', '2026-12-27', '2026-12-28']) assert.equal(acrescimoAtraso(399, '2026-12-25', hoje), 0, hoje)
  assert.equal(acrescimoAtraso(399, '2026-12-25', '2026-12-29'), 8.11)
})

test('venceu no sábado ou no domingo: paga na segunda sem acréscimo', () => {
  for (const venc of ['2026-11-28', '2026-11-29']) assert.equal(acrescimoAtraso(399, venc, '2026-11-30'), 0, venc)
})

test('virada do ano: 31/12 e 01 a 03/01 pagam sem multa até 04/01; em 05/01 é 1 dia', () => {
  for (const venc of ['2026-12-31', '2027-01-01', '2027-01-03']) {
    assert.equal(prazoSemMulta(venc), '2027-01-04', venc)
    assert.equal(acrescimoAtraso(399, venc, '2027-01-04'), 0, venc)
    assert.equal(acrescimoAtraso(399, venc, '2027-01-05'), 8.11, venc)
  }
})

test('feriado móvel e último dia útil do ano adiam o prazo', () => {
  const casos = [
    ['2027-02-06', '2027-02-10'], // sábado de Carnaval: só a quarta de cinzas
    ['2027-03-26', '2027-03-29'], // Sexta-feira Santa
    ['2027-05-27', '2027-05-28'], // Corpus Christi
    ['2028-12-29', '2029-01-02'], // último dia útil de 2028
  ]
  for (const [venc, prazo] of casos) assert.equal(prazoSemMulta(venc), prazo, venc)
})

test('vencida é a que passou do prazo sem multa, não a que passou do vencimento', () => {
  // 25/12/2026 é feriado numa sexta: o prazo é a segunda, 28/12.
  for (const hoje of ['2026-12-25', '2026-12-26', '2026-12-28']) assert.equal(estaVencida('2026-12-25', hoje), false, hoje)
  assert.equal(estaVencida('2026-12-25', '2026-12-29'), true)
  // Vencimento em dia útil: vencida já no dia seguinte.
  assert.equal(estaVencida('2026-12-11', '2026-12-11'), false)
  assert.equal(estaVencida('2026-12-11', '2026-12-12'), true)
})

test('adesão vencida em feriado segue sem multa nem juros', () => {
  assert.deepEqual(valorAtualizado({ tipo: 'adesao', valor: '399.00', vencimento: '2026-12-25' }, '2027-01-05'), { acrescimo: 0, total: 399 })
})

test('o dia não útil não adia o bloqueio: quem venceu em 25/12 bloqueia em 31/12', () => {
  assert.equal(bloqueiaEm('2026-12-25'), '2026-12-31')
})

test('bloqueia no 6º dia após o vencimento', () => {
  assert.equal(bloqueiaEm('2027-04-14'), '2027-04-20')
})

test('bloqueio: em dia ou até o 5º dia de atraso, não; no 6º, sim', () => {
  assert.equal(estaBloqueado([{ tipo: 'mensalidade', vencimento: '2027-04-14' }], '2027-04-19'), false)
  assert.equal(estaBloqueado([{ tipo: 'mensalidade', vencimento: '2027-04-14' }], '2027-04-20'), true)
  assert.equal(estaBloqueado([], '2027-04-20'), false)
})

test('só admin_socio e admin_geral pagam pelo sistema', () => {
  assert.equal(podePagarMensalidade('admin_socio'), true)
  assert.equal(podePagarMensalidade('admin_geral'), true)
  assert.equal(podePagarMensalidade('aux_adm'), false)
  assert.equal(podePagarMensalidade('vendedor'), false)
})

test('valor atualizado soma o acréscimo do atraso', () => {
  assert.deepEqual(valorAtualizado({ tipo: 'mensalidade', valor: 499, vencimento: '2027-04-14' }, '2027-04-14'), { acrescimo: 0, total: 499 })
  assert.deepEqual(valorAtualizado({ tipo: 'mensalidade', valor: 499, vencimento: '2027-04-14' }, '2027-05-14'), { acrescimo: 14.97, total: 513.97 })
})

// R$ 399 vencidos na sexta 25/12/2026 (prazo sem multa: 28/12), com o link já refeito em 30/12: gravado 407,25.
const REFEITO = { tipo: 'mensalidade' as const, valor: '399.00', acrescimo: '8.25', vencimento: '2026-12-25' }

test('pagamento criado no prazo deve o valor do dia dele, ainda que o link tenha sido refeito depois com encargos', () => {
  assert.equal(valorDevidoNoPagamento(REFEITO, '2026-12-24T10:00:00.000-04:00'), 399)
})

test('pagamento criado depois do prazo, com o link já refeito, deve o gravado', () => {
  assert.equal(valorDevidoNoPagamento(REFEITO, '2026-12-30T10:00:00.000-04:00'), 407.25)
})

test('link de um dia pago no seguinte deve o gravado, que é menor que o valor do dia da criação', () => {
  // Link de 29/12 (407,11); em 30/12 a dívida já é 407,25.
  assert.equal(valorDevidoNoPagamento({ ...REFEITO, acrescimo: '8.11' }, '2026-12-30T10:00:00.000-04:00'), 407.11)
})

test('pagamento criado depois do prazo sem o link ter sido refeito deve o gravado, sem encargos', () => {
  assert.equal(valorDevidoNoPagamento({ ...REFEITO, acrescimo: '0.00' }, '2026-12-30T10:00:00.000-04:00'), 399)
})

test('data de criação ausente, nula, vazia ou inválida: deve o gravado', () => {
  for (const criadoEm of [undefined, null as unknown as undefined, '', 'ontem']) assert.equal(valorDevidoNoPagamento(REFEITO, criadoEm), 407.25, String(criadoEm))
})

test('o dia da criação é o de Brasília, qualquer que seja o fuso escrito na data', () => {
  // 28/12, último dia do prazo, às 23h30 de Brasília.
  for (const criadoEm of ['2026-12-29T02:30:00.000Z', '2026-12-28T22:30:00.000-04:00']) assert.equal(valorDevidoNoPagamento(REFEITO, criadoEm), 399, criadoEm)
  // 29/12 às 00h30 de Brasília: 1 dia de atraso.
  for (const criadoEm of ['2026-12-29T03:30:00.000Z', '2026-12-28T23:30:00.000-04:00']) assert.equal(valorDevidoNoPagamento(REFEITO, criadoEm), 407.11, criadoEm)
})

test('adesão: só o contrato assinado na versão 2 cobra, no valor da taxa da ficha', () => {
  assert.equal(adesaoACobrar({ versaoAssinada: 2, taxaFicha: '399.00', isento: false }), 399)
  assert.equal(adesaoACobrar({ versaoAssinada: 1, taxaFicha: '399.00', isento: false }), null)
  assert.equal(adesaoACobrar({ versaoAssinada: null, taxaFicha: '399.00', isento: false }), null)
})

test('adesão: taxa zero ou vazia, ou grupo isento, não cobra', () => {
  assert.equal(adesaoACobrar({ versaoAssinada: 2, taxaFicha: '0.00', isento: false }), null)
  assert.equal(adesaoACobrar({ versaoAssinada: 2, taxaFicha: null, isento: false }), null)
  assert.equal(adesaoACobrar({ versaoAssinada: 2, taxaFicha: '399.00', isento: true }), null)
})

test('adesão em aberto bloqueia no mesmo dia, sem os 5 dias da mensalidade', () => {
  assert.equal(estaBloqueado([{ tipo: 'adesao', vencimento: '2027-04-14' }], '2027-04-14'), true)
  assert.equal(estaBloqueado([{ tipo: 'mensalidade', vencimento: '2027-04-14' }], '2027-04-14'), false)
})

test('adesão não tem multa nem juros: o total é sempre a taxa', () => {
  assert.deepEqual(valorAtualizado({ tipo: 'adesao', valor: '399.00', vencimento: '2027-04-14' }, '2027-05-14'), { acrescimo: 0, total: 399 })
})

test('regime novo só com o contrato assinado na versão 2', () => {
  assert.deepEqual([2, 1, null].map(ehRegimeNovo), [true, false, false])
})

const PRIMEIRO_ACESSO = new Date('2026-11-05T15:00:00Z')
// Pagamento da adesão às 22h de Brasília de 09/11 (já 10/11 no UTC).
const PAGO_EM = new Date('2026-11-10T01:00:00Z')

test('regime antigo: a 1ª mensalidade conta do 1º acesso', () => {
  assert.equal(basePrimeiraMensalidade({ regimeNovo: false, cobraAdesao: false, primeiroAcesso: PRIMEIRO_ACESSO, adesao: null }), PRIMEIRO_ACESSO)
})

test('regime novo com a adesão paga: conta do dia (Brasília) do pagamento, não do 1º acesso', () => {
  const base = basePrimeiraMensalidade({ regimeNovo: true, cobraAdesao: true, primeiroAcesso: PRIMEIRO_ACESSO, adesao: { status: 'paga', pagoEm: PAGO_EM } })
  assert.equal(base, PAGO_EM)
  assert.equal(vencimento(base!, 0), '2026-12-09')
  assert.equal(vencimento(base!, 1), '2027-01-09')
})

test('regime novo com a adesão aberta ou cancelada: ainda não há 1ª mensalidade', () => {
  for (const status of ['aberta', 'cancelada'] as const) {
    assert.equal(basePrimeiraMensalidade({ regimeNovo: true, cobraAdesao: true, primeiroAcesso: PRIMEIRO_ACESSO, adesao: { status, pagoEm: null } }), null, status)
  }
})

test('regime novo sem cobrança de adesão (taxa zero ou vazia): conta do 1º acesso', () => {
  assert.equal(basePrimeiraMensalidade({ regimeNovo: true, cobraAdesao: false, primeiroAcesso: PRIMEIRO_ACESSO, adesao: null }), PRIMEIRO_ACESSO)
})

test('regime novo que cobra adesão, mas ela ainda não foi criada: sem mensalidade', () => {
  assert.equal(basePrimeiraMensalidade({ regimeNovo: true, cobraAdesao: true, primeiroAcesso: PRIMEIRO_ACESSO, adesao: null }), null)
})

test('regime novo: a 1ª mensalidade vai sem a taxa; o antigo continua com ela', () => {
  assert.equal(taxaDaPrimeiraMensalidade(true, 399), 0)
  assert.equal(taxaDaPrimeiraMensalidade(false, 399), 399)
})

test('pagamento em 31/03: 1ª em 30/04, depois 28 nos meses seguintes', () => {
  const base = basePrimeiraMensalidade({ regimeNovo: true, cobraAdesao: true, primeiroAcesso: PRIMEIRO_ACESSO, adesao: { status: 'paga', pagoEm: new Date('2027-03-31T13:00:00Z') } })!
  assert.deepEqual([0, 1, 2].map(n => vencimento(base, n)), ['2027-04-30', '2027-05-28', '2027-06-28'])
})

test('adesão já gravada decide, mesmo que a taxa da ficha tenha sido zerada depois', () => {
  const comum = { regimeNovo: true, cobraAdesao: false, primeiroAcesso: PRIMEIRO_ACESSO }
  assert.equal(basePrimeiraMensalidade({ ...comum, adesao: { status: 'paga', pagoEm: PAGO_EM } }), PAGO_EM)
  assert.equal(basePrimeiraMensalidade({ ...comum, adesao: { status: 'aberta', pagoEm: null } }), null)
})

// ─── Quem cai na /mensalidade (#704): a regra única de layout, /mensalidade e acesso liberado ─────────────────────────────────────────
// Hoje é 14/12/2026: a mensalidade vencida em 08/12 bloqueia desde hoje (6º dia); a de 09/12 só amanhã (5º dia).
const HOJE = '2026-12-14'
const A = 'loja-a'
const B = 'loja-b'
const CD = 'cd'
const mensalidade = (lojaId: string, vencimento: string): AbertaDaLoja => ({ lojaId, tipo: 'mensalidade', vencimento })
const adesao = (lojaId: string): AbertaDaLoja => ({ lojaId, tipo: 'adesao', vencimento: HOJE })
const BLOQUEADA = '2026-12-08'
const NO_5O_DIA = '2026-12-09'
const cai = (u: { papel: string; lojaId: string | null }, abertas: AbertaDaLoja[], pagantes: string[]) => deveCairNaTela(u, { abertas, pagantes }, HOJE)
const SOCIO = { papel: 'admin_socio', lojaId: null }
const LOTADOS = ['aux_adm', 'vendedor', 'mecanico', 'motorista', 'cargo']

test('lojas bloqueadas: a mensalidade no 6º dia e a adesão aberta na hora, uma conta por loja', () => {
  assert.deepEqual([...lojasBloqueadas([mensalidade(A, NO_5O_DIA), mensalidade(B, BLOQUEADA)], HOJE)], [B])
  assert.deepEqual([...lojasBloqueadas([adesao(A)], HOJE)], [A])
  // A loja com uma cobrança bloqueada está bloqueada, ainda que outra dela esteja no prazo.
  assert.deepEqual([...lojasBloqueadas([mensalidade(A, NO_5O_DIA), mensalidade(A, BLOQUEADA)], HOJE)], [A])
  assert.deepEqual([...lojasBloqueadas([], HOJE)], [])
})

test('admin_geral nunca cai, nem com todas as lojas bloqueadas', () => {
  assert.equal(cai({ papel: 'admin_geral', lojaId: A }, [mensalidade(A, BLOQUEADA), adesao(B)], [A, B]), false)
})

test('sócio: cai quando há loja bloqueada e nenhuma loja que paga está em dia; com uma em dia, não cai', () => {
  assert.equal(cai(SOCIO, [], [A, B]), false, 'sem cobrança em aberto')
  assert.equal(cai(SOCIO, [], []), false, 'sem cobrança em aberto nem loja que pague')
  assert.equal(cai(SOCIO, [mensalidade(B, NO_5O_DIA)], [A, B]), false, 'B no 5º dia ainda não bloqueia')
  assert.equal(cai(SOCIO, [mensalidade(B, BLOQUEADA)], [A, B]), false, 'B bloqueada, A em dia')
  assert.equal(cai(SOCIO, [mensalidade(B, BLOQUEADA), mensalidade(A, NO_5O_DIA)], [A, B]), false, 'A atrasada, mas no 5º dia, conta como em dia')
  assert.equal(cai(SOCIO, [mensalidade(B, BLOQUEADA), mensalidade(A, BLOQUEADA)], [A, B]), true, 'as duas bloqueadas')
})

test('grupo de uma loja (guarda): o sócio cai no 6º dia e não no 5º, e a adesão aberta bloqueia na hora', () => {
  assert.equal(cai(SOCIO, [mensalidade(A, NO_5O_DIA)], [A]), false)
  assert.equal(cai(SOCIO, [mensalidade(A, BLOQUEADA)], [A]), true)
  assert.equal(cai(SOCIO, [adesao(A)], [A]), true)
})

test('sócio cai quando a única loja que paga está bloqueada, ainda que o grupo tenha outra loja sem ficha ou o CD', () => {
  // `pagantes` só traz as lojas com ficha ligada, ativas e com valor mensal: a outra loja, sem ficha, não conta como em dia.
  assert.equal(cai(SOCIO, [mensalidade(B, BLOQUEADA)], [B]), true)
})

test('loja desativada com cobrança vencida: sem outra loja que paga em dia o sócio cai; com outra em dia, não', () => {
  assert.equal(cai(SOCIO, [mensalidade(B, BLOQUEADA)], []), true)
  assert.equal(cai(SOCIO, [mensalidade(B, BLOQUEADA)], [A]), false)
})

test('adesão aberta da loja nova: o sócio segue se outra loja está em dia; com uma loja só, cai', () => {
  assert.equal(cai(SOCIO, [adesao(B)], [A, B]), false)
  assert.equal(cai(SOCIO, [adesao(B)], [B]), true)
})

test('o sócio responde pelo grupo e não pela loja que tem no cadastro, ainda que seja a bloqueada', () => {
  assert.equal(cai({ papel: 'admin_socio', lojaId: B }, [mensalidade(B, BLOQUEADA)], [A, B]), false)
  assert.equal(cai({ papel: 'admin_socio', lojaId: A }, [mensalidade(B, BLOQUEADA), mensalidade(A, BLOQUEADA)], [A, B]), true)
})

test('quem não é sócio cai quando a própria loja está bloqueada, no 6º dia e não no 5º', () => {
  for (const papel of LOTADOS) {
    assert.equal(cai({ papel, lojaId: B }, [mensalidade(B, NO_5O_DIA)], [A, B]), false, `${papel} no 5º dia`)
    assert.equal(cai({ papel, lojaId: B }, [mensalidade(B, BLOQUEADA)], [A, B]), true, `${papel} no 6º dia`)
    assert.equal(cai({ papel, lojaId: B }, [adesao(B)], [A, B]), true, `${papel} com a adesão aberta`)
  }
})

test('lotado em loja em dia, no CD ou em loja sem cobrança não cai, mesmo com a outra loja do grupo bloqueada', () => {
  const abertas = [mensalidade(B, BLOQUEADA)]
  for (const papel of LOTADOS) {
    assert.equal(cai({ papel, lojaId: A }, abertas, [A, B]), false, `${papel} na loja em dia`)
    assert.equal(cai({ papel, lojaId: CD }, abertas, [A, B]), false, `${papel} no CD`)
    assert.equal(cai({ papel, lojaId: 'loja-sem-ficha' }, abertas, [B]), false, `${papel} em loja sem cobrança`)
  }
  assert.equal(cai({ papel: 'aux_adm', lojaId: null }, abertas, [B]), false, 'sem loja no cadastro')
})

test('o papel efetivo decide: admin_rede (na própria Conta ou na persona) e cargo de base sócio caem pela regra do sócio', () => {
  const base = { lojaId: B, contaId: 'conta-a', gruposAcesso: [], gruposAprovacao: [] }
  const efetivos = {
    'admin_rede na própria Conta': usuarioDaRede({ ...base, papel: 'admin_rede' }, [], null),
    'admin_rede na persona do grupo liberado': usuarioDaRede({ ...base, papel: 'admin_rede' }, [{ grupoId: 'g-liberado', contaId: 'conta-b' }], 'g-liberado'),
    'cargo de base sócio': usuarioComCargo(usuarioDaRede({ ...base, papel: 'cargo' }, [], null), { nome: 'Gerente', papelBase: 'admin_socio' }),
  }
  for (const [quem, u] of Object.entries(efetivos)) {
    assert.equal(cai(u, [mensalidade(B, BLOQUEADA)], [A, B]), false, `${quem}: com A em dia, não cai`)
    assert.equal(cai(u, [mensalidade(B, BLOQUEADA), mensalidade(A, BLOQUEADA)], [A, B]), true, `${quem}: com as duas bloqueadas, cai`)
  }
  // O cargo de base de loja (vendedor) segue a loja dele.
  const vendedor = usuarioComCargo(usuarioDaRede({ ...base, papel: 'cargo' }, [], null), { nome: 'Vendedor sênior', papelBase: 'vendedor' })
  assert.equal(cai(vendedor, [mensalidade(B, BLOQUEADA)], [A, B]), true)
  assert.equal(cai({ ...vendedor, lojaId: A }, [mensalidade(B, BLOQUEADA)], [A, B]), false)
})

test('a faixa do topo é de quem paga e não é admin_rede, na própria Conta ou na persona', () => {
  const base = { lojaId: null, contaId: 'conta-a', gruposAcesso: [], gruposAprovacao: [] }
  assert.equal(veFaixaDaMensalidade(usuarioDaRede({ ...base, papel: 'admin_socio' }, [], null)), true)
  assert.equal(veFaixaDaMensalidade(usuarioDaRede({ ...base, papel: 'admin_rede' }, [], null)), false)
  assert.equal(veFaixaDaMensalidade(usuarioDaRede({ ...base, papel: 'admin_rede' }, [{ grupoId: 'g-liberado', contaId: 'conta-b' }], 'g-liberado')), false)
  assert.equal(veFaixaDaMensalidade(usuarioComCargo(usuarioDaRede({ ...base, papel: 'cargo' }, [], null), { nome: 'Gerente', papelBase: 'admin_socio' })), true)
  for (const papel of LOTADOS) assert.equal(veFaixaDaMensalidade(usuarioDaRede({ ...base, papel }, [], null)), false, papel)
})

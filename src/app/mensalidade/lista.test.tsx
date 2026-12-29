// Lista da /mensalidade (#773): se a leitura das mensalidades falhou, a tela diz que não deu para
// carregar, e não "Nenhuma mensalidade em aberto." (o cliente acharia que está em dia).
// Por loja (#704, variante A do protótipo): a lista vem agrupada por grupo, com uma linha por cobrança e o nome da loja; o topo e o
// aviso de quem não paga citam a loja, ou o grupo quando ele é de uma loja só (a frase de antes). Valores e datas são os do protótipo
// aprovado (hoje = 14/12/2026).
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)
const acao = mock.module('./actions', { namedExports: { linkPagamentoAction: async () => ({ ok: true, url: '' }) } })
after(() => acao.restore())

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const desmontar of montados.splice(0)) await desmontar() })

type Lista = typeof import('./lista')
type Props<K extends keyof Lista> = Parameters<Lista[K]>[0]

async function montar<K extends 'ListaMensalidades' | 'CabecalhoMensalidade'>(componente: K, props: Props<K>) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const lista = await import('./lista')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await act(async () => { root.render(createElement(lista[componente] as any, props)) })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  return container
}
const texto = async <K extends 'ListaMensalidades' | 'CabecalhoMensalidade'>(componente: K, props: Props<K>) => (await montar(componente, props)).textContent ?? ''
const textoDaLista = (props: Props<'ListaMensalidades'>) => texto('ListaMensalidades', props)

type Linha = Props<'ListaMensalidades'>['linhas'][number]
function linha(o: { grupo: string; loja: string; vencimento: string; valor: number; acrescimo?: number; tipo?: 'mensalidade' | 'adesao' }): Linha {
  const adesao = o.tipo === 'adesao'
  const acrescimo = o.acrescimo ?? 0
  return {
    m: {
      id: `${o.grupo}-${o.loja}`, grupoId: `g-${o.grupo}`, lojaId: `l-${o.loja}`, tipo: o.tipo ?? 'mensalidade', competencia: adesao ? null : o.vencimento.slice(0, 7),
      valor: o.valor.toFixed(2), taxaImplantacao: adesao ? o.valor.toFixed(2) : '0.00', acrescimo: '0.00', vencimento: o.vencimento, status: 'aberta',
      mpPreferenceId: null, mpPaymentId: null, linkPagamento: null, pagoEm: null, criadoEm: new Date('2026-11-09T15:00:00Z'), avisoVencimentoEm: null,
    },
    grupoNome: o.grupo, lojaNome: o.loja, pagantes: [], acrescimo, total: o.valor + acrescimo,
  }
}
const HOJE = '2026-12-14'
const CENTRO_9_DIAS = linha({ grupo: 'Grupo Norte', loja: 'Loja Centro', vencimento: '2026-12-05', valor: 399, acrescimo: 9.18 })
const BAIRRO_6_DIAS = linha({ grupo: 'Grupo Norte', loja: 'Loja Bairro', vencimento: '2026-12-08', valor: 399, acrescimo: 8.78 })
const BAIRRO_3_DIAS = linha({ grupo: 'Grupo Norte', loja: 'Loja Bairro', vencimento: '2026-12-11', valor: 399, acrescimo: 8.38 })
const UNICA_A_VENCER = linha({ grupo: 'Grupo Sul', loja: 'Loja Única', vencimento: '2026-12-20', valor: 399 })
const ADESAO_BAIRRO = linha({ grupo: 'Grupo Norte', loja: 'Loja Bairro', vencimento: '2026-12-14', valor: 1500, tipo: 'adesao' })

const PAGA = { paga: true, hoje: HOJE, leituraFalhou: false, unico: false }
const NAO_PAGA = { paga: false, hoje: HOJE, leituraFalhou: false, unico: false }
const botoesPagar = async (props: Props<'ListaMensalidades'>) =>
  [...(await montar('ListaMensalidades', props)).querySelectorAll('button')].filter(b => b.textContent === 'Pagar').length

test('leitura que falhou mostra o aviso de erro, não "Nenhuma mensalidade em aberto."', async () => {
  const t = await textoDaLista({ ...PAGA, linhas: [], leituraFalhou: true })
  assert.ok(t.includes('Não deu para carregar as mensalidades agora.'), `texto da lista: ${t}`)
  assert.ok(!t.includes('Nenhuma mensalidade em aberto.'))
})

test('leitura que deu certo e sem mensalidade em aberto continua dizendo que não há nenhuma', async () => {
  assert.equal(await textoDaLista({ ...PAGA, linhas: [] }), 'Nenhuma mensalidade em aberto.')
})

test('sócio vê a linha da adesão com a loja, o valor e o Pagar, sem competência, multa nem "taxa de implantação"', async () => {
  const adesaoVencida = linha({ grupo: 'Grupo Norte', loja: 'Loja Bairro', vencimento: '2026-11-09', valor: 399, tipo: 'adesao' })
  const t = await textoDaLista({ ...PAGA, linhas: [adesaoVencida], hoje: '2026-11-19' })
  for (const esperado of ['Loja Bairro', 'Adesão', 'Venceu em 09/11/2026', 'Em aberto', 'R$ 399,00', 'Pagar']) {
    assert.ok(t.includes(esperado), `faltou "${esperado}" em: ${t}`)
  }
  for (const proibido of ['Competência', 'multa', 'Bloqueada', 'implantação']) assert.ok(!t.includes(proibido), `sobrou "${proibido}" em: ${t}`)
})

test('lista da variante A: um bloco por grupo, com a quantidade e a soma, e uma linha por cobrança com o nome da loja; nada de loja em dia', async () => {
  const container = await montar('ListaMensalidades', { ...PAGA, linhas: [BAIRRO_3_DIAS, UNICA_A_VENCER] })
  assert.deepEqual([...container.querySelectorAll('section')].map(s => s.textContent), [
    'Grupo Norte1 cobrança em aberto · R$ 407,38Loja BairroCompetência 12/2026Venceu em 11/12/2026VencidaR$ 407,38inclui R$ 8,38 de multa e jurosPagar',
    'Grupo Sul1 cobrança em aberto · R$ 399,00Loja ÚnicaCompetência 12/2026Vence em 20/12/2026Pague até 21/12/2026 sem multaEm abertoR$ 399,00Pagar',
  ])
  assert.ok(!(container.textContent ?? '').includes('Em dia'))
})

test('duas cobranças no mesmo grupo: o resumo soma e conta no plural, e cada linha tem o seu Pagar', async () => {
  const props = { ...PAGA, linhas: [CENTRO_9_DIAS, BAIRRO_6_DIAS] }
  const t = await textoDaLista(props)
  assert.ok(t.includes('Grupo Norte2 cobranças em aberto · R$ 815,96'), t)
  assert.equal(await botoesPagar(props), 2)
})

test('o selo é da cobrança: Bloqueada no 6º dia, Vencida antes disso e Em aberto a vencer, e a adesão nunca é Bloqueada', async () => {
  const selo = async (l: Linha) => {
    const t = await textoDaLista({ ...PAGA, linhas: [l] })
    return ['Bloqueada', 'Vencida', 'Em aberto'].filter(s => t.includes(s))
  }
  assert.deepEqual(await selo(BAIRRO_6_DIAS), ['Bloqueada'])
  assert.deepEqual(await selo(BAIRRO_3_DIAS), ['Vencida'])
  assert.deepEqual(await selo(UNICA_A_VENCER), ['Em aberto'])
  assert.deepEqual(await selo(ADESAO_BAIRRO), ['Em aberto'])
})

// 25/12/2026 é feriado numa sexta: dá para pagar sem multa até a segunda, 28/12.
const NO_FERIADO = { grupo: 'Grupo Norte', loja: 'Loja Bairro', vencimento: '2026-12-25', valor: 399 }

test('vencimento em dia não útil: até o prazo sem multa o selo é Em aberto e a linha diz até quando pagar; depois, Vencida e sem a linha', async () => {
  const em = (hoje: string) => textoDaLista({ ...PAGA, hoje, linhas: [linha(NO_FERIADO)] })
  const atePrazo = 'Pague até 28/12/2026 sem multaEm aberto'
  // Antes do vencimento e no próprio dia a linha já aparece.
  for (const hoje of ['2026-12-20', '2026-12-25']) {
    const t = await em(hoje)
    assert.ok(t.includes(`Vence em 25/12/2026${atePrazo}`), `${hoje}: ${t}`)
  }
  for (const hoje of ['2026-12-26', '2026-12-28']) {
    const t = await em(hoje)
    assert.ok(t.includes(`Venceu em 25/12/2026${atePrazo}`), `${hoje}: ${t}`)
  }
  const depois = await em('2026-12-29')
  assert.ok(depois.includes('Venceu em 25/12/2026Vencida'), depois)
  assert.ok(!depois.includes('Pague até'), depois)
})

test('vencimento em dia útil não ganha a linha do prazo e vira Vencida no dia seguinte', async () => {
  const em = (hoje: string) => textoDaLista({ ...PAGA, hoje, linhas: [BAIRRO_3_DIAS] }) // 11/12/2026, sexta
  assert.ok((await em('2026-12-11')).includes('Vence em 11/12/2026Em aberto'))
  assert.ok((await em('2026-12-12')).includes('Venceu em 11/12/2026Vencida'))
})

test('adesão com vencimento em feriado não tem a linha do prazo: não há multa', async () => {
  const adesao = linha({ ...NO_FERIADO, tipo: 'adesao' })
  for (const hoje of ['2026-12-20', '2026-12-26']) {
    const t = await textoDaLista({ ...PAGA, hoje, linhas: [adesao] })
    assert.ok(t.includes('Em aberto') && !t.includes('Pague até'), `${hoje}: ${t}`)
  }
})

test('quem não paga, com a adesão da loja dele em aberto, vê só que o acesso da loja é liberado depois que o responsável pagar, sem valor', async () => {
  assert.equal(await textoDaLista({ ...NAO_PAGA, linhas: [ADESAO_BAIRRO] }), 'O acesso ao MOVA da loja Loja Bairro é liberado depois que o responsável pagar a adesão.')
})

test('quem não paga, num grupo de uma loja só, vê a frase de antes, com o grupo', async () => {
  const unica = linha({ grupo: 'Grupo Sul', loja: 'Loja Única', vencimento: '2026-12-14', valor: 1500, tipo: 'adesao' })
  assert.equal(await textoDaLista({ ...NAO_PAGA, unico: true, linhas: [unica] }), 'O acesso ao MOVA de Grupo Sul é liberado depois que o responsável pagar a adesão.')
})

test('quem não paga, sem adesão em aberto, continua com o aviso de hoje, bloqueado ou não', async () => {
  assert.equal(await textoDaLista({ ...NAO_PAGA, linhas: [] }), 'Fale com o responsável da sua empresa para regularizar.')
  assert.equal(await textoDaLista({ ...NAO_PAGA, linhas: [BAIRRO_6_DIAS] }), 'Fale com o responsável da sua empresa para regularizar.')
})

const cabecalho = (o: Partial<Props<'CabecalhoMensalidade'>>) =>
  texto('CabecalhoMensalidade', { grupo: 'Grupo Norte', unico: false, adesoes: [], loja: null, bloqueado: false, totalAberto: 0, paga: true, ...o })

test('(a) lotado na loja bloqueada: "Acesso suspenso" com a loja, sem valor', async () => {
  assert.equal(await cabecalho({ paga: false, bloqueado: true, loja: 'Loja Bairro' }),
    'Acesso suspensoA mensalidade da loja Loja Bairro está vencida há mais de 5 dias. Os dados estão guardados e o acesso volta sozinho assim que o pagamento for confirmado.')
})

test('lotado bloqueado sem o nome da loja em mãos: o topo cita o grupo, e nunca "null"', async () => {
  assert.equal(await cabecalho({ paga: false, bloqueado: true, loja: null }),
    'Acesso suspensoA mensalidade de Grupo Norte está vencida há mais de 5 dias. Os dados estão guardados e o acesso volta sozinho assim que o pagamento for confirmado.')
})

test('(b) sócio com todas as lojas bloqueadas: texto no plural, que explica o que acontece ao pagar uma loja só, com o total', async () => {
  assert.equal(await cabecalho({ bloqueado: true, totalAberto: 815.96 }),
    'Acesso suspensoAs mensalidades das lojas de Grupo Norte estão vencidas há mais de 5 dias. Os dados estão guardados. Assim que o pagamento de uma das lojas for confirmado, o seu acesso volta; a loja que seguir em atraso continua bloqueada para quem trabalha nela.Total em abertoR$ 815,96')
})

test('(c) sócio que veio da faixa: o topo comum da lista, com o total', async () => {
  assert.equal(await cabecalho({ totalAberto: 806.38 }), 'Mensalidade do MOVAMensalidades em aberto dos grupos da sua empresa.Total em abertoR$ 806,38')
})

test('(d) adesão aberta da loja nova, vista pelo sócio: "Adesão ao MOVA" com a loja, sem "Acesso suspenso"', async () => {
  const t = await cabecalho({ adesoes: ['Loja Bairro'], totalAberto: 1500 })
  assert.equal(t, 'Adesão ao MOVAO acesso da loja Loja Bairro é liberado assim que o pagamento da adesão for confirmado.Total em abertoR$ 1.500,00')
})

test('(d2) a mesma adesão vista por quem trabalha na loja nova: o mesmo topo, sem valor', async () => {
  assert.equal(await cabecalho({ adesoes: ['Loja Bairro'], paga: false, bloqueado: true, loja: 'Loja Bairro' }),
    'Adesão ao MOVAO acesso da loja Loja Bairro é liberado assim que o pagamento da adesão for confirmado.')
})

test('adesão aberta em mais de uma loja: o topo lista todas', async () => {
  assert.equal(await cabecalho({ adesoes: ['Loja Bairro', 'Loja Centro'] }),
    'Adesão ao MOVAO acesso das lojas Loja Bairro e Loja Centro é liberado assim que o pagamento da adesão for confirmado.')
})

test('(e) grupo de uma loja só bloqueado: a frase de hoje, com o grupo, para quem paga e para quem não paga', async () => {
  const frase = 'Acesso suspensoA mensalidade de Grupo Sul está vencida há mais de 5 dias. Os dados estão guardados e o acesso volta sozinho assim que o pagamento for confirmado.'
  assert.equal(await cabecalho({ grupo: 'Grupo Sul', unico: true, bloqueado: true, totalAberto: 407.78 }), `${frase}Total em abertoR$ 407,78`)
  assert.equal(await cabecalho({ grupo: 'Grupo Sul', unico: true, bloqueado: true, paga: false, loja: 'Loja Única' }), frase)
})

test('grupo de uma loja só, com a adesão em aberto: a frase de hoje, com o grupo', async () => {
  assert.equal(await cabecalho({ grupo: 'Grupo Sul', unico: true, adesoes: ['Loja Única'], bloqueado: true, paga: false }),
    'Adesão ao MOVAO acesso de Grupo Sul é liberado assim que o pagamento da adesão for confirmado.')
})

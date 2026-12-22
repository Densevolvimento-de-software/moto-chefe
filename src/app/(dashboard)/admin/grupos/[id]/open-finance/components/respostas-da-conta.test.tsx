// Perguntas por conta na lista do Open Finance do grupo (#634, PR 3b-2): Sim/Não de Despesas e do PIX, "Desde quando", "Custo do PIX" e o
// Salvar de cada linha, na tabela (desktop) e no cartão (celular). A Server Action e o roteador são a fronteira de fora; a regra de cada linha
// (`resumoDaLista`) e o componente rodam de verdade. As duas versões ficam no DOM ao mesmo tempo (o CSS esconde uma) e dividem o mesmo estado por linha.
import type { ComponentProps, ComponentType } from 'react'
import { test, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar } from '@/test/eventos-dom'
import { esperar, montarDialogo } from '@/test/dialogo-em-tela'
import { refreshQueDemora } from '@/test/refresh-que-demora'
import type { ContaGuardada, TitularConhecido } from '@/lib/open-finance-contas'
import { FRASE_NAO_CONVERTIDO, type TravasDaConta } from '@/lib/open-finance-por-conta'
import { resumoDaLista } from '../linhas-da-lista'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const roteador = { refresh: mock.fn(), replace: mock.fn(), push: mock.fn() }
const salvar = mock.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ok: true, dados: undefined }))
const mocks = [
  mock.module('next/navigation', { namedExports: { useRouter: () => roteador, usePathname: () => '/admin/grupos', useSearchParams: () => new URLSearchParams() } }),
  mock.module('../actions', { namedExports: { salvarRespostaAction: salvar } }),
]
after(() => { for (const m of mocks) m.restore() })

const fetchOriginal = globalThis.fetch
const montados: (() => Promise<void>)[] = []
const zerarFronteiras = () => {
  roteador.refresh.mock.resetCalls()
  salvar.mock.resetCalls()
  salvar.mock.mockImplementation(async () => ({ ok: true, dados: undefined }))
}
afterEach(async () => {
  globalThis.fetch = fetchOriginal
  roteador.refresh.mock.mockImplementation(() => {})
  zerarFronteiras()
  for (const d of montados.splice(0)) await d()
})

const VISTA = new Date('2026-12-16T20:19:00Z')
// Cada conta nasce com um id próprio (quem precisa de um id certo passa `id`).
let proximoId = 0
const conta = (o: Partial<ContaGuardada> = {}): ContaGuardada =>
  ({ id: `conta-${++proximoId}`, banco: 'Banco Ficticio', tipo: 'corrente', final: '2468', titularDocumento: null, vistaEm: VISTA, ausenteDesde: null,
    pix: false, despesa: false, despesaDesde: null, pixCustoTaxa: '0.000000', respondidoEm: null, ...o })
const respondida = (o: Partial<ContaGuardada> = {}) => conta({ respondidoEm: VISTA, ...o })

type Lista = ComponentType<ComponentProps<typeof import('./contas-do-grupo').ContasDoGrupo>>
type Opcoes = { convertido?: boolean; conhecidos?: ReadonlyMap<string, TitularConhecido>; travas?: ReadonlyMap<string, TravasDaConta>; envolver?: (lista: Lista) => Promise<Lista> }

// Monta a lista; `redesenhar` entrega as contas como a página nova as traria depois de um `router.refresh()`.
async function montarLista(contas: ContaGuardada[], { convertido = true, conhecidos = new Map(), travas = new Map(), envolver }: Opcoes = {}) {
  globalThis.fetch = (async () => ({ json: async () => ({ ok: true, situacao: 'lida' }) })) as unknown as typeof fetch
  const { ContasDoGrupo } = await import('./contas-do-grupo')
  const props = (cs: ContaGuardada[]) => {
    // A lista usa o id da conta como key: duas contas do fixture com o mesmo id repetem key no React e o teste passa a depender de qual linha ele pega.
    assert.equal(new Set(cs.map(c => c.id)).size, cs.length, 'fixture com id de conta repetido')
    return { grupoId: 'g1', temUrl: true, temIdsPix: false, convertido, marcaDaConversao: null, linhas: resumoDaLista(cs, conhecidos, travas).linhas, presentes: cs.length, ultimaLeitura: null }
  }
  const t = await montarDialogo(envolver ? await envolver(ContasDoGrupo) : ContasDoGrupo, props(contas))
  await t.act(async () => { await esperar(20) })
  zerarFronteiras()
  return { desmontar: t.desmontar, redesenhar: (cs: ContaGuardada[]) => t.redesenhar(props(cs)) }
}

// Monta a lista e roda `corpo` uma vez com a tabela e outra com os cartões, cada uma com uma montagem nova. `envolver` põe a lista dentro de outra raiz.
async function emCadaLayout(contas: ContaGuardada[], corpo: (c: Camada) => Promise<void>, opcoes: Opcoes = {}) {
  for (const raiz of ['table', 'ul'] as const) {
    const lista = await montarLista(contas, opcoes)
    try { await corpo(camada(raiz)) } finally { await lista.desmontar() }
  }
}

function camada(tag: 'table' | 'ul') {
  const raiz = document.querySelector(tag)!
  const linha = (banco: string) => [...raiz.querySelectorAll(tag === 'table' ? 'tbody tr' : 'li')].find(l => l.textContent?.includes(banco))!
  // Na tabela o erro fica na linha seguinte; no cartão, dentro dele.
  const erro = (banco: string) => (tag === 'table' ? linha(banco).nextElementSibling : linha(banco))?.querySelector('[role="alert"]')?.textContent ?? null
  const radios = (banco: string, rotulo: string) => [...linha(banco).querySelectorAll<HTMLButtonElement>(`[role="group"][aria-label^="${rotulo} "] button`)]
  const marcado = (banco: string, rotulo: string) => radios(banco, rotulo).map(r => r.getAttribute('aria-pressed') === 'true' ? r.textContent : null).filter(Boolean)[0] ?? null
  const campo = (banco: string, rotulo: string) => [...linha(banco).querySelectorAll('label')].find(l => l.textContent?.startsWith(rotulo))?.querySelector('input') ?? null
  const botaoSalvar = (banco: string) => [...linha(banco).querySelectorAll('button')].find(b => b.textContent === 'Salvar') as HTMLButtonElement | undefined
  const escolher = (banco: string, rotulo: string, sim: boolean) => clicar(radios(banco, rotulo)[sim ? 0 : 1])
  // O pedaço da linha que guarda a pergunta: a célula da coluna (tabela) ou o bloco com o título dela (cartão).
  const pergunta = (banco: string, rotulo: string) => tag === 'table'
    ? linha(banco).children[rotulo === DESPESAS ? 2 : 3]
    : [...linha(banco).querySelectorAll('p')].find(p => p.textContent === rotulo)!.parentElement!
  return { raiz, linha, erro, radios, marcado, campo, botaoSalvar, escolher, pergunta, tag }
}
type Camada = ReturnType<typeof camada>
// ok() e não equal(): o diff de um elemento do JSDOM numa asserção que falha leva minutos para ser impresso.
const ausente = (el: Element | null | undefined, msg?: string) => assert.ok(el === null || el === undefined, msg ?? 'o elemento não devia existir')
const DESPESAS = 'Entra em Despesas?'
const PIX = 'Entra no PIX?'

test('cada pergunta se anuncia com a conta da linha (banco, tipo e final), para o leitor de tela distinguir as linhas', async () => {
  await emCadaLayout([conta({ banco: 'Banco Alfa', final: '2468' }), conta({ id: 'y', banco: 'Banco Beta', final: '1111' })], async c => {
    const rotulos = (banco: string) => [...c.linha(banco).querySelectorAll('[role="group"]')].map(g => g.getAttribute('aria-label'))
    assert.deepEqual(rotulos('Banco Alfa'), ['Entra em Despesas? Banco Alfa · Corrente · final 2468', 'Entra no PIX? Banco Alfa · Corrente · final 2468'], c.tag)
    assert.deepEqual(rotulos('Banco Beta'), ['Entra em Despesas? Banco Beta · Corrente · final 1111', 'Entra no PIX? Banco Beta · Corrente · final 1111'], c.tag)
  })
})

// Cenário 23.
test('conta nova: Despesas e PIX sem nada marcado, sem "Desde quando" nem "Custo do PIX", e o Salvar fica travado até as duas respostas', async () => {
  await emCadaLayout([conta()], async c => {
    assert.equal(c.marcado('Banco Ficticio', DESPESAS), null)
    assert.equal(c.marcado('Banco Ficticio', PIX), null)
    ausente(c.campo('Banco Ficticio', 'Desde quando'))
    ausente(c.campo('Banco Ficticio', 'Custo do PIX'))
    assert.equal(c.botaoSalvar('Banco Ficticio')?.disabled, true, c.tag)
    await c.escolher('Banco Ficticio', DESPESAS, false)
    assert.equal(c.botaoSalvar('Banco Ficticio')?.disabled, true, 'falta o PIX')
    await c.escolher('Banco Ficticio', PIX, false)
    assert.equal(c.botaoSalvar('Banco Ficticio')?.disabled, false)
  })
})

test('conta respondida: a tela começa com o que está gravado (Sim com a data e o custo, ou Não)', async () => {
  await emCadaLayout([respondida({ banco: 'Banco Sim', despesa: true, despesaDesde: '2026-01-01', pix: true, pixCustoTaxa: '0.008000' }), respondida({ banco: 'Banco Nao' })], async c => {
    assert.deepEqual([c.marcado('Banco Sim', DESPESAS), c.marcado('Banco Sim', PIX)], ['Sim', 'Sim'])
    assert.equal(c.campo('Banco Sim', 'Desde quando')?.value, '2026-01-01')
    assert.equal(c.campo('Banco Sim', 'Custo do PIX')?.value, '0,80')
    assert.deepEqual([c.marcado('Banco Nao', DESPESAS), c.marcado('Banco Nao', PIX)], ['Não', 'Não'])
    ausente(c.campo('Banco Nao', 'Desde quando'))
    ausente(c.campo('Banco Nao', 'Custo do PIX'))
  })
})

test('"Desde quando" só aparece com Despesas "Sim"; ao responder "Não" a data se apaga, e "Sim" de novo pede a data vazia', async () => {
  await emCadaLayout([conta()], async c => {
    await c.escolher('Banco Ficticio', DESPESAS, true)
    const desde = c.campo('Banco Ficticio', 'Desde quando')!
    assert.equal(desde.type, 'date')
    await digitar(desde, '2026-03-05')
    assert.equal(c.campo('Banco Ficticio', 'Desde quando')?.value, '2026-03-05')
    await c.escolher('Banco Ficticio', DESPESAS, false)
    ausente(c.campo('Banco Ficticio', 'Desde quando'))
    await c.escolher('Banco Ficticio', DESPESAS, true)
    assert.equal(c.campo('Banco Ficticio', 'Desde quando')?.value, '')
  })
})

test('"Custo do PIX" só aparece com PIX "Sim"; ao responder "Não" o custo digitado fica guardado na tela, e "Sim" de novo o devolve', async () => {
  await emCadaLayout([respondida({ pix: true, pixCustoTaxa: '0.008000' })], async c => {
    await digitar(c.campo('Banco Ficticio', 'Custo do PIX')!, '0,50')
    await c.escolher('Banco Ficticio', PIX, false)
    ausente(c.campo('Banco Ficticio', 'Custo do PIX'))
    await c.escolher('Banco Ficticio', PIX, true)
    assert.equal(c.campo('Banco Ficticio', 'Custo do PIX')?.value, '0,50')
  })
})

test('Salvar manda o grupo, a linha e só as respostas que aparecem: com a data e o custo no "Sim", sem eles no "Não"', async () => {
  await emCadaLayout([conta({ id: 'linha-1' })], async c => {
    await c.escolher('Banco Ficticio', DESPESAS, true)
    await digitar(c.campo('Banco Ficticio', 'Desde quando')!, '2026-03-05')
    await c.escolher('Banco Ficticio', PIX, true)
    await digitar(c.campo('Banco Ficticio', 'Custo do PIX')!, '0,80')
    await clicar(c.botaoSalvar('Banco Ficticio'))
    assert.deepEqual(salvar.mock.calls.map(x => x.arguments), [['g1', 'linha-1', { despesa: true, despesaDesde: '2026-03-05', pix: true, custo: '0,80' }]])

    salvar.mock.resetCalls()
    await c.escolher('Banco Ficticio', DESPESAS, false)
    await c.escolher('Banco Ficticio', PIX, false)
    await clicar(c.botaoSalvar('Banco Ficticio'))
    assert.deepEqual(salvar.mock.calls.map(x => x.arguments), [['g1', 'linha-1', { despesa: false, despesaDesde: null, pix: false }]])
  })
})

test('salvou: atualiza a página uma vez e não mostra erro', async () => {
  await emCadaLayout([respondida()], async c => {
    await clicar(c.botaoSalvar('Banco Ficticio'))
    assert.equal(roteador.refresh.mock.callCount(), 1)
    assert.equal(c.erro('Banco Ficticio'), null)
  })
})

test('recusa do servidor: a frase aparece só na linha salva, a outra linha segue como estava, e o próximo Salvar certo a apaga', async () => {
  await emCadaLayout([respondida({ id: 'a', banco: 'Banco Alfa' }), respondida({ id: 'b', banco: 'Banco Beta', final: '1111' })], async c => {
    salvar.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'O custo do PIX vai de 0% a 10%.' }))
    await c.escolher('Banco Beta', PIX, true)
    await digitar(c.campo('Banco Beta', 'Custo do PIX')!, '20')
    await clicar(c.botaoSalvar('Banco Alfa'))
    assert.equal(c.erro('Banco Alfa'), 'O custo do PIX vai de 0% a 10%.')
    assert.equal(c.erro('Banco Beta'), null)
    assert.equal(c.campo('Banco Beta', 'Custo do PIX')?.value, '20', 'a linha que ninguém salvou segue com o que foi digitado')
    assert.equal(roteador.refresh.mock.callCount(), 0)
    assert.equal(c.botaoSalvar('Banco Alfa')?.disabled, false)

    await clicar(c.botaoSalvar('Banco Alfa'))
    assert.equal(c.erro('Banco Alfa'), null)
    assert.deepEqual(salvar.mock.calls.map(x => x.arguments[1]), ['a', 'a'])
  })
})

// O JSDOM não carrega o CSS: o teste prova a classe de cada célula; que a tabela cabe na página é medido no navegador (Etapa 6, `scrollWidth` do contêiner).
test('na tabela, conta, titular e a frase de erro quebram linha; as células das respostas e do Salvar seguem sem quebrar', async () => {
  const lista = await montarLista([respondida({ banco: 'Banco Alfa', titularDocumento: '11222333000181' })], { conhecidos: new Map<string, TitularConhecido>([['11222333000181', { tipo: 'rede', razaoSocial: 'Razao Social Muito Comprida do Titular Ltda' }]]) })
  try {
    const c = camada('table')
    const celulas = (tr: Element | null | undefined) => [...(tr?.children ?? [])].map(td => td.classList.contains('whitespace-normal'))
    assert.deepEqual(celulas(c.linha('Banco Alfa')), [true, true, false, false, false])
    salvar.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'O custo do PIX vai de 0% a 10%.' }))
    await clicar(c.botaoSalvar('Banco Alfa'))
    assert.deepEqual(celulas(c.linha('Banco Alfa').nextElementSibling), [true])
  } finally { await lista.desmontar() }
})

test('falha inesperada da action: frase de "tente de novo" na linha, e o botão volta', async () => {
  await emCadaLayout([respondida()], async c => {
    salvar.mock.mockImplementationOnce(async () => { throw new Error('queda') })
    await clicar(c.botaoSalvar('Banco Ficticio'))
    assert.equal(c.erro('Banco Ficticio'), 'Não deu para salvar agora. Tente de novo.')
    assert.equal(c.botaoSalvar('Banco Ficticio')?.disabled, false)
  })
})

// Os dois layouts da mesma conta ficam montados juntos (o CSS esconde um), então o aparelho que gira a tela ou a janela que muda de largura troca de
// um para o outro sem desmontar nada: o que um mostra tem de ser o que o outro mostra e envia.
const BANCO = 'Banco Ficticio'
async function nosDoisLayouts(contas: ContaGuardada[], corpo: (tabela: Camada, cartao: Camada, redesenhar: (cs: ContaGuardada[]) => Promise<void>) => Promise<void>) {
  const lista = await montarLista(contas)
  try { await corpo(camada('table'), camada('ul'), lista.redesenhar) } finally { await lista.desmontar() }
}

test('o que foi marcado ou digitado e ainda não foi salvo aparece igual na tabela e no cartão, nos dois sentidos', async () => {
  await nosDoisLayouts([conta()], async (tabela, cartao) => {
    await tabela.escolher(BANCO, DESPESAS, true)
    await digitar(tabela.campo(BANCO, 'Desde quando')!, '2026-03-05')
    await tabela.escolher(BANCO, PIX, true)
    await digitar(tabela.campo(BANCO, 'Custo do PIX')!, '0,80')
    assert.deepEqual([cartao.marcado(BANCO, DESPESAS), cartao.campo(BANCO, 'Desde quando')?.value, cartao.marcado(BANCO, PIX), cartao.campo(BANCO, 'Custo do PIX')?.value], ['Sim', '2026-03-05', 'Sim', '0,80'])

    await cartao.escolher(BANCO, DESPESAS, false)
    await digitar(cartao.campo(BANCO, 'Custo do PIX')!, '0,50')
    assert.equal(tabela.marcado(BANCO, DESPESAS), 'Não')
    ausente(tabela.campo(BANCO, 'Desde quando'))
    assert.equal(tabela.campo(BANCO, 'Custo do PIX')?.value, '0,50')
  })
})

test('salvou num layout e a página atualizou: o outro layout mostra o que ficou gravado e o próximo Salvar dele manda esse valor, sem desfazer a resposta', async () => {
  await nosDoisLayouts([respondida({ id: 'linha-1' })], async (tabela, cartao, redesenhar) => {
    await tabela.escolher(BANCO, DESPESAS, true)
    await digitar(tabela.campo(BANCO, 'Desde quando')!, '2026-03-05')
    await clicar(tabela.botaoSalvar(BANCO))
    assert.equal(salvar.mock.callCount(), 1)
    // A página que o `router.refresh()` traz: a conta já com a resposta gravada.
    await redesenhar([respondida({ id: 'linha-1', despesa: true, despesaDesde: '2026-03-05' })])
    assert.deepEqual([cartao.marcado(BANCO, DESPESAS), cartao.campo(BANCO, 'Desde quando')?.value], ['Sim', '2026-03-05'])

    salvar.mock.resetCalls()
    await cartao.escolher(BANCO, PIX, true)
    await digitar(cartao.campo(BANCO, 'Custo do PIX')!, '0,80')
    await clicar(cartao.botaoSalvar(BANCO))
    assert.deepEqual(salvar.mock.calls.map(x => x.arguments), [['g1', 'linha-1', { despesa: true, despesaDesde: '2026-03-05', pix: true, custo: '0,80' }]])
  })
})

test('enquanto um layout envia, o outro da mesma linha também fica travado: o Salvar dele não grava de novo', async () => {
  await nosDoisLayouts([respondida()], async (tabela, cartao) => {
    let terminar: (r: unknown) => void = () => {}
    salvar.mock.mockImplementationOnce(() => new Promise(ok => { terminar = ok }))
    await clicar(tabela.botaoSalvar(BANCO))
    assert.equal(cartao.botaoSalvar(BANCO)?.disabled, true)
    assert.ok(cartao.radios(BANCO, PIX).every(r => r.disabled), 'as perguntas do outro layout não mudam no meio do envio')
    await clicar(cartao.botaoSalvar(BANCO))
    assert.equal(salvar.mock.callCount(), 1)
    const { act } = await import('react')
    await act(async () => { terminar({ ok: true, dados: undefined }); await esperar(5) })
    assert.equal(cartao.botaoSalvar(BANCO)?.disabled, false)
  })
})

// Cenário 25.
test('clique duplo no Salvar: o botão e as perguntas ficam travados enquanto envia e a action roda uma vez', async () => {
  await emCadaLayout([respondida()], async c => {
    let terminar: (r: unknown) => void = () => {}
    salvar.mock.mockImplementationOnce(() => new Promise(ok => { terminar = ok }))
    const botao = c.botaoSalvar('Banco Ficticio')!
    await clicar(botao)
    await clicar(botao)
    assert.equal(salvar.mock.callCount(), 1)
    assert.equal(botao.disabled, true)
    assert.ok(c.radios('Banco Ficticio', PIX).every(r => r.disabled), 'as perguntas não mudam no meio do envio')
    const { act } = await import('react')
    await act(async () => { terminar({ ok: true, dados: undefined }); await esperar(5) })
    assert.equal(botao.disabled, false)
    assert.equal(roteador.refresh.mock.callCount(), 1)
  })
})

test('depois de salvar, o Salvar e as perguntas só voltam quando a página termina de atualizar: um segundo clique nessa janela não grava de novo', async () => {
  const demora = refreshQueDemora(roteador.refresh)
  await emCadaLayout([respondida()], async c => {
    const { act } = await import('react')
    demora.ligar()
    const botao = c.botaoSalvar('Banco Ficticio')!
    await clicar(botao)
    assert.equal(salvar.mock.callCount(), 1)
    assert.equal(roteador.refresh.mock.callCount(), 1)
    assert.equal(botao.disabled, true, 'a action já terminou, mas a página ainda não atualizou')
    assert.ok(c.radios('Banco Ficticio', PIX).every(r => r.disabled), 'as perguntas seguem travadas')
    await clicar(botao)
    assert.equal(salvar.mock.callCount(), 1, 'o segundo clique não grava de novo')

    await act(async () => { demora.terminar(); await esperar(5) })
    assert.equal(c.botaoSalvar('Banco Ficticio')?.disabled, false)
    assert.ok(c.radios('Banco Ficticio', PIX).every(r => !r.disabled))
  }, { envolver: demora.envolver })
})

test('grupo não convertido: mostra as perguntas travadas, sem Salvar, e a mesma frase que o servidor devolve ao pedido de resposta', async () => {
  await emCadaLayout([respondida()], async c => {
    ausente(c.botaoSalvar('Banco Ficticio'))
    assert.ok(c.radios('Banco Ficticio', DESPESAS).every(r => r.disabled))
    assert.ok(document.body.textContent?.includes(FRASE_NAO_CONVERTIDO))
  }, { convertido: false })
  await emCadaLayout([respondida()], async c => {
    assert.ok(c.botaoSalvar('Banco Ficticio'))
    assert.equal(document.body.textContent?.includes(FRASE_NAO_CONVERTIDO), false)
  })
})

// Cenário 24.
test('poupança, cartão, conta que sumiu sem "Sim" e titular de outra Rede: texto no lugar das perguntas, sem Sim/Não e sem Salvar', async () => {
  const contas = [
    conta({ id: '1', banco: 'Banco Poup', tipo: 'poupanca' }),
    conta({ id: '2', banco: 'Banco Cart', tipo: 'cartao' }),
    respondida({ id: '3', banco: 'Banco Sumido', ausenteDesde: VISTA }),
    respondida({ id: '4', banco: 'Banco Alheio', titularDocumento: '45997418000153' }),
  ]
  const conhecidos = new Map<string, TitularConhecido>([['45997418000153', { tipo: 'outra_rede', rede: 'Rede Outra' }]])
  await emCadaLayout(contas, async c => {
    const textoDe = (banco: string) => c.linha(banco).textContent ?? ''
    assert.ok(textoDe('Banco Poup').includes('poupança fica fora'))
    assert.ok(textoDe('Banco Cart').includes('aparece em Cartões'))
    assert.equal(textoDe('Banco Sumido').split('Não entra').length - 1, 2, 'sumida sem "Sim" guardado: "Não entra" nas duas (B2)')
    assert.equal(textoDe('Banco Alheio').split('Não entra').length - 1, 2)
    for (const banco of ['Banco Poup', 'Banco Cart', 'Banco Sumido', 'Banco Alheio']) {
      ausente(c.linha(banco).querySelector('[role="group"], button, input'), `${banco}: sem controles (${c.tag})`)
    }
  }, { conhecidos })
})

// L2 (6b), B1: a conta que não veio e ainda tem "Sim" guardado só aceita "Não".
const SO_NAO = 'Esta conta não veio na última leitura. Por enquanto, só dá para responder Não.'
const sumidaComSim = (o: Partial<ContaGuardada> = {}) =>
  respondida({ id: 'sumida', banco: 'Banco Sumido', ausenteDesde: VISTA, despesa: true, despesaDesde: '2026-10-01', pix: true, pixCustoTaxa: '0.008000', ...o })

test('B1: a conta que não veio e tem "Sim" nas duas: a frase do porquê, "Sim" desabilitado e marcado, a nota do guardado e o Salvar travado', async () => {
  await emCadaLayout([sumidaComSim()], async c => {
    assert.ok(c.linha('Banco Sumido').textContent?.includes(SO_NAO), c.tag)
    for (const rotulo of [DESPESAS, PIX]) {
      const [sim, nao] = c.radios('Banco Sumido', rotulo)
      assert.deepEqual([sim.disabled, nao.disabled, sim.getAttribute('aria-pressed')], [true, false, 'true'], rotulo)
    }
    assert.ok(c.pergunta('Banco Sumido', DESPESAS).textContent?.includes('Guardado: desde 01/10/2026'))
    assert.ok(c.pergunta('Banco Sumido', PIX).textContent?.includes('Guardado: custo 0,80%'))
    ausente(c.campo('Banco Sumido', 'Desde quando'))
    ausente(c.campo('Banco Sumido', 'Custo do PIX'))
    assert.equal(c.botaoSalvar('Banco Sumido')?.disabled, true, 'enquanto alguma pergunta segue em "Sim"')
  })
})

test('B1: clicar em "Sim" desabilitado não muda nada; "Não" nas duas apaga as notas e acende o Salvar, que manda só "Não"', async () => {
  await emCadaLayout([sumidaComSim()], async c => {
    await c.escolher('Banco Sumido', DESPESAS, true)
    assert.equal(c.marcado('Banco Sumido', DESPESAS), 'Sim')
    await c.escolher('Banco Sumido', DESPESAS, false)
    assert.equal(c.botaoSalvar('Banco Sumido')?.disabled, true, 'falta o PIX')
    assert.equal(c.pergunta('Banco Sumido', DESPESAS).textContent?.includes('Guardado'), false, 'a nota some com o "Não"')
    await c.escolher('Banco Sumido', PIX, false)
    assert.equal(c.botaoSalvar('Banco Sumido')?.disabled, false)
    await clicar(c.botaoSalvar('Banco Sumido'))
    assert.deepEqual(salvar.mock.calls.map(x => x.arguments), [['g1', 'sumida', { despesa: false, despesaDesde: null, pix: false }]])
    salvar.mock.resetCalls()
  })
})

test('B1: "Sim" só em Despesas: o PIX já "Não" mostra "Não entra", e basta o "Não" em Despesas para salvar', async () => {
  await emCadaLayout([sumidaComSim({ pix: false })], async c => {
    assert.equal(c.radios('Banco Sumido', PIX).length, 0)
    assert.ok(c.pergunta('Banco Sumido', PIX).textContent?.includes('Não entra'))
    assert.equal(c.botaoSalvar('Banco Sumido')?.disabled, true)
    await c.escolher('Banco Sumido', DESPESAS, false)
    assert.equal(c.botaoSalvar('Banco Sumido')?.disabled, false)
    await clicar(c.botaoSalvar('Banco Sumido'))
    assert.deepEqual(salvar.mock.calls.map(x => x.arguments), [['g1', 'sumida', { despesa: false, despesaDesde: null, pix: false }]])
    salvar.mock.resetCalls()
  })
})

// C3: a conta que não veio e nunca foi respondida também só aceita "Não": as duas perguntas abertas, "Sim" desabilitado e nenhuma marcada, sem nota nem "Não entra"; o Salvar espera o "Não" nas duas.
test('B1: a conta que não veio e nunca foi respondida tem as duas perguntas só para "Não", com a frase, e o Salvar manda "Não" nas duas', async () => {
  await emCadaLayout([conta({ id: 'sumida', banco: 'Banco Sumido', ausenteDesde: VISTA })], async c => {
    assert.ok(c.linha('Banco Sumido').textContent?.includes(SO_NAO), c.tag)
    assert.equal((c.linha('Banco Sumido').textContent ?? '').includes('Não entra'), false)
    for (const rotulo of [DESPESAS, PIX]) {
      const [sim, nao] = c.radios('Banco Sumido', rotulo)
      assert.deepEqual([sim.disabled, nao.disabled, sim.getAttribute('aria-pressed'), nao.getAttribute('aria-pressed')], [true, false, 'false', 'false'], rotulo)
      assert.equal(c.pergunta('Banco Sumido', rotulo).textContent?.includes('Guardado'), false, rotulo)
    }
    assert.equal(c.botaoSalvar('Banco Sumido')?.disabled, true, 'nenhuma pergunta respondida')
    await c.escolher('Banco Sumido', DESPESAS, false)
    assert.equal(c.botaoSalvar('Banco Sumido')?.disabled, true, 'falta o PIX')
    await c.escolher('Banco Sumido', PIX, false)
    assert.equal(c.botaoSalvar('Banco Sumido')?.disabled, false)
    await clicar(c.botaoSalvar('Banco Sumido'))
    assert.deepEqual(salvar.mock.calls.map(x => x.arguments), [['g1', 'sumida', { despesa: false, despesaDesde: null, pix: false }]])
    salvar.mock.resetCalls()
  })
})

test('B2: depois do "Não" a conta que não veio mostra só "Não entra" nas duas, sem Sim/Não, sem Salvar e sem a frase; B3b: a que volta e segue "Não" tem Sim/Não de novo', async () => {
  await emCadaLayout([sumidaComSim({ despesa: false, despesaDesde: null, pix: false })], async c => {
    const texto = c.linha('Banco Sumido').textContent ?? ''
    assert.equal(texto.split('Não entra').length - 1, 2, c.tag)
    assert.equal(texto.includes(SO_NAO), false)
    ausente(c.linha('Banco Sumido').querySelector('[role="group"], button, input'))
  })
  await emCadaLayout([respondida({ banco: 'Banco Voltou' })], async c => {
    assert.deepEqual([c.marcado('Banco Voltou', DESPESAS), c.marcado('Banco Voltou', PIX)], ['Não', 'Não'])
    assert.ok(c.radios('Banco Voltou', PIX).every(r => !r.disabled))
  })
})

test('o selo "nova, sem resposta" aparece só na conta corrente que ainda não foi respondida', async () => {
  await emCadaLayout([conta({ banco: 'Banco Nova' }), respondida({ banco: 'Banco Velha', final: '1111' })], async c => {
    assert.ok(c.linha('Banco Nova').textContent?.includes('nova, sem resposta'))
    assert.equal(c.linha('Banco Velha').textContent?.includes('nova, sem resposta'), false)
  })
})

// Cenário 26 (tela): a pergunta que outro grupo já tem em "Sim" vira texto, sem Sim/Não, só nela. As travas vêm no id da linha, como a página as traz.
const SUL = { grupo: 'Grupo Sul', rede: 'Exemplo' }
const NORTE = { grupo: 'Grupo Norte', rede: 'Outra' }
const travadasEm = (id: string, t: Partial<TravasDaConta>) => new Map<string, TravasDaConta>([[id, { pix: null, despesa: null, ...t }]])

test('PIX travado por outro grupo: o texto no lugar do Sim/Não do PIX, só nele; Despesas segue com Sim/Não e a linha tem Salvar', async () => {
  await emCadaLayout([conta({ id: 'a', banco: 'Banco Alfa' })], async c => {
    assert.ok(c.pergunta('Banco Alfa', PIX).textContent?.includes('No PIX de Grupo Sul (Rede Exemplo)'), c.tag)
    assert.equal(c.radios('Banco Alfa', PIX).length, 0)
    ausente(c.campo('Banco Alfa', 'Custo do PIX'))
    assert.equal(c.radios('Banco Alfa', DESPESAS).length, 2)
    assert.equal(c.pergunta('Banco Alfa', DESPESAS).textContent?.includes('Grupo Sul'), false, 'a trava do PIX não aparece em Despesas')
    assert.ok(c.botaoSalvar('Banco Alfa'))
  }, { travas: travadasEm('a', { pix: SUL }) })
})

test('Despesas travada por outro grupo: o texto no lugar do Sim/Não de Despesas, só nela; o PIX segue com Sim/Não e a linha tem Salvar', async () => {
  await emCadaLayout([conta({ id: 'a', banco: 'Banco Alfa' })], async c => {
    assert.ok(c.pergunta('Banco Alfa', DESPESAS).textContent?.includes('Em Despesas de Grupo Norte (Rede Outra)'), c.tag)
    assert.equal(c.radios('Banco Alfa', DESPESAS).length, 0)
    ausente(c.campo('Banco Alfa', 'Desde quando'))
    assert.equal(c.radios('Banco Alfa', PIX).length, 2)
    assert.equal(c.pergunta('Banco Alfa', PIX).textContent?.includes('Grupo Norte'), false, 'a trava de Despesas não aparece no PIX')
    assert.ok(c.botaoSalvar('Banco Alfa'))
  }, { travas: travadasEm('a', { despesa: NORTE }) })
})

test('as duas perguntas travadas, cada uma por um grupo: dois textos, sem Sim/Não e sem Salvar', async () => {
  await emCadaLayout([conta({ id: 'a', banco: 'Banco Alfa' })], async c => {
    assert.ok(c.pergunta('Banco Alfa', DESPESAS).textContent?.includes('Em Despesas de Grupo Norte (Rede Outra)'), c.tag)
    assert.ok(c.pergunta('Banco Alfa', PIX).textContent?.includes('No PIX de Grupo Sul (Rede Exemplo)'))
    ausente(c.linha('Banco Alfa').querySelector('[role="group"], button, input'), 'sem controles')
  }, { travas: travadasEm('a', { pix: SUL, despesa: NORTE }) })
})

test('a trava de uma linha não aparece na outra', async () => {
  await emCadaLayout([conta({ id: 'a', banco: 'Banco Alfa' }), conta({ id: 'b', banco: 'Banco Beta', final: '1111' })], async c => {
    assert.equal(c.radios('Banco Alfa', PIX).length, 0)
    assert.equal(c.radios('Banco Beta', PIX).length, 2)
    assert.equal(c.linha('Banco Beta').textContent?.includes('Grupo Sul'), false)
  }, { travas: travadasEm('a', { pix: SUL }) })
})

test('com o PIX travado o Salvar só espera Despesas e manda "Não" no PIX; com Despesas travada, só espera o PIX e manda "Não" em Despesas', async () => {
  await emCadaLayout([conta({ id: 'linha-1' })], async c => {
    assert.equal(c.botaoSalvar('Banco Ficticio')?.disabled, true, 'falta Despesas')
    await c.escolher('Banco Ficticio', DESPESAS, true)
    await digitar(c.campo('Banco Ficticio', 'Desde quando')!, '2026-03-05')
    assert.equal(c.botaoSalvar('Banco Ficticio')?.disabled, false)
    await clicar(c.botaoSalvar('Banco Ficticio'))
    assert.deepEqual(salvar.mock.calls.map(x => x.arguments), [['g1', 'linha-1', { despesa: true, despesaDesde: '2026-03-05', pix: false }]], c.tag)
  }, { travas: travadasEm('linha-1', { pix: SUL }) })

  zerarFronteiras()
  await emCadaLayout([conta({ id: 'linha-2' })], async c => {
    assert.equal(c.botaoSalvar('Banco Ficticio')?.disabled, true, 'falta o PIX')
    await c.escolher('Banco Ficticio', PIX, true)
    await digitar(c.campo('Banco Ficticio', 'Custo do PIX')!, '0,80')
    await clicar(c.botaoSalvar('Banco Ficticio'))
    assert.deepEqual(salvar.mock.calls.map(x => x.arguments), [['g1', 'linha-2', { despesa: false, despesaDesde: null, pix: true, custo: '0,80' }]], c.tag)
  }, { travas: travadasEm('linha-2', { despesa: NORTE }) })
})

test('a conta travada por outro grupo não leva o selo "nova, sem resposta"; a nova sem trava continua com ele', async () => {
  await emCadaLayout([conta({ id: 'a', banco: 'Banco Travada' }), conta({ id: 'b', banco: 'Banco Nova', final: '1111' })], async c => {
    assert.equal(c.linha('Banco Travada').textContent?.includes('nova, sem resposta'), false)
    assert.ok(c.linha('Banco Nova').textContent?.includes('nova, sem resposta'))
  }, { travas: travadasEm('a', { pix: SUL }) })
})

// O JSDOM não carrega o CSS: o teste prova a classe; que a tabela cabe na página com o texto comprido é medido no navegador (`scrollWidth` do contêiner).
test('o texto da pergunta travada quebra linha (a célula da tabela não quebra por padrão)', async () => {
  const lista = await montarLista([conta({ id: 'a', banco: 'Banco Alfa' })], { travas: travadasEm('a', { pix: { grupo: 'Grupo Com Nome Muito Comprido Mesmo', rede: 'Rede Tambem Comprida' } }) })
  try {
    for (const tag of ['table', 'ul'] as const) {
      assert.ok(camada(tag).pergunta('Banco Alfa', PIX).querySelector('p.whitespace-normal'), tag)
    }
  } finally { await lista.desmontar() }
})

test('travado e sem conversão: o texto da trava aparece, as outras perguntas ficam travadas e sem Salvar', async () => {
  await emCadaLayout([conta({ id: 'a', banco: 'Banco Alfa' })], async c => {
    assert.ok(c.pergunta('Banco Alfa', PIX).textContent?.includes('No PIX de Grupo Sul (Rede Exemplo)'), c.tag)
    assert.ok(c.radios('Banco Alfa', DESPESAS).every(r => r.disabled))
    ausente(c.botaoSalvar('Banco Alfa'))
  }, { convertido: false, travas: travadasEm('a', { pix: SUL }) })
})

// Bloco "Numeração da NF-e" do painel do CNPJ (#628, PR12): o que ele mostra da leitura da Nota Gateway, o que a gravação leva ao servidor e o que cada resposta faz na tela, e o
// "Falta: numeração" do topo. As ações do servidor e o aviso são a fronteira de fora; o painel abre pela lista, como no uso.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { DEPOIS_DA_ANIMACAO_MS, botao, clicar, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import { digitar } from '@/test/eventos-dom'
import type { GrupoDaTela, LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import type { SituacaoNaNg } from '@/lib/notagateway/situacao-na-ng'
import type { PedidoDeGravacao, ResultadoNumeracao } from '@/lib/notagateway/gravar-numeracao'
import { FRASE_NAO_CONFIRMOU, FRASE_NUMERO, FRASE_SERIE, type NumeracaoNoPainel } from '@/lib/notagateway/numeracao'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Ambiente = 'Producao' | 'Homologacao'
const situacao = mock.fn(async (_grupoId: string, _cnpjGrupoId: string): Promise<SituacaoNaNg> => lida())
const gravar = mock.fn(async (_p: PedidoDeGravacao): Promise<ResultadoNumeracao> => ({ ok: true, numeracao: { serie: '2', proximoNumero: 20 } }))
const toast = { success: mock.fn(), error: mock.fn(), warning: mock.fn() }
const mocks = [
  mock.module('../actions', {
    namedExports: {
      situacaoNaNgAction: (g: string, c: string) => situacao(g, c),
      salvarCredencialAction: async () => ({ ok: true }), salvarRegraAction: async () => ({ ok: true }),
      previaLogoDanfeAction: async () => ({ ok: false, erro: '' }), enviarLogoDanfeAction: async () => ({ ok: false, erro: '' }), enviarA1Action: async () => ({ ok: false, erro: '' }),
      gravarNumeracaoAction: (p: PedidoDeGravacao) => gravar(p),
    },
  }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [situacao, gravar, ...Object.values(toast)]) { m.mock.resetCalls(); m.mock.restore() }
  for (const d of montados.splice(0)) await d()
})

const painelDe = (n: Partial<Record<Ambiente, Partial<NumeracaoNoPainel>>> = {}): Record<Ambiente, NumeracaoNoPainel> => ({
  Producao: { atual: { serie: '1', proximoNumero: 1300 }, ultimaDoMova: 1234, ultimasDoBling: [], sugestao: null, ...n.Producao },
  Homologacao: { atual: { serie: '2', proximoNumero: 15 }, ultimaDoMova: 14, ultimasDoBling: [], sugestao: null, ...n.Homologacao },
})
function lida(numeracao: Record<Ambiente, NumeracaoNoPainel> | null = painelDe(), faltaNumeracao = false): SituacaoNaNg {
  return { ok: true, aviso: null, simples: null, faltaNumeracao, numeracao }
}

const COM_EMPRESA: LinhaCnpj = {
  cnpjGrupoId: 'cnpj-a', cnpj: '11111111000111', razaoSocial: null, lojas: [], a1: null, ng: { ambiente: 'Producao' }, ambienteGravado: 'Producao', regra: true, classificacaoIbsCbs: true, tributacaoEditavel: false, valoresDaRegra: null,
  siteDanfe: null, logoEnviadaEm: null, logoEnviadaPor: null, caminhosDaLogo: [], fichas: { total: 0, comFicha: 0 }, faltas: [],
}
const SEM_EMPRESA: LinhaCnpj = { ...COM_EMPRESA, ng: null, ambienteGravado: null }

const grupos = (...cnpjs: LinhaCnpj[]): GrupoDaTela[] => [{ grupoId: 'g1', grupoNome: 'Grupo Um', contaNome: 'Rede', cnpjs }]
const props = (cnpjs: LinhaCnpj[], podeEditarCredencial = true) => ({ grupos: grupos(...cnpjs), links: {}, mostrarRede: false, podeEditarCredencial })

/** Monta a lista e abre o painel do CNPJ, como no uso; a leitura da Nota Gateway já voltou quando a função devolve. */
async function abrir(c: LinhaCnpj = COM_EMPRESA, podeEditarCredencial = true, outros: LinhaCnpj[] = []) {
  const { ListaCnpjs } = await import('./lista-cnpjs')
  const t = await montarDialogo(ListaCnpjs, props([c, ...outros], podeEditarCredencial))
  montados.push(t.desmontar)
  const abrirOutro = (cnpjFormatado: string) => t.act(async () => { clicar(document.querySelector(`button[aria-label="Configurar ${cnpjFormatado}"]`)); await esperar(50) })
  await abrirOutro('11.111.111/0001-11')
  // O painel põe o foco em "Fechar" ao abrir; no navegador, o primeiro clique ou toque na tela o tira de lá, e o `clicar` do JSDOM não.
  ;(document.activeElement as HTMLElement | null)?.blur()
  return Object.assign(t, { abrirOutro })
}

/** O cartão do ambiente: o `<form>` cujo nome acessível (`aria-labelledby`) é o do ambiente. */
function cartao(nome: 'Produção' | 'Homologação'): HTMLElement {
  const achado = [...document.querySelectorAll('form[aria-labelledby]')].find(f => document.getElementById(f.getAttribute('aria-labelledby') ?? '')?.textContent === nome)
  assert.ok(achado, `cartão de ${nome}`)
  return achado as HTMLElement
}
const campoDo = (c: HTMLElement, rotulo: 'Série' | 'Próximo número') => {
  const l = [...c.querySelectorAll('label')].find(x => x.textContent === rotulo)
  assert.ok(l, `rótulo ${rotulo}`)
  return document.getElementById(l.htmlFor) as HTMLInputElement
}
const textoDo = (c: HTMLElement) => c.textContent ?? ''

test('T1: Admin Geral com os dois ambientes configurados vê série e próximo número de cada um, e a última do MOVA e as do Bling antes de digitar; o campo do próximo número começa vazio', async () => {
  situacao.mock.mockImplementation(async () => lida(painelDe({
    Producao: { ultimasDoBling: [{ serie: '1', numero: 1100, data: '2026-11-05' }] },
  })))
  await abrir()
  const producao = cartao('Produção')
  assert.ok(textoDo(producao).includes('Na Nota Gateway: série 1, próximo número 1300'))
  assert.ok(textoDo(producao).includes('Último número usado pelo MOVA na série 1: 1234'))
  assert.ok(textoDo(producao).includes('Última nota do Bling guardada no MOVA, série 1: nº 1100, de 05/11/2026. Pode haver outra depois.'))
  assert.deepEqual([campoDo(producao, 'Série').value, campoDo(producao, 'Próximo número').value], ['1', ''])
  const homologacao = cartao('Homologação')
  assert.ok(textoDo(homologacao).includes('Na Nota Gateway: série 2, próximo número 15'))
  assert.ok(textoDo(homologacao).includes('Último número usado pelo MOVA na série 2: 14'))
  assert.ok(!textoDo(homologacao).includes('Bling'), 'a homologação não tem nota do Bling')
  assert.deepEqual([campoDo(homologacao, 'Série').value, campoDo(homologacao, 'Próximo número').value], ['2', ''])
  assert.ok(botao('Salvar numeração de produção') && botao('Salvar numeração de homologação'))
  assert.ok(textoDaTela().includes('Só o Admin Geral altera a numeração. O número fica na Nota Gateway: o MOVA lê ao abrir esta tela e grava lá.'))
})

test('T2 (N06): ambiente não configurado mostra o selo; a homologação já traz a sugestão (série 2, número 1) nos campos e a produção os deixa vazios, sem palpite', async () => {
  situacao.mock.mockImplementation(async () => lida(painelDe({
    Producao: { atual: null, ultimaDoMova: null, sugestao: null },
    Homologacao: { atual: null, ultimaDoMova: null, sugestao: { serie: '2', proximoNumero: 1 } },
  })))
  await abrir()
  const producao = cartao('Produção')
  assert.ok(textoDo(producao).includes('Na Nota Gateway: não configurada'))
  assert.deepEqual([campoDo(producao, 'Série').value, campoDo(producao, 'Próximo número').value], ['', ''])
  const homologacao = cartao('Homologação')
  assert.ok(textoDo(homologacao).includes('Na Nota Gateway: não configurada'))
  assert.deepEqual([campoDo(homologacao, 'Série').value, campoDo(homologacao, 'Próximo número').value], ['2', '1'])
  assert.ok(!textoDo(producao).includes('Último número usado') && !textoDo(homologacao).includes('Último número usado'), 'sem série na Nota Gateway não há série a procurar no MOVA')
})

test('T3: última do MOVA nula e Bling vazio dizem "sem informação", nunca "nenhuma"; o Bling mostra uma linha por série, e a sem data não leva o ", de"', async () => {
  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Producao: { ultimaDoMova: null, ultimasDoBling: [] } })))
  const t = await abrir()
  const semNada = textoDo(cartao('Produção'))
  assert.ok(semNada.includes('Último número usado pelo MOVA na série 1: sem informação'))
  assert.ok(semNada.includes('Última nota do Bling guardada no MOVA: sem informação'))
  assert.ok(!/nenhuma/i.test(semNada))
  await t.desmontar()

  situacao.mock.mockImplementationOnce(async () => lida(painelDe({
    Producao: { ultimasDoBling: [{ serie: '1', numero: 1100, data: '2026-11-05' }, { serie: '3', numero: 40, data: null }] },
  })))
  await abrir()
  const comBling = textoDo(cartao('Produção'))
  assert.ok(comBling.includes('Última nota do Bling guardada no MOVA, série 1: nº 1100, de 05/11/2026. Pode haver outra depois.'))
  assert.ok(comBling.includes('Última nota do Bling guardada no MOVA, série 3: nº 40. Pode haver outra depois.'))
  assert.ok(!comBling.includes('Bling guardada no MOVA: sem informação'))
})

test('T4: sem empresa, lendo, leitura que falhou e numeração nula: cada um diz a sua frase e nenhum mostra campo; sem empresa nem chega a ler', async () => {
  const camposNoPainel = () => document.querySelectorAll('form[aria-labelledby]').length
  const t = await abrir(SEM_EMPRESA)
  assert.ok(textoDaTela().includes('Cadastre a empresa na Nota Gateway acima para ler e gravar a numeração.'))
  assert.equal(camposNoPainel(), 0)
  assert.equal(situacao.mock.callCount(), 0)
  await t.desmontar()

  situacao.mock.mockImplementationOnce(() => new Promise<SituacaoNaNg>(() => {}))
  const lendo = await abrir()
  assert.ok(textoDaTela().includes('Lendo a numeração na Nota Gateway...'))
  assert.equal(camposNoPainel(), 0)
  await lendo.desmontar()

  const SEM_A_LEITURA = 'Sem a leitura da Nota Gateway, não dá para mostrar nem gravar a numeração. Feche e abra o painel para tentar de novo.'
  for (const resposta of [async () => ({ ok: false as const, erro: 'Frase do servidor' }), async () => lida(null)]) {
    situacao.mock.mockImplementationOnce(resposta)
    const outro = await abrir()
    assert.ok(textoDaTela().includes(SEM_A_LEITURA))
    assert.ok(!textoDaTela().includes('Lendo a numeração'))
    assert.equal(camposNoPainel(), 0)
    await outro.desmontar()
  }
})

type Tela = Awaited<ReturnType<typeof abrir>>
const preencher = (nome: 'Produção' | 'Homologação', rotulo: 'Série' | 'Próximo número', valor: string) => digitar(campoDo(cartao(nome), rotulo), valor)
const pedidos = () => gravar.mock.calls.map(c => c.arguments[0])
/** `assert.equal` entre nós do JSDOM imprimiria a árvore inteira ao falhar, o que leva minutos. */
const ehOMesmo = (a: unknown, b: unknown) => a === b
const todosTravados = (c: HTMLElement) => [...c.querySelectorAll('input, button')].every(e => (e as HTMLInputElement | HTMLButtonElement).disabled)

test('T5: gravar a homologação manda ao servidor o grupo, o CNPJ, o ambiente, a série e o número digitados e o que o cartão mostrava como esperado, sem confirmação', async () => {
  const t = await abrir()
  await preencher('Homologação', 'Próximo número', '20')
  await t.clique('Salvar numeração de homologação')
  assert.deepEqual(pedidos(), [{ grupoId: 'g1', cnpjGrupoId: 'cnpj-a', ambiente: 'Homologacao', serie: '2', proximoNumero: 20, esperado: { serie: '2', proximoNumero: 15 } }])
})

test('T5: ambiente não configurado manda esperado nulo', async () => {
  situacao.mock.mockImplementation(async () => lida(painelDe({ Producao: { atual: null, ultimaDoMova: null } })))
  const t = await abrir()
  await preencher('Produção', 'Série', '001')
  await preencher('Produção', 'Próximo número', '7')
  await t.clique('Salvar numeração de produção')
  assert.deepEqual(pedidos(), [{ grupoId: 'g1', cnpjGrupoId: 'cnpj-a', ambiente: 'Producao', serie: '1', proximoNumero: 7, esperado: null }])
})

test('T6: próximo número vazio, com ponto ou em notação científica, e série 0 ou 890, mostram a frase do limite no cartão, põem o foco no campo e não chamam o servidor', async () => {
  const t = await abrir()
  const casos: [string, string, string][] = [['2', '', FRASE_NUMERO], ['2', '1.300', FRASE_NUMERO], ['2', '1e3', FRASE_NUMERO], ['0', '5', FRASE_SERIE], ['890', '5', FRASE_SERIE]]
  for (const [serie, proximo, frase] of casos) {
    await preencher('Homologação', 'Série', serie)
    await preencher('Homologação', 'Próximo número', proximo)
    await t.clique('Salvar numeração de homologação')
    const cartaoDele = cartao('Homologação')
    assert.ok(textoDo(cartaoDele).includes(frase), `${serie}/${proximo}`)
    const campo = campoDo(cartaoDele, frase === FRASE_SERIE ? 'Série' : 'Próximo número')
    assert.ok(ehOMesmo(document.activeElement, campo), `foco no campo de ${serie}/${proximo}`)
    assert.equal(campo.getAttribute('aria-invalid'), 'true')
  }
  assert.equal(gravar.mock.callCount(), 0)
})

test('T9: a recusa do servidor aparece no cartão com a frase dele, o digitado fica, o botão volta e o foco vai a ele; o painel aberto não usa o aviso do canto', async () => {
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'Frase do servidor' }))
  const t = await abrir()
  await preencher('Homologação', 'Série', '3')
  await preencher('Homologação', 'Próximo número', '20')
  await t.clique('Salvar numeração de homologação')
  const homologacao = cartao('Homologação')
  assert.equal(homologacao.querySelector('[role="alert"]')?.textContent, 'Frase do servidor')
  assert.deepEqual([campoDo(homologacao, 'Série').value, campoDo(homologacao, 'Próximo número').value], ['3', '20'])
  assert.equal(botao('Salvar numeração de homologação')?.disabled, false)
  assert.ok(ehOMesmo(document.activeElement, botao('Salvar numeração de homologação')))
  assert.equal(toast.error.mock.callCount() + toast.success.mock.callCount(), 0)
})

test('T9: recusa que traz a numeração nova da NG faz o cartão mostrá-la mesmo com a releitura falhando, e o próximo envio já a leva como esperado; com a numeração nula, o cartão volta a "não configurada" e leva esperado nulo', async () => {
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'A numeração mudou', atual: { serie: '2', proximoNumero: 30 } }), 0)
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'A numeração mudou', atual: null }), 1)
  // As releituras que as recusas pedem falham: o que o cartão mostra e envia como esperado só pode vir da resposta da recusa.
  situacao.mock.mockImplementationOnce(async () => ({ ok: false as const, erro: 'A Nota Gateway não respondeu' }), 1)
  situacao.mock.mockImplementationOnce(async () => ({ ok: false as const, erro: 'A Nota Gateway não respondeu' }), 2)
  const t = await abrir()
  await preencher('Homologação', 'Próximo número', '20')
  await t.clique('Salvar numeração de homologação')
  assert.ok(textoDo(cartao('Homologação')).includes('Na Nota Gateway: série 2, próximo número 30'))
  assert.equal(campoDo(cartao('Homologação'), 'Próximo número').value, '20')
  await t.clique('Salvar numeração de homologação')
  assert.ok(textoDo(cartao('Homologação')).includes('Na Nota Gateway: não configurada'))
  await t.clique('Salvar numeração de homologação')
  assert.deepEqual(pedidos().map(p => p.esperado), [{ serie: '2', proximoNumero: 15 }, { serie: '2', proximoNumero: 30 }, null])
})

test('T9: mandar de novo depois de uma recusa tira a frase antiga da tela durante o envio, e a mesma recusa volta num alerta novo', async () => {
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'Frase do servidor' }), 0)
  let responder!: (r: ResultadoNumeracao) => void
  gravar.mock.mockImplementationOnce(() => new Promise<ResultadoNumeracao>(resolver => { responder = resolver }), 1)
  const t: Tela = await abrir()
  await preencher('Homologação', 'Próximo número', '20')
  await t.clique('Salvar numeração de homologação')
  const alerta = () => cartao('Homologação').querySelector('[role="alert"]')
  const primeiro = alerta()
  assert.equal(primeiro?.textContent, 'Frase do servidor')
  await t.clique('Salvar numeração de homologação')
  assert.equal(alerta()?.textContent, undefined, 'durante o envio não há recusa na tela')
  await t.act(async () => { responder({ ok: false, erro: 'Frase do servidor' }); await esperar(50) })
  assert.equal(alerta()?.textContent, 'Frase do servidor')
  assert.ok(!ehOMesmo(alerta(), primeiro), 'o alerta é outro nó')
})

test('T10: a action que lança mostra a frase de "não deu para confirmar", nunca a mensagem do erro, e solta o botão', async () => {
  gravar.mock.mockImplementationOnce(async () => { throw new Error('ERRO-BRUTO-DA-ACTION') })
  const t = await abrir()
  await preencher('Homologação', 'Próximo número', '20')
  await t.clique('Salvar numeração de homologação')
  assert.equal(cartao('Homologação').querySelector('[role="alert"]')?.textContent, FRASE_NAO_CONFIRMOU)
  assert.ok(!textoDaTela().includes('ERRO-BRUTO-DA-ACTION'))
  assert.equal(botao('Salvar numeração de homologação')?.disabled, false)
})

test('T11: dois cliques seguidos mandam um pedido só; enquanto envia, o cartão diz "Gravando..." e campos e botões ficam travados', async () => {
  let responder!: (r: ResultadoNumeracao) => void
  gravar.mock.mockImplementationOnce(() => new Promise<ResultadoNumeracao>(resolver => { responder = resolver }))
  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Homologacao: { atual: { serie: '2', proximoNumero: 20 }, ultimaDoMova: 19 } })), 1)
  const t: Tela = await abrir()
  await preencher('Homologação', 'Próximo número', '20')
  await t.act(async () => { clicar(botao('Salvar numeração de homologação')); clicar(botao('Salvar numeração de homologação')); await esperar(50) })
  assert.equal(gravar.mock.callCount(), 1)
  assert.ok(textoDo(cartao('Homologação')).includes('Gravando...'))
  assert.ok(todosTravados(cartao('Homologação')))
  await t.act(async () => { responder({ ok: true, numeracao: { serie: '2', proximoNumero: 20 } }); await esperar(50) })
  assert.ok(![...cartao('Homologação').querySelectorAll('input, button')].some(e => (e as HTMLInputElement).disabled) && !textoDaTela().includes('Gravando...'))
  assert.ok(textoDo(cartao('Homologação')).includes('Gravada na Nota Gateway: série 2, próximo número 20.'))
  assert.ok(textoDo(cartao('Homologação')).includes('Na Nota Gateway: série 2, próximo número 20'))
  assert.equal(campoDo(cartao('Homologação'), 'Próximo número').value, '')
})

/** O servidor de mentira da confirmação: pede as frases até o pedido voltar com elas, ao pé da letra, em `confirmado`. */
const pedeConfirmar = (frases: string[]) => async (p: PedidoDeGravacao): Promise<ResultadoNumeracao> =>
  p.confirmado?.length === frases.length && frases.every(f => p.confirmado?.includes(f))
    ? { ok: true, numeracao: { serie: p.serie, proximoNumero: p.proximoNumero } }
    : { ok: false, confirmar: frases }

const caixaDe = (c: HTMLElement) =>
  [...c.querySelectorAll('div[role="group"]')].find(d => document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent === 'Confirmar antes de gravar') as HTMLElement | undefined

test('T7: quando o servidor pede confirmação, as frases aparecem ao pé da letra com a linha do Bling da série digitada, o foco vai à caixa, "Voltar" fecha sem gravar e mexer num campo também; "Gravar na Nota Gateway" reenvia o mesmo pedido com as frases', async () => {
  const frases = ['Os números 1301 a 1349 não têm nota do MOVA. Se não foram usados por outro sistema, precisam ser inutilizados até o dia 10 do mês seguinte.', 'A Nota Gateway está no número 1300. Confira antes de gravar.']
  gravar.mock.mockImplementation(pedeConfirmar(frases))
  situacao.mock.mockImplementation(async () => lida(painelDe({ Producao: { ultimasDoBling: [{ serie: '1', numero: 1100, data: '2026-11-05' }, { serie: '3', numero: 40, data: null }] } })))
  const t = await abrir()
  await preencher('Produção', 'Próximo número', '1350')
  await t.clique('Salvar numeração de produção')
  const caixa = caixaDe(cartao('Produção'))
  assert.ok(caixa, 'a caixa de confirmação abriu')
  assert.ok(ehOMesmo(document.activeElement, caixa), 'o foco está na caixa')
  assert.deepEqual([...caixa.querySelectorAll('p')].map(p => p.textContent), [
    'Confirmar antes de gravar',
    'Última nota do Bling guardada no MOVA, série 1: nº 1100, de 05/11/2026. Pode haver outra depois.',
    ...frases,
  ])
  assert.equal(pedidos()[0].confirmado, undefined)
  const descricao = document.getElementById(caixa.getAttribute('aria-describedby') ?? '')
  assert.ok(descricao && caixa.contains(descricao), 'a caixa tem uma descrição dentro dela')
  assert.deepEqual([...descricao.querySelectorAll('p')].map(p => p.textContent), [
    'Última nota do Bling guardada no MOVA, série 1: nº 1100, de 05/11/2026. Pode haver outra depois.',
    ...frases,
  ], 'a descrição reúne a linha do Bling e as frases do servidor')

  await t.clique('Voltar')
  assert.equal(caixaDe(cartao('Produção')), undefined)
  assert.equal(gravar.mock.callCount(), 1, 'Voltar não grava')
  assert.equal(campoDo(cartao('Produção'), 'Próximo número').value, '1350')
  assert.ok(ehOMesmo(document.activeElement, botao('Salvar numeração de produção')))

  await t.clique('Salvar numeração de produção')
  assert.ok(caixaDe(cartao('Produção')))
  await preencher('Produção', 'Próximo número', '1351')
  assert.equal(caixaDe(cartao('Produção')), undefined, 'mexer num campo fecha a confirmação')
  assert.equal(gravar.mock.callCount(), 2)

  await t.clique('Salvar numeração de produção')
  await t.clique('Gravar na Nota Gateway')
  assert.deepEqual(pedidos()[3], { ...pedidos()[2], confirmado: frases })
  assert.equal(pedidos()[2].proximoNumero, 1351)
  assert.ok(textoDo(cartao('Produção')).includes('Gravada na Nota Gateway: série 1, próximo número 1351.'))
  assert.equal(caixaDe(cartao('Produção')), undefined)
})

test('T8: se o segundo envio pede outras frases, a caixa troca as frases, avisa que os números mudaram e leva o foco de volta; o terceiro envio leva as frases novas', async () => {
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, confirmar: ['Frase A do servidor'] }), 0)
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, confirmar: ['Frase B do servidor'] }), 1)
  const t = await abrir()
  await preencher('Produção', 'Próximo número', '1350')
  await t.clique('Salvar numeração de produção')
  assert.ok(!textoDaTela().includes('Os números mudaram'), 'a primeira vez não avisa')
  campoDo(cartao('Produção'), 'Série').focus()
  await t.clique('Gravar na Nota Gateway')
  const caixa = caixaDe(cartao('Produção'))!
  assert.ok(textoDo(caixa).includes('Os números mudaram desde a última conferência. Leia de novo antes de gravar.'))
  assert.ok(document.getElementById(caixa.getAttribute('aria-describedby') ?? '')?.textContent?.includes('Os números mudaram'), 'o aviso de números mudados também está na descrição da caixa')
  assert.ok(textoDo(caixa).includes('Frase B do servidor') && !textoDo(caixa).includes('Frase A do servidor'))
  assert.ok(ehOMesmo(document.activeElement, caixa), 'o foco voltou à caixa')
  await t.clique('Gravar na Nota Gateway')
  assert.deepEqual(pedidos().map(p => p.confirmado), [undefined, ['Frase A do servidor'], ['Frase B do servidor']])
})

/** O campo de um rótulo que não está ligado ao campo por `htmlFor` (os da regra e da credencial): o rótulo e o campo ficam no mesmo bloco. */
const campoSolto = (rotulo: string) =>
  [...document.querySelectorAll('label')].find(l => l.textContent === rotulo)?.parentElement?.querySelector('input') as HTMLInputElement
const OUTRO_CNPJ: LinhaCnpj = { ...COM_EMPRESA, cnpjGrupoId: 'cnpj-b', cnpj: '11111111000292', ng: { ambiente: 'Homologacao' }, ambienteGravado: 'Homologacao' }
const fecharPainel = (t: Tela) => t.clique('Fechar', DEPOIS_DA_ANIMACAO_MS)

test('T12: gravar atualiza o cartão e relê a Nota Gateway uma vez, em silêncio: o digitado no outro cartão, na regra e na credencial fica, e a releitura que falha não apaga os cartões', async () => {
  gravar.mock.mockImplementation(async p => ({ ok: true, numeracao: { serie: p.serie, proximoNumero: p.proximoNumero } }))
  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Homologacao: { atual: { serie: '2', proximoNumero: 20 }, ultimaDoMova: 19 } })), 1)
  situacao.mock.mockImplementationOnce(async () => ({ ok: false as const, erro: 'A Nota Gateway não respondeu' }), 2)
  situacao.mock.mockImplementationOnce(async () => { throw new Error('ERRO-BRUTO-DA-LEITURA') }, 3)
  const t = await abrir()
  await preencher('Produção', 'Próximo número', '1400')
  await t.clique('Trocar')
  await digitar(campoSolto('Id da empresa na Nota Gateway'), 'EMPRESA-EM-DIGITACAO')
  await digitar(campoSolto('Natureza da operação'), 'RASCUNHO DA REGRA')
  await preencher('Homologação', 'Próximo número', '20')
  await t.clique('Salvar numeração de homologação')
  assert.equal(situacao.mock.callCount(), 2, 'a leitura do painel e uma releitura')
  const homologacao = textoDo(cartao('Homologação'))
  assert.ok(homologacao.includes('Na Nota Gateway: série 2, próximo número 20') && homologacao.includes('Último número usado pelo MOVA na série 2: 19'))
  assert.equal(campoDo(cartao('Homologação'), 'Próximo número').value, '')
  assert.equal(campoDo(cartao('Produção'), 'Próximo número').value, '1400')
  assert.equal(campoSolto('Id da empresa na Nota Gateway').value, 'EMPRESA-EM-DIGITACAO')
  assert.equal(campoSolto('Natureza da operação').value, 'RASCUNHO DA REGRA')

  // Gravar em outra série: a última do MOVA lida era da série antiga e não vale até a releitura, que aqui falha de duas formas.
  for (const proximo of ['7', '8']) {
    await preencher('Homologação', 'Série', '5')
    await preencher('Homologação', 'Próximo número', proximo)
    await t.clique('Salvar numeração de homologação')
    const depois = textoDo(cartao('Homologação'))
    assert.ok(depois.includes(`Na Nota Gateway: série 5, próximo número ${proximo}`) && depois.includes('Último número usado pelo MOVA na série 5: sem informação'))
    assert.ok(textoDo(cartao('Produção')).includes('Na Nota Gateway: série 1, próximo número 1300'), 'a falha da releitura não apaga o outro cartão')
  }
  assert.equal(situacao.mock.callCount(), 4)
})

test('T12: a NG guarda a série com zeros ("002") e a gravação devolve "2": a última do MOVA continua no cartão, também com a releitura falhando', async () => {
  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Homologacao: { atual: { serie: '002', proximoNumero: 15 }, ultimaDoMova: 14 } })), 0)
  situacao.mock.mockImplementationOnce(async () => ({ ok: false as const, erro: 'A Nota Gateway não respondeu' }), 1)
  const t = await abrir()
  assert.ok(textoDo(cartao('Homologação')).includes('Na Nota Gateway: série 002, próximo número 15'))
  await preencher('Homologação', 'Próximo número', '20')
  await t.clique('Salvar numeração de homologação')
  const homologacao = textoDo(cartao('Homologação'))
  assert.ok(homologacao.includes('Na Nota Gateway: série 2, próximo número 20') && homologacao.includes('Último número usado pelo MOVA na série 2: 14'))
})

test('T12: a releitura de uma gravação anterior que chega depois da releitura da mais nova não a desfaz', async () => {
  gravar.mock.mockImplementation(async p => ({ ok: true, numeracao: { serie: p.serie, proximoNumero: p.proximoNumero } }))
  let primeira!: (s: SituacaoNaNg) => void
  situacao.mock.mockImplementationOnce(() => new Promise<SituacaoNaNg>(resolver => { primeira = resolver }), 1)
  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Homologacao: { atual: { serie: '2', proximoNumero: 21 }, ultimaDoMova: 20 } })), 2)
  const t = await abrir()
  for (const proximo of ['20', '21']) {
    await preencher('Homologação', 'Próximo número', proximo)
    await t.clique('Salvar numeração de homologação')
  }
  await t.act(async () => { primeira(lida(painelDe({ Homologacao: { atual: { serie: '2', proximoNumero: 20 }, ultimaDoMova: 19 } }))); await esperar(50) })
  const homologacao = textoDo(cartao('Homologação'))
  assert.ok(homologacao.includes('Na Nota Gateway: série 2, próximo número 21') && homologacao.includes('Último número usado pelo MOVA na série 2: 20'))
})

test('T12: a recusa que traz a numeração da Nota Gateway pede uma leitura nova e o cartão mostra a última do MOVA dela; a recusa sem a numeração não pede; nada digitado se perde', async () => {
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'A numeração mudou', atual: { serie: '2', proximoNumero: 30 } }), 0)
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'Frase do servidor' }), 1)
  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Homologacao: { atual: { serie: '2', proximoNumero: 30 }, ultimaDoMova: 29 } })), 1)
  const t = await abrir()
  await preencher('Produção', 'Próximo número', '1400')
  await preencher('Homologação', 'Próximo número', '20')
  await t.clique('Salvar numeração de homologação')
  assert.equal(situacao.mock.callCount(), 2, 'a leitura do painel e uma releitura')
  const homologacao = textoDo(cartao('Homologação'))
  assert.ok(homologacao.includes('Na Nota Gateway: série 2, próximo número 30') && homologacao.includes('Último número usado pelo MOVA na série 2: 29'))
  assert.equal(campoDo(cartao('Homologação'), 'Próximo número').value, '20')
  assert.equal(campoDo(cartao('Produção'), 'Próximo número').value, '1400')

  await t.clique('Salvar numeração de homologação')
  assert.equal(situacao.mock.callCount(), 2, 'recusa sem a numeração da Nota Gateway não lê de novo')
})

test('T13: fechar o painel e abrir outro CNPJ com o envio pendente: a resposta (gravada, recusada ou pedindo confirmação) sai no aviso do canto com o CNPJ enviado e o ambiente, e nada aparece nem é relido no painel novo', async () => {
  const respostas: [ResultadoNumeracao, 'success' | 'error' | 'warning', string][] = [
    [{ ok: true, numeracao: { serie: '2', proximoNumero: 20 } }, 'success', 'Numeração de homologação do CNPJ 11.111.111/0001-11 gravada: série 2, próximo número 20.'],
    [{ ok: false, erro: 'Frase do servidor' }, 'error', 'Numeração de homologação do CNPJ 11.111.111/0001-11: Frase do servidor'],
    [{ ok: false, confirmar: ['Uma frase'] }, 'warning', 'A numeração de homologação do CNPJ 11.111.111/0001-11 não foi gravada: faltou confirmar. Abra o painel e grave de novo.'],
  ]
  for (const [resposta, tipo, aviso] of respostas) {
    let responder!: () => void
    gravar.mock.mockImplementationOnce(() => new Promise<ResultadoNumeracao>(resolver => { responder = () => resolver(resposta) }))
    const t = await abrir(COM_EMPRESA, true, [OUTRO_CNPJ])
    await preencher('Homologação', 'Próximo número', '20')
    await t.act(async () => { clicar(botao('Salvar numeração de homologação')); await esperar(50) })
    await fecharPainel(t)
    await t.abrirOutro('11.111.111/0002-92')
    const antes = situacao.mock.callCount()
    await t.act(async () => { responder(); await esperar(50) })
    assert.deepEqual([toast.success, toast.error, toast.warning].map(m => m.mock.calls.map(c => c.arguments[0])), [
      tipo === 'success' ? [aviso] : [], tipo === 'error' ? [aviso] : [], tipo === 'warning' ? [aviso] : [],
    ])
    assert.ok(!textoDaTela().includes('Gravada na Nota Gateway') && !textoDaTela().includes('Frase do servidor') && !textoDaTela().includes('Confirmar antes de gravar'))
    assert.equal(situacao.mock.callCount(), antes, 'nenhuma releitura depois de fechado')
    assert.ok(!todosTravados(cartao('Homologação')) && campoDo(cartao('Homologação'), 'Próximo número').value === '')
    await t.desmontar()
    for (const m of [toast.success, toast.error, toast.warning]) m.mock.resetCalls()
  }
})

test('T14: trocar a empresa do CNPJ recomeça o bloco com os números da empresa nova, sem o digitado antes, e a releitura atrasada de antes da troca não os sobrescreve', async () => {
  let relerAntiga!: (s: SituacaoNaNg) => void
  situacao.mock.mockImplementationOnce(() => new Promise<SituacaoNaNg>(resolver => { relerAntiga = resolver }), 1)
  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Producao: { atual: { serie: '9', proximoNumero: 5000 }, ultimaDoMova: null }, Homologacao: { atual: null, sugestao: { serie: '2', proximoNumero: 1 } } })), 2)
  const t = await abrir()
  await preencher('Produção', 'Próximo número', '1400')
  await preencher('Homologação', 'Próximo número', '20')
  await t.clique('Salvar numeração de homologação')
  assert.equal(situacao.mock.callCount(), 2, 'a releitura de depois da gravação está pendente')
  await t.clique('Trocar')
  await digitar(campoSolto('Id da empresa na Nota Gateway'), 'EMPRESA-NOVA')
  await t.clique('Salvar credencial')
  assert.equal(situacao.mock.callCount(), 3)
  const producao = cartao('Produção')
  assert.ok(textoDo(producao).includes('Na Nota Gateway: série 9, próximo número 5000'))
  assert.equal(campoDo(producao, 'Próximo número').value, '', 'o que foi digitado para a empresa antiga não fica')
  assert.deepEqual([campoDo(cartao('Homologação'), 'Série').value, campoDo(cartao('Homologação'), 'Próximo número').value], ['2', '1'])

  await t.act(async () => { relerAntiga(lida(painelDe({ Producao: { atual: { serie: '1', proximoNumero: 1300 } } }))); await esperar(50) })
  assert.ok(textoDo(cartao('Produção')).includes('Na Nota Gateway: série 9, próximo número 5000'), 'a releitura da empresa antiga é descartada')
})

test('T14: trocar a empresa do CNPJ com o envio pendente: a resposta sai no aviso do canto com o CNPJ e o ambiente enviados, e o bloco novo não mostra o número antigo nem lê de novo', async () => {
  let responder!: () => void
  gravar.mock.mockImplementationOnce(() => new Promise<ResultadoNumeracao>(resolver => { responder = () => resolver({ ok: true, numeracao: { serie: '2', proximoNumero: 20 } }) }))
  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Producao: { atual: { serie: '9', proximoNumero: 5000 }, ultimaDoMova: null }, Homologacao: { atual: null, sugestao: { serie: '2', proximoNumero: 1 } } })), 1)
  const t = await abrir()
  await preencher('Homologação', 'Próximo número', '20')
  await t.act(async () => { clicar(botao('Salvar numeração de homologação')); await esperar(50) })
  await t.clique('Trocar')
  await digitar(campoSolto('Id da empresa na Nota Gateway'), 'EMPRESA-NOVA')
  await t.clique('Salvar credencial')
  assert.equal(situacao.mock.callCount(), 2, 'a leitura da empresa nova')
  const antes = situacao.mock.callCount()

  await t.act(async () => { responder(); await esperar(50) })
  assert.deepEqual(toast.success.mock.calls.map(c => c.arguments[0]), ['Credencial salva', 'Numeração de homologação do CNPJ 11.111.111/0001-11 gravada: série 2, próximo número 20.'])
  assert.equal(situacao.mock.callCount(), antes, 'nenhuma releitura por causa da gravação da empresa antiga')
  const homologacao = cartao('Homologação')
  assert.ok(textoDo(homologacao).includes('Na Nota Gateway: não configurada') && !textoDo(homologacao).includes('Gravada na Nota Gateway'))
  assert.deepEqual([campoDo(homologacao, 'Série').value, campoDo(homologacao, 'Próximo número').value], ['2', '1'])
  assert.ok(textoDo(cartao('Produção')).includes('Na Nota Gateway: série 9, próximo número 5000'))
})

// ─── "Falta: numeração" no topo do painel (N12) ─────────────────────────────

const painelAberto = () => document.querySelector('[data-slot="sheet-content"]')?.textContent ?? ''
/** O selo e as linhas de falta do cabeçalho do painel; a lista fica de fora (o conteúdo do painel é de outro ramo do DOM). */
const cabecalho = () => painelAberto().slice(0, painelAberto().indexOf('Certificado A1'))
const listaDaTabela = () => document.querySelector('tbody')?.textContent ?? ''

test('T15 (N12): o sócio vê "Falta: numeração." no topo do painel, sozinha ou junto de outra falta, com o selo do painel contando-a e o da lista não; sem leitura boa ou sem falta, nada aparece; ele não vê o bloco nem os números', async () => {
  situacao.mock.mockImplementation(async () => lida(null, true))
  const t = await abrir(COM_EMPRESA, false)
  assert.ok(cabecalho().includes('Falta 1 item') && cabecalho().includes('Falta: numeração.'))
  assert.ok(listaDaTabela().includes('Pronto para emitir') && !listaDaTabela().includes('Falta 1 item'), 'o selo da lista não conta a numeração')
  assert.ok(!painelAberto().includes('Numeração da NF-e') && !painelAberto().includes('próximo número'), 'o sócio não vê o bloco')
  await t.desmontar()

  const comOutraFalta = await abrir({ ...COM_EMPRESA, faltas: ['sem regra fiscal'] }, false)
  assert.ok(cabecalho().includes('Faltam 2 itens') && cabecalho().includes('Falta: regra fiscal e numeração.'))
  assert.ok(listaDaTabela().includes('Falta 1 item'))
  await comOutraFalta.desmontar()

  for (const resposta of [lida(null, false), { ok: false as const, erro: 'Frase do servidor' }]) {
    situacao.mock.mockImplementation(async () => resposta)
    const semFalta = await abrir(COM_EMPRESA, false)
    assert.ok(!cabecalho().includes('numeração') && !cabecalho().includes('Falta'))
    await semFalta.desmontar()
  }
  situacao.mock.mockImplementation(() => new Promise<SituacaoNaNg>(() => {}))
  const lendo = await abrir(COM_EMPRESA, false)
  assert.ok(!cabecalho().includes('numeração'), 'lendo não é falta')
  await lendo.desmontar()
})

test('T15 (N12): o Admin Geral vê a falta quando o ambiente da credencial não tem numeração na Nota Gateway, e não a vê quando ele tem; a numeração de outro ambiente não conta', async () => {
  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Producao: { atual: null, ultimaDoMova: null } })))
  const faltando = await abrir()
  assert.ok(cabecalho().includes('Falta: numeração.'))
  await faltando.desmontar()

  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Homologacao: { atual: null, ultimaDoMova: null } })))
  const completa = await abrir()
  assert.ok(!cabecalho().includes('numeração'), 'a credencial está em produção; a falta é da homologação')
  await completa.desmontar()
})

test('T16 (N12): o Admin Geral grava e a falta some; trocar o ambiente da credencial com o painel aberto faz a falta seguir o ambiente novo', async () => {
  const naNg: Record<Ambiente, { serie: string; proximoNumero: number } | null> = { Producao: null, Homologacao: null }
  situacao.mock.mockImplementation(async () => lida(painelDe({ Producao: { atual: naNg.Producao, ultimaDoMova: null }, Homologacao: { atual: naNg.Homologacao, ultimaDoMova: null } })))
  gravar.mock.mockImplementation(async p => {
    naNg[p.ambiente] = { serie: p.serie, proximoNumero: p.proximoNumero }
    return { ok: true, numeracao: naNg[p.ambiente]! }
  })
  const t = await abrir()
  assert.ok(cabecalho().includes('Falta: numeração.'))
  await preencher('Produção', 'Série', '1')
  await preencher('Produção', 'Próximo número', '100')
  await t.clique('Salvar numeração de produção')
  assert.ok(!cabecalho().includes('numeração') && !cabecalho().includes('Falta'), 'gravar a produção resolve a falta da credencial em produção')

  await t.redesenhar(props([{ ...COM_EMPRESA, ng: { ambiente: 'Homologacao' } }]))
  assert.ok(cabecalho().includes('Falta: numeração.'), 'a credencial passou para a homologação, que não tem numeração')
  await preencher('Homologação', 'Série', '2')
  await preencher('Homologação', 'Próximo número', '1')
  await t.clique('Salvar numeração de homologação')
  assert.ok(!cabecalho().includes('numeração'))
})

test('T16 (N12): a falta de um CNPJ não aparece no painel do outro, nem enquanto o outro ainda lê a Nota Gateway', async () => {
  situacao.mock.mockImplementationOnce(async () => lida(painelDe({ Producao: { atual: null, ultimaDoMova: null } })), 0)
  situacao.mock.mockImplementationOnce(() => new Promise<SituacaoNaNg>(() => {}), 1)
  const t = await abrir(COM_EMPRESA, true, [OUTRO_CNPJ])
  assert.ok(cabecalho().includes('Falta: numeração.'))
  await fecharPainel(t)
  await t.abrirOutro('11.111.111/0002-92')
  assert.ok(painelAberto().includes('Lendo a numeração na Nota Gateway...'))
  assert.ok(!cabecalho().includes('numeração') && !cabecalho().includes('Falta'))
})

test('T16 (N12): o painel avisa a lista da falta quando a lê e avisa que não há mais falta quando é desmontado, para o topo do painel seguinte não nascer com ela', async () => {
  situacao.mock.mockImplementation(async () => lida(painelDe({ Producao: { atual: null, ultimaDoMova: null } })))
  const avisos: boolean[] = []
  const { PainelCnpj } = await import('./painel-cnpj')
  const t = await montarDialogo(PainelCnpj, { grupoId: 'g1', c: COM_EMPRESA, logoUrl: null, podeEditarCredencial: true, onFaltaNumeracao: (falta: boolean) => { avisos.push(falta) } })
  montados.push(t.desmontar)
  await t.act(async () => { await esperar(50) })
  assert.equal(avisos.at(-1), true)
  await t.desmontar()
  assert.equal(avisos.at(-1), false)
})

test('T18: cada cartão tem nome e uma região de status vazia no DOM, cada campo tem rótulo ligado e teclado numérico, o erro do limite é um alerta ligado ao campo e some ao digitar, e depois de gravar o foco volta ao botão', async () => {
  const t = await abrir()
  for (const nome of ['Produção', 'Homologação'] as const) {
    const c = cartao(nome)
    for (const rotulo of ['Série', 'Próximo número'] as const) {
      const campo = campoDo(c, rotulo)
      assert.equal(campo.getAttribute('inputmode'), 'numeric')
      assert.notEqual(campo.type, 'number', 'type=number aceitaria "1e3" e rolaria o valor com a roda')
    }
    assert.equal(c.getAttribute('role'), null, 'o <form> com nome já tem papel; role="group" nele não é aceito')
    assert.equal(c.querySelector('[role="status"]')?.textContent, '', 'a região de status existe no DOM, vazia, antes de a mensagem entrar nela')
  }

  await preencher('Homologação', 'Próximo número', 'x')
  await t.clique('Salvar numeração de homologação')
  const campo = campoDo(cartao('Homologação'), 'Próximo número')
  const alerta = cartao('Homologação').querySelector('[role="alert"]')!
  assert.equal(alerta.textContent, FRASE_NUMERO)
  assert.equal(campo.getAttribute('aria-describedby'), alerta.id)
  assert.equal(campoDo(cartao('Homologação'), 'Série').getAttribute('aria-invalid'), null, 'só o campo apontado fica inválido')
  await preencher('Homologação', 'Próximo número', '20')
  assert.equal(campo.getAttribute('aria-invalid'), null)
  assert.equal(cartao('Homologação').querySelector('[role="alert"]'), null)

  await t.clique('Salvar numeração de homologação')
  assert.ok(textoDo(cartao('Homologação')).includes('Gravada na Nota Gateway'))
  assert.ok(ehOMesmo(document.activeElement, botao('Salvar numeração de homologação')), 'depois do sucesso o foco volta ao botão')
})

// ─── Foco depois da resposta da gravação (rodada 1) ─────────────────────────

const RESPOSTAS_DA_GRAVACAO: [string, ResultadoNumeracao][] = [
  ['recusa', { ok: false, erro: 'Frase do servidor' }],
  ['sucesso', { ok: true, numeracao: { serie: '2', proximoNumero: 20 } }],
  ['pedido de confirmação', { ok: false, confirmar: ['Uma frase'] }],
]
/** Deixa o envio da homologação pendente e devolve como responder a ele; o cartão da homologação está travado até lá. */
async function enviarSemResposta(t: Tela, resposta: ResultadoNumeracao) {
  let responder!: () => void
  gravar.mock.mockImplementationOnce(() => new Promise<ResultadoNumeracao>(resolver => { responder = () => resolver(resposta) }))
  await preencher('Homologação', 'Próximo número', '20')
  await t.act(async () => { clicar(botao('Salvar numeração de homologação')); await esperar(50) })
  return () => t.act(async () => { responder(); await esperar(50) })
}

test('T19: a resposta da gravação não tira o foco de quem está em outro campo, botão ou link durante o envio, seja recusa, sucesso ou pedido de confirmação', async () => {
  // Um link da página (o menu, por exemplo): o painel não tem nenhum.
  const link = document.body.appendChild(document.createElement('a'))
  link.href = '#fora-do-painel'
  link.textContent = 'Link da página'
  const foraDoCartao: Record<string, () => HTMLElement | undefined> = {
    'no outro cartão': () => campoDo(cartao('Produção'), 'Próximo número'),
    'na regra': () => campoSolto('Natureza da operação'),
    'no botão Fechar': () => botao('Fechar'),
    'num link da página': () => link,
  }
  try {
    for (const [tipo, resposta] of RESPOSTAS_DA_GRAVACAO) {
      for (const [onde, achar] of Object.entries(foraDoCartao)) {
        const t = await abrir()
        const responder = await enviarSemResposta(t, resposta)
        const fora = achar()
        assert.ok(fora, `${tipo}: o alvo do foco existe ${onde}`)
        fora.focus()
        assert.ok(ehOMesmo(document.activeElement, fora), `${tipo}: o foco começou ${onde}`)
        await responder()
        assert.ok(ehOMesmo(document.activeElement, fora), `${tipo}: o foco ficou ${onde}`)
        await t.desmontar()
      }
    }
  } finally {
    link.remove()
  }
})

test('T19: a resposta de um cartão não tira o foco da caixa de confirmação do outro cartão', async () => {
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, confirmar: ['Uma frase'] }), 0)
  let responder!: () => void
  gravar.mock.mockImplementationOnce(() => new Promise<ResultadoNumeracao>(resolver => { responder = () => resolver({ ok: false, erro: 'Frase do servidor' }) }), 1)
  const t = await abrir()
  await preencher('Produção', 'Próximo número', '1350')
  await t.clique('Salvar numeração de produção')
  const caixaDaProducao = caixaDe(cartao('Produção'))
  assert.ok(caixaDaProducao, 'a caixa da produção abriu')
  await preencher('Homologação', 'Próximo número', '20')
  await t.act(async () => { clicar(botao('Salvar numeração de homologação')); await esperar(50) })
  caixaDaProducao.focus()
  assert.ok(ehOMesmo(document.activeElement, caixaDaProducao), 'o foco começou na caixa da produção')
  await t.act(async () => { responder(); await esperar(50) })
  assert.equal(cartao('Homologação').querySelector('[role="alert"]')?.textContent, 'Frase do servidor', 'a resposta da homologação chegou')
  assert.ok(ehOMesmo(document.activeElement, caixaDaProducao), 'o foco ficou na caixa da produção')
})

test('T19: com o foco em outro campo, o pedido de confirmação deixa a região de status dizendo "Confirmar antes de gravar", e ela volta a ficar vazia quando a caixa fecha', async () => {
  const t = await abrir()
  const responder = await enviarSemResposta(t, { ok: false, confirmar: ['Uma frase'] })
  const fora = campoSolto('Natureza da operação')
  fora.focus()
  await responder()
  assert.ok(ehOMesmo(document.activeElement, fora), 'o foco ficou onde estava')
  const status = cartao('Homologação').querySelector('[role="status"]')!
  assert.ok(caixaDe(cartao('Homologação')), 'a caixa abriu')
  assert.equal(status.textContent, 'Confirmar antes de gravar')
  assert.ok(status.classList.contains('sr-only'), 'o texto repete o título da caixa: só para o leitor de tela')

  await t.clique('Voltar')
  assert.equal(status.textContent, '')
})

test('T19: com o foco no corpo da página ou no próprio cartão, a resposta da gravação leva o foco ao lugar de sempre: o botão de salvar, ou a caixa quando pede confirmação', async () => {
  for (const [tipo, resposta] of RESPOSTAS_DA_GRAVACAO) {
    const t = await abrir()
    const responder = await enviarSemResposta(t, resposta)
    assert.ok(ehOMesmo(document.activeElement, document.body), `${tipo}: o foco está no corpo`)
    await responder()
    const esperado = 'confirmar' in resposta ? caixaDe(cartao('Homologação')) : botao('Salvar numeração de homologação')
    assert.ok(esperado, `${tipo}: o alvo do foco existe`)
    assert.ok(ehOMesmo(document.activeElement, esperado), `${tipo}: foco no lugar de sempre`)
    await t.desmontar()
  }

  // O painel recebe o foco quando o botão que o tinha trava: não é campo nem botão, então o foco vai ao botão de salvar.
  const comPainel = await abrir()
  const responderComPainel = await enviarSemResposta(comPainel, { ok: false, erro: 'Frase do servidor' })
  const painel = document.querySelector<HTMLElement>('[data-slot="sheet-content"]')!
  painel.focus()
  assert.ok(ehOMesmo(document.activeElement, painel), 'o foco está no painel')
  await responderComPainel()
  assert.ok(ehOMesmo(document.activeElement, botao('Salvar numeração de homologação')), 'do painel, o foco vai ao botão')
  await comPainel.desmontar()

  // A caixa de confirmação é do próprio cartão: quem está nela e manda gravar volta ao botão.
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, confirmar: ['Uma frase'] }))
  const t = await abrir()
  await preencher('Homologação', 'Próximo número', '20')
  await t.clique('Salvar numeração de homologação')
  const caixa = caixaDe(cartao('Homologação'))!
  caixa.focus()
  assert.ok(ehOMesmo(document.activeElement, caixa))
  gravar.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'Frase do servidor' }))
  await t.clique('Gravar na Nota Gateway')
  assert.ok(ehOMesmo(document.activeElement, botao('Salvar numeração de homologação')), 'da caixa de confirmação, o foco volta ao botão')
})

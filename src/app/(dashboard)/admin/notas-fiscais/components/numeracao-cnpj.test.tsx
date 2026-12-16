// Bloco "Numeração da NF-e" do painel do CNPJ (#628, PR12): o que ele mostra da leitura da Nota Gateway, o que a gravação leva ao servidor e o que cada resposta faz na tela, e o
// "Falta: numeração" do topo. As ações do servidor e o aviso são a fronteira de fora; o painel abre pela lista, como no uso.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { botao, clicar, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { GrupoDaTela, LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import type { SituacaoNaNg } from '@/lib/notagateway/situacao-na-ng'
import type { NumeracaoNoPainel } from '@/lib/notagateway/numeracao'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Ambiente = 'Producao' | 'Homologacao'
const situacao = mock.fn(async (_grupoId: string, _cnpjGrupoId: string): Promise<SituacaoNaNg> => lida())
const toast = { success: mock.fn(), error: mock.fn(), warning: mock.fn() }
const mocks = [
  mock.module('../actions', {
    namedExports: {
      situacaoNaNgAction: (g: string, c: string) => situacao(g, c),
      salvarCredencialAction: async () => ({ ok: true }), salvarRegraAction: async () => ({ ok: true }),
      previaLogoDanfeAction: async () => ({ ok: false, erro: '' }), enviarLogoDanfeAction: async () => ({ ok: false, erro: '' }), enviarA1Action: async () => ({ ok: false, erro: '' }),
      gravarNumeracaoAction: async () => ({ ok: false, erro: '' }),
    },
  }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [situacao, ...Object.values(toast)]) { m.mock.resetCalls(); m.mock.restore() }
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
  cnpjGrupoId: 'cnpj-a', cnpj: '11111111000111', razaoSocial: null, lojas: [], a1: null, ng: { ambiente: 'Producao' }, ambienteGravado: 'Producao', regra: true, valoresDaRegra: null,
  siteDanfe: null, logoEnviadaEm: null, logoEnviadaPor: null, caminhosDaLogo: [], fichas: { total: 0, comFicha: 0 }, faltas: [],
}
const SEM_EMPRESA: LinhaCnpj = { ...COM_EMPRESA, ng: null, ambienteGravado: null }

const grupos = (c: LinhaCnpj): GrupoDaTela[] => [{ grupoId: 'g1', grupoNome: 'Grupo Um', contaNome: 'Rede', cnpjs: [c] }]
const props = (c: LinhaCnpj, podeEditarCredencial = true) => ({ grupos: grupos(c), links: {}, mostrarRede: false, podeEditarCredencial })

/** Monta a lista e abre o painel do CNPJ, como no uso; a leitura da Nota Gateway já voltou quando a função devolve. */
async function abrir(c: LinhaCnpj = COM_EMPRESA, podeEditarCredencial = true) {
  const { ListaCnpjs } = await import('./lista-cnpjs')
  const t = await montarDialogo(ListaCnpjs, props(c, podeEditarCredencial))
  montados.push(t.desmontar)
  await t.act(async () => { clicar(document.querySelector('button[aria-label="Configurar 11.111.111/0001-11"]')); await esperar(50) })
  return t
}

/** O cartão do ambiente: o grupo (`<form role="group">`) cujo nome acessível é o do ambiente. A caixa de confirmação também é um grupo, por isso o `form`. */
function cartao(nome: 'Produção' | 'Homologação'): HTMLElement {
  const achado = [...document.querySelectorAll('form[role="group"]')].find(f => document.getElementById(f.getAttribute('aria-labelledby') ?? '')?.textContent === nome)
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
  const camposNoPainel = () => document.querySelectorAll('form[role="group"]').length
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

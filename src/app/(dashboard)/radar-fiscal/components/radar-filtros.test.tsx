// Filtros de Notas Recebidas (#629): o seletor "CNPJ que recebeu a nota" só existe com 2 ou mais CNPJs no grupo, leva o id do CNPJ
// para a URL (junto do resto do recorte) e "Todos os CNPJs" o tira. O roteador e a URL são a fronteira de fora: o roteador só anota o
// pedido (`urls`) e a página "responde" quando o teste muda `enderecoAtual` e renderiza de novo. A navegação do Next demora, e até a
// resposta o endereço segue o de antes: cada mudança do filtro tem de somar-se às anteriores, não desfazê-las.
import { createElement, type ComponentProps } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar, escolher } from '@/test/eventos-dom'
import type { RadarFiltros } from './radar-filtros'

const { desmontar: desmontarDom } = montarDom()
const urls: string[] = []
let enderecoAtual = ''
const mocks = [
  mock.module('next/navigation', {
    namedExports: {
      useRouter: () => ({ push: (url: string) => urls.push(url) }),
      usePathname: () => '/radar-fiscal',
      useSearchParams: () => new URLSearchParams(enderecoAtual),
    },
  }),
]
after(() => { mocks.forEach(m => m.restore()); desmontarDom() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  urls.length = 0
  enderecoAtual = ''
  mock.timers.reset()
  for (const desmontar of montados.splice(0)) await desmontar()
})

const CNPJS = [
  { id: 'id-a', cnpj: '11222333000181', razaoSocial: 'Horizonte Veículos Ltda.', ativo: true },
  { id: 'id-b', cnpj: '45997418000153', razaoSocial: null, ativo: false },
]

type Props = Partial<ComponentProps<typeof RadarFiltros>>

async function montar(props: Props = {}) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { RadarFiltros } = await import('./radar-filtros')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const renderizar = (novas: Props = props) => act(async () => {
    root.render(createElement(RadarFiltros, { deInicial: '', ateInicial: '', emitenteInicial: '', buscaInicial: '', ...novas }))
  })
  await renderizar()
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  const seletor = () => container.querySelector<HTMLSelectElement>('select[aria-label="CNPJ que recebeu a nota"]')
  const seletorNaTela = () => {
    const s = seletor()
    assert.ok(s, 'o seletor de CNPJ não está na tela')
    return s
  }
  const naTela = <T extends Element>(achado: T | null | undefined, nome: string) => {
    assert.ok(achado, `${nome} não está na tela`)
    return achado
  }
  return {
    container, seletor, seletorNaTela, renderizar,
    escolherCnpj: (valor: string) => escolher(seletorNaTela(), valor),
    campo: (placeholder: string) => naTela(container.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`), `o campo "${placeholder}"`),
    data: (posicao: 0 | 1) => naTela(container.querySelectorAll<HTMLInputElement>('input[type="date"]')[posicao], 'o campo de data'),
    botao: (texto: string) => naTela([...container.querySelectorAll('button')].find(b => b.textContent?.includes(texto)), `o botão "${texto}"`),
    // O debounce é de 350 ms: o relógio falso anda sem esperar de verdade.
    passar: (ms: number) => act(async () => { mock.timers.tick(ms) }),
  }
}

// Os parâmetros da última URL que o filtro pediu ao roteador.
const parametros = () => Object.fromEntries(new URL(urls.at(-1)!, 'http://x').searchParams)

test('1 CNPJ no grupo: o filtro não tem o seletor de CNPJ', async () => {
  const { seletor, container } = await montar({ cnpjs: [CNPJS[0]] })
  assert.equal(seletor(), null)
  assert.doesNotMatch(container.textContent ?? '', /Todos os CNPJs/)
})

test('2 ou mais CNPJs: o seletor lista "Todos os CNPJs" e um CNPJ por opção, com o id como valor e "(inativo)" no que está inativo', async () => {
  const { seletorNaTela } = await montar({ cnpjs: CNPJS })
  const opcoes = [...seletorNaTela().options].map(o => [o.value, o.textContent])
  assert.deepEqual(opcoes, [
    ['', 'Todos os CNPJs'],
    ['id-a', 'Horizonte Veículos Ltda. · 11.222.333/0001-81'],
    ['id-b', '45.997.418/0001-53 (inativo)'],
  ])
})

test('o CNPJ da URL vem selecionado; sem ele, "Todos os CNPJs"', async () => {
  const comCnpj = await montar({ cnpjs: CNPJS, cnpjInicial: 'id-b' })
  assert.equal(comCnpj.seletorNaTela().value, 'id-b')
  await montados.pop()!()
  const sem = await montar({ cnpjs: CNPJS })
  assert.equal(sem.seletorNaTela().value, '')
})

test('escolher um CNPJ leva cnpj=<id> para a URL e mantém o resto do recorte; "Todos os CNPJs" tira só o cnpj', async () => {
  enderecoAtual = 'de=2026-12-01&ate=2026-12-15&pendentes=1'
  const { escolherCnpj } = await montar({ cnpjs: CNPJS })
  await escolherCnpj('id-a')
  assert.equal(new URL(urls.at(-1)!, 'http://x').pathname, '/radar-fiscal')
  assert.deepEqual([...new URL(urls.at(-1)!, 'http://x').searchParams], [['de', '2026-12-01'], ['ate', '2026-12-15'], ['pendentes', '1'], ['cnpj', 'id-a']])
  // A página voltou com o CNPJ na URL: "Todos os CNPJs" tira só ele.
  await montados.pop()!()
  enderecoAtual = 'de=2026-12-01&cnpj=id-a'
  const semCnpj = await montar({ cnpjs: CNPJS, cnpjInicial: 'id-a' })
  await semCnpj.escolherCnpj('')
  assert.deepEqual([...new URL(urls.at(-1)!, 'http://x').searchParams], [['de', '2026-12-01']])
})

test('abrir a tela não navega, com ou sem emitente e busca já na URL', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const semFiltro = await montar()
  await semFiltro.passar(400)
  assert.deepEqual(urls, [], 'sem filtro')
  await montados.pop()!()

  enderecoAtual = 'emitente=fab&busca=123'
  const comFiltro = await montar({ emitenteInicial: 'fab', buscaInicial: '123' })
  await comFiltro.passar(400)
  assert.deepEqual(urls, [], 'com emitente e busca já na URL')
})

test('escolher o CNPJ logo depois de abrir a tela: o debounce da abertura não desfaz a escolha', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const t = await montar({ cnpjs: CNPJS })
  await t.escolherCnpj('id-a')
  await t.passar(400)
  assert.deepEqual(parametros(), { cnpj: 'id-a' })
})

test('digitar no Emitente e escolher o CNPJ antes do debounce: a última URL tem os dois', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const t = await montar({ cnpjs: CNPJS })
  await digitar(t.campo('Emitente...'), 'fab')
  await t.escolherCnpj('id-a')
  await t.passar(400)
  assert.deepEqual(parametros(), { emitente: 'fab', cnpj: 'id-a' })
})

test('escolher o CNPJ e digitar antes de a página responder: a última URL tem os dois', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const t = await montar({ cnpjs: CNPJS })
  await t.passar(400)
  await t.escolherCnpj('id-a') // o endereço segue vazio: a página ainda não respondeu
  await digitar(t.campo('Emitente...'), 'fab')
  await t.passar(400)
  assert.deepEqual(parametros(), { cnpj: 'id-a', emitente: 'fab' })
})

test('a página respondeu ao CNPJ: a mudança seguinte parte da URL nova e mantém o CNPJ', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const t = await montar({ cnpjs: CNPJS })
  await t.escolherCnpj('id-a')
  enderecoAtual = 'cnpj=id-a'
  await t.renderizar({ cnpjs: CNPJS, cnpjInicial: 'id-a' })
  await digitar(t.campo('Chave ou número...'), '123')
  await t.passar(400)
  assert.deepEqual(parametros(), { cnpj: 'id-a', busca: '123' })
})

test('mudanças seguidas antes de a página responder se somam: datas, CNPJ e "Só não lançadas"', async () => {
  const t = await montar({ cnpjs: CNPJS })
  await digitar(t.data(0), '2026-12-01')
  await t.escolherCnpj('id-a')
  await clicar(t.botao('Só não lançadas'))
  await digitar(t.data(1), '2026-12-15')
  assert.deepEqual(parametros(), { de: '2026-12-01', cnpj: 'id-a', pendentes: '1', ate: '2026-12-15' })
})

test('"Só não lançadas" clicado duas vezes antes de a página responder liga e desliga', async () => {
  const t = await montar()
  await clicar(t.botao('Só não lançadas'))
  await clicar(t.botao('Só não lançadas'))
  assert.deepEqual(parametros(), {})
})

test('"Limpar filtros" durante a espera do debounce não traz de volta um filtro que a página ainda não tirou da URL', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  enderecoAtual = 'de=2026-12-01&emitente=fab'
  const t = await montar({ deInicial: '2026-12-01', emitenteInicial: 'fab' })
  await digitar(t.campo('Emitente...'), 'fabrica')
  await clicar(t.botao('Limpar filtros'))
  await t.passar(400)
  assert.deepEqual(parametros(), {})
})

test('o usuário volta pelo navegador (a URL muda sem pedido do filtro): a mudança seguinte parte da URL', async () => {
  const t = await montar({ cnpjs: CNPJS })
  await t.escolherCnpj('id-a')
  enderecoAtual = 'de=2026-12-01'
  await t.renderizar({ cnpjs: CNPJS, deInicial: '2026-12-01' })
  await digitar(t.data(1), '2026-12-15')
  assert.deepEqual(parametros(), { de: '2026-12-01', ate: '2026-12-15' })
})

test('o seletor de CNPJ acompanha a página quando a escolha é desfeita antes da resposta: "Limpar filtros" e voltar pelo navegador', async () => {
  enderecoAtual = 'de=2026-12-01'
  const limpando = await montar({ cnpjs: CNPJS, deInicial: '2026-12-01' })
  await limpando.escolherCnpj('id-a')
  assert.equal(limpando.seletorNaTela().value, 'id-a', 'até a página responder, o seletor guarda a escolha')
  await clicar(limpando.botao('Limpar filtros'))
  enderecoAtual = ''
  await limpando.renderizar({ cnpjs: CNPJS })
  assert.equal(limpando.seletorNaTela().value, '', 'limpar')
  await montados.pop()!()

  enderecoAtual = 'de=2026-12-01&pendentes=1'
  const voltando = await montar({ cnpjs: CNPJS, deInicial: '2026-12-01' })
  await voltando.escolherCnpj('id-a')
  enderecoAtual = 'de=2026-12-01'
  await voltando.renderizar({ cnpjs: CNPJS, deInicial: '2026-12-01' })
  assert.equal(voltando.seletorNaTela().value, '', 'voltar')
})

test('a resposta da página troca o valor do seletor de CNPJ sem recriar o elemento', async () => {
  const t = await montar({ cnpjs: CNPJS })
  const antes = t.seletorNaTela()
  await t.escolherCnpj('id-a')
  enderecoAtual = 'cnpj=id-a'
  await t.renderizar({ cnpjs: CNPJS, cnpjInicial: 'id-a' })
  assert.equal(t.seletorNaTela().value, 'id-a')
  assert.ok(t.seletorNaTela() === antes, 'o mesmo elemento: quem está com ele aberto ou em foco não o perde')
})

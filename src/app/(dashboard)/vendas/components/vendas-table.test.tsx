// Em produção, cancelar a NF tira o número da venda e o revalidatePath redesenha
// a tabela. Aqui a tabela é redesenhada com a venda sem o número (ou fora da
// lista), e o diálogo aberto pelo número tem de continuar na tela.
import { createElement, useState } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert'
import type { VendaComDetalhes } from '@/lib/queries/vendas'
import type { NotaResumo } from '../nfe-propria-actions'
import { montarDom } from '@/test/montar-dom'

const { dom, desmontar } = montarDom()
after(desmontar)

const TRES_HORAS_ATRAS = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()

const NOTA: NotaResumo = {
  id: 'nota-1', ambiente: 'Producao', status: 'Autorizada', motivoStatus: null,
  numero: '4512', serie: '1', linkDanfe: null, linkXml: null,
  criadoEm: TRES_HORAS_ATRAS, dataAutorizacao: TRES_HORAS_ATRAS, cancelamento: null, chave: null, devolucaoViva: false, temDadosDaVenda: true,
}

const VENDA = {
  id: 'venda-1', numero: 31601, dataVenda: new Date('2026-10-09T12:00:00Z'), modelo: 'S3 Urban',
  chassi: '9C2KC2200NR001234', cor: 'Preta', lojaNome: 'Varginha', vendedorNome: 'Carlos Lima',
  contratoStatus: 'assinado', checklistStatus: 'assinado', nfLiberadaEm: null, notaFiscalSaida: '4512',
  valor: '12990.00', pagamentos: [], conciliadoValor: 0, pixConciliadoValor: 0, statusConciliacao: 'pendente',
  lojaId: 'loja-1', motoId: 'moto-1', clienteNome: 'Mariana Alves',
} as unknown as VendaComDetalhes

mock.module('next/navigation', { namedExports: { useSearchParams: () => new URLSearchParams() } })
// O que as actions devolvem; cada teste muda o que precisa e o afterEach restaura.
const api = { notas: [NOTA], consulta: null as NotaResumo | null, falhar: false }
afterEach(() => { api.notas = [NOTA]; api.consulta = null; api.falhar = false })

mock.module('../nfe-propria-actions', {
  namedExports: {
    notasDaVendaAction: async () => {
      if (api.falhar) throw new Error('falha de rede')
      return { ok: true, notas: api.notas }
    },
    cancelarNfePropriaAction: async () => ({ ok: false, error: 'não usado no teste' }),
    consultarNfePropriaAction: async () => (api.consulta ? { ok: true, nota: api.consulta } : { ok: false, error: 'sem resposta' }),
  },
})
// Os botões de ação da linha importam server actions com banco; o teste não passa por eles.
const BOTOES_DA_LINHA: [string, string][] = [
  ['../../estoque/components/garantia-button', 'GarantiaButton'],
  ['./cancelar-venda-button', 'CancelarVendaButton'],
  ['./detalhes-venda-dialog', 'DetalhesVendaDialog'],
]
for (const [caminho, nome] of BOTOES_DA_LINHA) mock.module(caminho, { namedExports: { [nome]: () => null } })
// O botão de emitir mostra o gatilho, como o real: o teste acha o texto "Emitir NF de saída" na tela (#536).
mock.module('../../estoque/components/nf-saida-button', {
  namedExports: { NfSaidaButton: ({ gatilho }: { gatilho: (abrir: () => void) => unknown }) => gatilho(() => {}) },
})
// Como o diálogo real, guarda a venda no useState da primeira montagem.
mock.module('./editar-venda-dialog', {
  namedExports: {
    EditarVendaDialog: function EditarVendaDialog({ venda, vendedores }: { venda: VendaComDetalhes; vendedores: { id: string }[] }) {
      const [cliente] = useState(venda.clienteNome)
      return createElement('output', { 'data-editar': '', 'data-vendedores': vendedores.map(v => v.id).join(',') }, cliente)
    },
  },
})

const esperar = (ms: number) => new Promise(r => setTimeout(r, ms))
// Fechado, o Dialog do base-ui só sai do DOM depois da animação de saída.
const DEPOIS_DA_ANIMACAO_MS = 300
const textoDaTela = () => document.body.textContent ?? ''
const botaoDaNf = () => [...document.querySelectorAll('button')].find(b => b.textContent === '4512')

async function montarTabela(papel: string, lojasEditaveis: ReadonlySet<string> = new Set(['admin_geral', 'admin_socio', 'aux_adm'].includes(papel) ? ['loja-1'] : [])) {
  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { VendasTable } = await import('./vendas-table')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const desenhar = (vendas: VendaComDetalhes[], vendedores: { id: string; nome: string }[] = [], nf: { vendasComNf?: string[]; vendasComNfViva?: string[] } = {}) => act(async () => {
    root.render(React.createElement(VendasTable, { vendas, papel, podeForcar: false, lojasEditaveis, vendedores, origens: [], ...nf }))
  })
  // No desktop a NF fica no painel da venda: abre clicando na linha da tabela.
  const abrirVenda = () => act(async () => {
    document.querySelector('tbody tr')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
  })
  const abrirNf = async () => {
    if (!botaoDaNf()) await abrirVenda()
    await act(async () => { botaoDaNf()!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    await act(async () => { await esperar(50) })
  }
  const clicarLinha = (i: number) => act(async () => {
    document.querySelectorAll('tbody tr')[i]!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
  })
  const desmontar = () => act(async () => { root.unmount() })
  return { desenhar, abrirVenda, abrirNf, clicarLinha, desmontar, act }
}

test('o diálogo aberto pelo número da NF continua na tela quando a venda perde o número', async () => {
  const t = await montarTabela('aux_adm')
  await t.desenhar([VENDA])
  await t.abrirVenda()
  assert.ok(botaoDaNf(), 'para o aux_adm, o número da NF é um botão')
  await t.abrirNf()
  assert.ok(textoDaTela().includes('NF de saída 4512'), 'o diálogo abre')
  assert.ok(textoDaTela().includes('NF 4512 · série 1'), 'com a nota da venda')

  await t.desenhar([{ ...VENDA, notaFiscalSaida: null }])
  await t.act(async () => { await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.ok(textoDaTela().includes('NF de saída 4512'), 'o diálogo continua na tela')
  await t.desmontar()
})

test('o diálogo continua na tela quando a venda sai da lista', async () => {
  const t = await montarTabela('admin_socio')
  await t.desenhar([VENDA])
  await t.abrirNf()
  await t.desenhar([])
  await t.act(async () => { await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.ok(textoDaTela().includes('NF de saída 4512'))
  await t.desmontar()
})

test('para o vendedor, o número da NF aparece sem botão', async () => {
  const t = await montarTabela('vendedor')
  await t.desenhar([VENDA])
  await t.abrirVenda()
  assert.equal(botaoDaNf(), undefined)
  assert.ok(textoDaTela().includes('4512'))
  await t.desmontar()
})

test('nota sem data de autorização passa a mostrar o prazo com o retorno da consulta', async () => {
  api.notas = [{ ...NOTA, dataAutorizacao: null }]
  api.consulta = NOTA
  const t = await montarTabela('aux_adm')
  await t.desenhar([VENDA])
  await t.abrirNf()
  assert.ok(textoDaTela().includes('Dá para cancelar até'))
  await t.desmontar()
})

test('nota de homologação com o mesmo número não vira a NF da venda', async () => {
  api.notas = [{ ...NOTA, ambiente: 'Homologacao' }]
  const t = await montarTabela('aux_adm')
  await t.desenhar([VENDA])
  await t.abrirNf()
  assert.ok(textoDaTela().includes('Esta NF não foi emitida pelo MOVA'))
  assert.ok(textoDaTela().includes('Outras notas do MOVA desta venda'))
  await t.desmontar()
})

test('falha ao carregar as notas aparece no diálogo', async () => {
  api.falhar = true
  const t = await montarTabela('aux_adm')
  await t.desenhar([VENDA])
  await t.abrirNf()
  assert.ok(textoDaTela().includes('Não deu para carregar a nota'))
  await t.desmontar()
})

test('trocar de venda no painel abre o Editar com os dados da venda nova (#205)', async () => {
  const outra = { ...VENDA, id: 'venda-2', numero: 31602, clienteNome: 'Paulo Souza' } as VendaComDetalhes
  const t = await montarTabela('aux_adm')
  await t.desenhar([VENDA, outra])
  const editar = () => document.querySelector('aside [data-editar]')?.textContent
  await t.clicarLinha(0)
  assert.equal(editar(), 'Mariana Alves')
  await t.clicarLinha(1)
  assert.equal(editar(), 'Paulo Souza')
  await t.desmontar()
})

test('editar venda: o select traz os ativos mais a pessoa gravada nessa venda, não as desativadas das outras linhas', async () => {
  const deCarlos = { ...VENDA, vendedorId: 'desat-1', vendedorNome: 'Carlos Desativado' } as VendaComDetalhes
  const dePaulo = { ...VENDA, id: 'venda-2', numero: 31602, clienteNome: 'Paulo Souza', vendedorId: 'desat-2', vendedorNome: 'Paulo Desativado' } as VendaComDetalhes
  const ativos = [{ id: 'ativa-1', nome: 'Ana Ativa' }]
  const idsNoEditar = () => document.querySelector('aside [data-editar]')?.getAttribute('data-vendedores')
  const t = await montarTabela('aux_adm')
  await t.desenhar([deCarlos, dePaulo], ativos)
  await t.clicarLinha(0)
  assert.equal(idsNoEditar(), 'ativa-1,desat-1')
  await t.clicarLinha(1)
  assert.equal(idsNoEditar(), 'ativa-1,desat-2')
  await t.desmontar()
})

// #536: o botão de emitir da lista usa a NF viva da própria Conta (vendasComNfViva); o admin segue como antes.
const botaoEmitir = () => [...document.querySelectorAll('button')].find(b => b.textContent?.includes('Emitir NF de saída'))
const VENDA_SEM_NUMERO_DE_NF = { ...VENDA, notaFiscalSaida: null } as unknown as VendaComDetalhes

test('#536: com a venda na lista de NF viva do vendedor, o botão Emitir NF de saída não aparece (a consulta por Conta está no teste de banco)', async () => {
  const t = await montarTabela('vendedor')
  await t.desenhar([VENDA_SEM_NUMERO_DE_NF], [], { vendasComNf: ['venda-1'], vendasComNfViva: ['venda-1'] })
  await t.abrirVenda()
  assert.equal(botaoEmitir(), undefined)
  await t.desmontar()
})

test('#536: o vendedor sem NF viva na venda vê Emitir NF de saída', async () => {
  const t = await montarTabela('vendedor')
  await t.desenhar([VENDA_SEM_NUMERO_DE_NF], [], { vendasComNf: ['venda-1'] })
  await t.abrirVenda()
  assert.ok(botaoEmitir(), 'o botão aparece na venda da lista do vendedor, sem NF viva')
  await t.desmontar()
})

test('#536: a administração (aux_adm) vê Emitir NF de saída mesmo com NF viva na venda, como antes', async () => {
  const t = await montarTabela('aux_adm')
  await t.desenhar([VENDA_SEM_NUMERO_DE_NF], [], { vendasComNfViva: ['venda-1'] })
  await t.abrirVenda()
  assert.ok(botaoEmitir())
  await t.desmontar()
})

// #567: NF de produção em andamento (viva, sem número ainda) na venda: o vendedor ainda abre o diálogo para acompanhar.
const botaoAcompanhar = () => [...document.querySelectorAll('button')].find(b => b.textContent?.includes('Acompanhar NF de saída'))

test('#567: com a NF de produção em andamento na venda, o vendedor vê Acompanhar NF de saída e não vê Emitir', async () => {
  const t = await montarTabela('vendedor')
  await t.desenhar([VENDA_SEM_NUMERO_DE_NF], [], { vendasComNf: ['venda-1'], vendasComNfViva: ['venda-1'] })
  await t.abrirVenda()
  assert.ok(botaoAcompanhar(), 'o botão de acompanhar aparece com a NF em andamento')
  assert.equal(botaoEmitir(), undefined)
  await t.desmontar()
})

test('#567: venda sem NF viva (ex.: NF recusada) mostra Emitir NF de saída ao vendedor e não mostra Acompanhar', async () => {
  const t = await montarTabela('vendedor')
  await t.desenhar([VENDA_SEM_NUMERO_DE_NF], [], { vendasComNf: ['venda-1'], vendasComNfViva: [] })
  await t.abrirVenda()
  assert.ok(botaoEmitir(), 'o vendedor emite quando a NF anterior não trava a venda')
  assert.equal(botaoAcompanhar(), undefined)
  await t.desmontar()
})


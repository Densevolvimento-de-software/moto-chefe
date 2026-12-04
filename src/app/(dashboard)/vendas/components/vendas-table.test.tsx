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
  criadoEm: TRES_HORAS_ATRAS, dataAutorizacao: TRES_HORAS_ATRAS, cancelamento: null,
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
  ['../../estoque/components/nf-saida-button', 'NfSaidaButton'],
  ['./cancelar-venda-button', 'CancelarVendaButton'],
]
// Garantia e cancelar guardam o id da moto ou da venda para que o teste veja em quais linhas o botão saiu.
const botoesDesenhados: Record<string, string[]> = { GarantiaButton: [], CancelarVendaButton: [], NfSaidaButton: [] }
for (const [caminho, nome] of BOTOES_DA_LINHA) mock.module(caminho, { namedExports: { [nome]: (p: { motoId?: string; vendaId?: string }) => { botoesDesenhados[nome]?.push(p.motoId ?? p.vendaId ?? ''); return null } } })
// O Detalhes é mockado aqui: o teste confere o que a tabela manda para ele. O rodapé está em detalhes-venda-dialog.test.tsx.
const permissaoDeNfNoDetalhes: Record<string, boolean> = {}
mock.module('./detalhes-venda-dialog', { namedExports: { DetalhesVendaDialog: (p: { venda: { id: string }; podeEmitirNf: boolean }) => { permissaoDeNfNoDetalhes[p.venda.id] = p.podeEmitirNf; return null } } })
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

async function montarTabela(papel: string, lojasEditaveis: ReadonlySet<string> = new Set(['admin_geral', 'admin_socio', 'aux_adm'].includes(papel) ? ['loja-1'] : []), usuarioLojaId = 'loja-1') {
  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { VendasTable } = await import('./vendas-table')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const desenhar = (vendas: VendaComDetalhes[], vendedores: { id: string; nome: string }[] = []) => act(async () => {
    root.render(React.createElement(VendasTable, { vendas, papel, podeForcar: false, lojasEditaveis, vendedores, origensPorLoja: {}, usuarioLojaId }))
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

test('aux_adm: a venda de outra loja do grupo não mostra Garantia nem Cancelar no painel; a da própria loja mostra', async () => {
  const t = await montarTabela('aux_adm', new Set(['loja-1', 'loja-2']), 'loja-1')
  const deOutraLoja = { ...VENDA, id: 'venda-2', motoId: 'moto-2', lojaId: 'loja-2' }
  await t.desenhar([VENDA, deOutraLoja])
  botoesDesenhados.GarantiaButton.length = 0
  botoesDesenhados.CancelarVendaButton.length = 0
  await t.clicarLinha(1)
  assert.ok(!botoesDesenhados.CancelarVendaButton.includes('venda-2'), 'a venda da loja irmã não tem Cancelar')
  assert.ok(!botoesDesenhados.GarantiaButton.includes('moto-2'), 'a moto da loja irmã não tem Garantia')
  await t.clicarLinha(0)
  assert.ok(botoesDesenhados.CancelarVendaButton.includes('venda-1'), 'controle: a venda da própria loja tem Cancelar')
  assert.ok(botoesDesenhados.GarantiaButton.includes('moto-1'), 'controle: a moto da própria loja tem Garantia')
  await t.desmontar()
})

test('aux_adm: a venda sem NF da loja irmã não mostra Emitir NF de saída no painel; a da própria loja mostra', async () => {
  const t = await montarTabela('aux_adm', new Set(['loja-1', 'loja-2']), 'loja-1')
  try {
    const semNf = { ...VENDA, notaFiscalSaida: null }
    await t.desenhar([{ ...semNf, id: 'venda-3', motoId: 'moto-3' }, { ...semNf, id: 'venda-2', motoId: 'moto-2', lojaId: 'loja-2' }])
    botoesDesenhados.NfSaidaButton.length = 0
    await t.clicarLinha(1)
    assert.ok(!botoesDesenhados.NfSaidaButton.includes('moto-2'), 'a moto da loja irmã não tem Emitir NF de saída')
    await t.clicarLinha(0)
    assert.ok(botoesDesenhados.NfSaidaButton.includes('moto-3'), 'controle: a moto da própria loja tem Emitir NF de saída')
  } finally {
    await t.desmontar()
  }
})

test('aux_adm: o Detalhes da venda da loja irmã não recebe permissão de Emitir NF; o da própria loja recebe', async () => {
  const t = await montarTabela('aux_adm', new Set(['loja-1', 'loja-2']), 'loja-1')
  try {
    const semNf = { ...VENDA, notaFiscalSaida: null }
    await t.desenhar([{ ...semNf, id: 'venda-3', motoId: 'moto-3' }, { ...semNf, id: 'venda-2', motoId: 'moto-2', lojaId: 'loja-2' }])
    await t.clicarLinha(1)
    assert.strictEqual(permissaoDeNfNoDetalhes['venda-2'], false, 'o Detalhes da loja irmã não recebe permissão de Emitir NF')
    await t.clicarLinha(0)
    assert.strictEqual(permissaoDeNfNoDetalhes['venda-3'], true, 'controle: o Detalhes da própria loja recebe a permissão')
  } finally {
    await t.desmontar()
  }
})

test('aux_adm: o número da NF da loja irmã é texto no painel, sem diálogo; o da própria loja abre o diálogo com Cancelar NF', async () => {
  const t = await montarTabela('aux_adm', new Set(['loja-1', 'loja-2']), 'loja-1')
  try {
    await t.desenhar([VENDA, { ...VENDA, id: 'venda-2', motoId: 'moto-2', lojaId: 'loja-2' }])
    await t.clicarLinha(1)
    assert.ok(!botaoDaNf(), 'a NF da loja irmã não vira botão, então não chega ao Cancelar NF')
    assert.ok(textoDaTela().includes('4512'), 'o número da NF aparece como texto')
    await t.clicarLinha(0)
    assert.ok(botaoDaNf(), 'controle: a NF da própria loja é botão')
    await t.abrirNf()
    assert.ok(textoDaTela().includes('Cancelar NF'), 'controle: o botão abre o diálogo da NF com Cancelar NF')
  } finally {
    await t.desmontar()
  }
})

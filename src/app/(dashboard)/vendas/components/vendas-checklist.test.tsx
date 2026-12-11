// Selo e avisos de checklist na lista de vendas (#448). A tela só mostra o sinal que a casca devolve:
// quem pode ver já foi decidido no servidor (checklist-vendas.ts), então aqui o teste só confere o que aparece.
import { createElement, useState } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert'
import type { VendaComDetalhes } from '@/lib/queries/vendas'
import type { SinalChecklist } from '@/lib/checklist-pendencia'
import type { NotaResumo } from '../nfe-propria-actions'
import { montarDom } from '@/test/montar-dom'

const { dom, desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const NOTA: NotaResumo = {
  id: 'nota-1', ambiente: 'Producao', status: 'Autorizada', motivoStatus: null,
  numero: '4512', serie: '1', linkDanfe: null, linkXml: null,
  criadoEm: new Date().toISOString(), dataAutorizacao: new Date().toISOString(), cancelamento: null, chave: null, devolucaoViva: false, temDadosDaVenda: true,
}

const VENDA = {
  id: 'venda-1', numero: 31601, dataVenda: new Date('2026-08-13T15:00:00Z'), modelo: 'S3 Urban',
  chassi: '9C2KC2200NR001234', cor: 'Preta', lojaNome: 'Varginha', vendedorNome: 'Carlos Lima',
  contratoStatus: 'assinado', checklistStatus: 'assinado', nfLiberadaEm: null, notaFiscalSaida: '4512',
  valor: '12990.00', pagamentos: [], conciliadoValor: 0, pixConciliadoValor: 0, statusConciliacao: 'pendente',
  lojaId: 'loja-1', motoId: 'moto-1', clienteNome: 'Mariana Alves', checklistSinal: null, checklistLiberada: true,
} as unknown as VendaComDetalhes

const comSinal = (checklistSinal: SinalChecklist): VendaComDetalhes => ({ ...VENDA, checklistSinal } as VendaComDetalhes)

mock.module('next/navigation', { namedExports: { useSearchParams: () => new URLSearchParams() } })
mock.module('../nfe-propria-actions', {
  namedExports: {
    notasDaVendaAction: async () => ({ ok: true, notas: [NOTA] }),
    cancelarNfePropriaAction: async () => ({ ok: false, error: 'não usado no teste' }),
    consultarNfePropriaAction: async () => ({ ok: false, error: 'sem resposta' }),
  },
})
// Os botões de ação da linha importam server actions com banco; o teste não passa por eles.
const BOTOES_DA_LINHA: [string, string][] = [
  ['../../estoque/components/garantia-button', 'GarantiaButton'],
  ['../../estoque/components/nf-saida-button', 'NfSaidaButton'],
  ['./cancelar-venda-button', 'CancelarVendaButton'],
  ['./detalhes-venda-dialog', 'DetalhesVendaDialog'],
]
for (const [caminho, nome] of BOTOES_DA_LINHA) mock.module(caminho, { namedExports: { [nome]: () => null } })
mock.module('./editar-venda-dialog', {
  namedExports: {
    EditarVendaDialog: function EditarVendaDialog({ venda }: { venda: VendaComDetalhes }) {
      const [cliente] = useState(venda.clienteNome)
      return createElement('output', null, cliente)
    },
  },
})

const esperar = (ms: number) => new Promise(r => setTimeout(r, ms))
const PAINEL = 'aside'

// Árvores ainda montadas: um teste que falha no meio não chega ao próprio desmontar, e a próxima tela veria esta.
const montadas = new Set<() => Promise<void>>()
afterEach(async () => {
  for (const desmontarAgora of [...montadas]) await desmontarAgora()
})

async function montarLista(vendas: VendaComDetalhes[]) {
  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { VendasTable } = await import('./vendas-table')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(React.createElement(VendasTable, { vendas, papel: 'admin_socio', podeForcar: false, lojasEditaveis: new Set(['loja-1']), vendedores: [], origens: [] }))
  })
  const clicarNaPrimeiraLinha = () => act(async () => {
    document.querySelector('tbody tr')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    await esperar(20)
  })
  const desmontar = async () => {
    if (!montadas.delete(desmontar)) return
    await act(async () => { root.unmount() })
    container.remove()
  }
  montadas.add(desmontar)
  return { clicarNaPrimeiraLinha, desmontar }
}

const linhaDaTabela = () => document.querySelector('tbody tr')?.textContent ?? ''
// O cartão do celular é o botão que mostra o número da venda.
const cartaoDoCelularEl = () => [...document.querySelectorAll('button')].find(b => b.textContent?.includes('#31601')) as HTMLElement
const cartaoDoCelular = () => cartaoDoCelularEl()?.textContent ?? ''
const topoDoCartao = () => cartaoDoCelularEl().querySelector('[data-testid="topo-cartao"]') as HTMLElement
const textoDoPainel = () => document.querySelector(PAINEL)?.textContent ?? ''

test('venda com pendência mostra o selo Checklist na linha do desktop e no cartão do celular', async () => {
  const t = await montarLista([comSinal({ tipo: 'pendencia', itensNao: 1 })])
  assert.match(linhaDaTabela(), /Checklist/)
  assert.match(cartaoDoCelular(), /Checklist/)
  await t.desmontar()
})

test('venda sem pendência não mostra o selo, nem no desktop nem no celular', async () => {
  const t = await montarLista([comSinal(null)])
  assert.doesNotMatch(linhaDaTabela(), /Checklist/)
  assert.doesNotMatch(cartaoDoCelular(), /Checklist/)
  await t.desmontar()
})

test('chave desligada: o topo do cartão do celular fica como antes, com a loja à direita e sem selo', async () => {
  const t = await montarLista([{ ...VENDA, checklistLiberada: false, checklistSinal: null } as VendaComDetalhes])
  const dataDaVenda = new Date(VENDA.dataVenda).toLocaleDateString('pt-BR')
  assert.deepEqual([...topoDoCartao().children].map(c => c.textContent), [`#31601 · ${dataDaVenda}`, 'Varginha'])
  await t.desmontar()
})

test('chave desligada: a linha Checklist do painel mostra o estado do documento, como antes', async () => {
  const t = await montarLista([{ ...VENDA, checklistLiberada: false, checklistSinal: null, checklistStatus: 'pendente' } as VendaComDetalhes])
  await t.clicarNaPrimeiraLinha()
  assert.match(textoDoPainel(), /Aguardando o cliente/)
  assert.doesNotMatch(textoDoPainel(), /Checklist em papel|Checklist não assinada/)
  await t.desmontar()
})

test('a venda em papel não tem selo: o aviso aparece só no painel', async () => {
  const t = await montarLista([comSinal({ tipo: 'papel' })])
  assert.doesNotMatch(linhaDaTabela(), /Checklist/)
  await t.clicarNaPrimeiraLinha()
  assert.match(textoDoPainel(), /Checklist em papel/)
  await t.desmontar()
})

test('painel de venda em papel mostra o aviso e a linha Em papel', async () => {
  const t = await montarLista([comSinal({ tipo: 'papel' })])
  await t.clicarNaPrimeiraLinha()
  assert.match(textoDoPainel(), /Assinada no papel, sem respostas no sistema\. Ela não entra nas pendências\./)
  assert.match(textoDoPainel(), /Em papel/)
  await t.desmontar()
})

test('painel de checklist não assinada mostra o aviso e Aguardando o cliente', async () => {
  const t = await montarLista([comSinal({ tipo: 'naoAssinada' })])
  await t.clicarNaPrimeiraLinha()
  assert.match(textoDoPainel(), /Checklist não assinada/)
  assert.match(textoDoPainel(), /O cliente ainda não assinou\. Enquanto não assinar, não há pendência para tratar\./)
  assert.match(textoDoPainel(), /Aguardando o cliente/)
  await t.desmontar()
})

test('painel de venda com pendência conta os itens marcados NÃO, no singular e no plural', async () => {
  const um = await montarLista([comSinal({ tipo: 'pendencia', itensNao: 1 })])
  await um.clicarNaPrimeiraLinha()
  assert.match(textoDoPainel(), /Assinada, com 1 item marcado NÃO/)
  await um.desmontar()
  const dois = await montarLista([comSinal({ tipo: 'pendencia', itensNao: 2 })])
  await dois.clicarNaPrimeiraLinha()
  assert.match(textoDoPainel(), /Assinada, com 2 itens marcados NÃO/)
  assert.doesNotMatch(textoDoPainel(), /Checklist em papel|Checklist não assinada/)
  await dois.desmontar()
})

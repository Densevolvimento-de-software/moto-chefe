// Rodapé do Detalhes: o botão Emitir NF de saída aparece só quando a tabela manda (podeEmitirNf).
import type { ReactNode } from 'react'
import test, { after, mock } from 'node:test'
import assert from 'node:assert'
import type { VendaComDetalhes } from '@/lib/queries/vendas'
import { montarDom } from '@/test/montar-dom'

// Server actions e os blocos com banco ficam de fora: o teste olha só o rodapé.
mock.module('../actions', { namedExports: { buscarHistoricoMotoAction: async () => [] } })
mock.module('../../estoque/[id]/components/danfe-button', { namedExports: { DanfeButton: () => null } })
mock.module('@/components/pagamentos-conciliacao', { namedExports: { PagamentosConciliacao: () => null, useConciliacaoAlvo: () => ({}) } })
mock.module('./custos-da-venda', { namedExports: { CustosDaVenda: () => null } })
mock.module('./painel-assinatura', { namedExports: { PainelAssinatura: () => null } })
// O botão real abre a emissão; aqui só desenha o gatilho que o rodapé escolhe.
mock.module('../../estoque/components/nf-saida-button', { namedExports: { NfSaidaButton: ({ gatilho }: { gatilho: (abrir: () => void) => ReactNode }) => gatilho(() => {}) } })

const { dom, desmontar } = montarDom()
after(desmontar)

const VENDA = {
  id: 'venda-1', numero: 31601, dataVenda: new Date('2026-10-09T12:00:00Z'), modelo: 'S3 Urban', cor: 'Preta',
  chassi: '9C2KC2200NR001234', lojaNome: 'Varginha', vendedorNome: 'Carlos Lima', valor: '12990.00', pagamentos: [],
  notaFiscalSaida: null, contratoStatus: 'assinado', checklistStatus: 'assinado', nfLiberadaEm: null,
  conciliadoValor: 0, pixConciliadoValor: 0, statusConciliacao: 'pendente', lojaId: 'loja-2', motoId: 'moto-2',
  clienteNome: 'Mariana Alves',
} as unknown as VendaComDetalhes

const textoDaTela = () => document.body.textContent ?? ''

async function abrirDetalhes(podeEmitirNf: boolean) {
  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { DetalhesVendaDialog } = await import('./detalhes-venda-dialog')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(React.createElement(DetalhesVendaDialog, {
      venda: VENDA, papel: 'aux_adm', podeEmitirNf, podeForcar: false,
      gatilho: (abrir: () => void) => React.createElement('button', { type: 'button', onClick: abrir }, 'Abrir detalhes'),
    }))
  })
  await act(async () => { container.querySelector('button')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  await act(async () => { await new Promise(r => setTimeout(r, 50)) })
  return { desmontar: () => act(async () => { root.unmount(); container.remove() }) }
}

test('Detalhes com permissão de Emitir NF: o rodapé mostra o botão "Emitir NF de saída"', async () => {
  const t = await abrirDetalhes(true)
  assert.ok(textoDaTela().includes('Resumo'), 'controle: o diálogo abriu')
  assert.ok(textoDaTela().includes('Emitir NF de saída'), 'com permissão, o rodapé tem o botão')
  await t.desmontar()
})

test('Detalhes sem permissão de Emitir NF (aux_adm de loja irmã): o rodapé não mostra o botão', async () => {
  const t = await abrirDetalhes(false)
  assert.ok(textoDaTela().includes('Resumo'), 'controle: o diálogo abriu')
  assert.ok(!textoDaTela().includes('Emitir NF de saída'), 'sem permissão, o rodapé não tem o botão')
  await t.desmontar()
})

// Ações do pedido na tela: o aux_adm não vê Efetivar nem Cancelar no pedido de loja irmã; sócio vê.
import { createElement } from 'react'
import test, { after, mock } from 'node:test'
import assert from 'node:assert'
import type { PedidoComDetalhes } from '@/lib/queries/vendas'
import { montarDom } from '@/test/montar-dom'

mock.module('../actions', { namedExports: { cancelarPedidoAction: async () => ({ ok: true }) } })
// O Efetivar real abre o formulário com banco; aqui só se vê se o cartão o põe na tela.
mock.module('./efetivar-dialog', { namedExports: { EfetivarDialog: () => createElement('output', { 'data-efetivar': '' }) } })

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const PEDIDO = {
  id: 'pedido-1', numero: 7, status: 'pendente', marca: 'Voltz', modelo: 'S3', chassi: 'CH1', cor: 'Preta',
  lojaId: 'loja-1', lojaNome: 'Varginha', vendedorId: 'vend-1', vendedorNome: 'Carlos Lima',
  dataPedido: '2026-10-09T12:00:00Z',
} as unknown as PedidoComDetalhes

async function desenhar(pedido: PedidoComDetalhes, papel: string, lojaIdUsuario: string | null) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { PedidoCard } = await import('./pedido-card')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(PedidoCard, { pedido, papel, usuarioId: 'usuario-1', lojaIdUsuario, origens: [] }))
  })
  const botoes = () => [...container.querySelectorAll('button')]
  return {
    temEfetivar: () => container.querySelector('[data-efetivar]') !== null,
    temCancelar: () => botoes().some(b => b.textContent?.trim() === 'Cancelar'),
    desmontar: () => act(async () => { root.unmount(); container.remove() }),
  }
}

test('aux_adm: o pedido da loja irmã não mostra Efetivar nem Cancelar; o da própria loja mostra os dois', async () => {
  const daIrma = await desenhar({ ...PEDIDO, lojaId: 'loja-2' }, 'aux_adm', 'loja-1')
  assert.equal(daIrma.temEfetivar(), false, 'a loja irmã não tem Efetivar')
  assert.equal(daIrma.temCancelar(), false, 'a loja irmã não tem Cancelar')
  await daIrma.desmontar()

  const daPropria = await desenhar(PEDIDO, 'aux_adm', 'loja-1')
  assert.equal(daPropria.temEfetivar(), true, 'controle: o pedido da própria loja tem Efetivar')
  assert.equal(daPropria.temCancelar(), true, 'controle: o pedido da própria loja tem Cancelar')
  await daPropria.desmontar()
})

test('sócio: o pedido de loja irmã do grupo mostra Efetivar e Cancelar', async () => {
  const daIrma = await desenhar({ ...PEDIDO, lojaId: 'loja-2' }, 'admin_socio', 'loja-1')
  assert.equal(daIrma.temEfetivar(), true, 'o sócio efetiva na loja irmã do grupo')
  assert.equal(daIrma.temCancelar(), true, 'o sócio cancela na loja irmã do grupo')
  await daIrma.desmontar()
})

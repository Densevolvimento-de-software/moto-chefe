// Tela de Contratos (#708): uma linha para autopropelido, bike e patinete; aviso e histórico das versões antigas
// de bike e patinete, só para consulta. A action e o roteador são a fronteira de fora (mock); o resto roda.
import { createElement } from 'react'
import test, { afterEach, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'
import type { Categoria } from '@/lib/contratos-grupo'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

mock.module('../actions', { namedExports: { salvarContratoAction: async () => ({ ok: true, versao: 1 }) } })
mock.module('next/navigation', { namedExports: { useRouter: () => ({ refresh() {} }) } })

const CRIADO_EM = '2026-10-29T12:00:00.000Z'
const versao = (id: string, categoria: Categoria, numero: number, texto: string) =>
  ({ id, categoria, versao: numero, texto, criadoEm: CRIADO_EM, criadoPorNome: 'Ana' })

const AVISO = 'Há contrato antigo de bike ou patinete. Ele não vale para vendas novas; fica no histórico, só para consulta.'

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontarTela of montados.splice(0)) await desmontarTela()
})

async function montar(props: Parameters<typeof import('./contratos-client')['ContratosClient']>[0]) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ContratosClient } = await import('./contratos-client')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(ContratosClient, props)) })
  montados.push(async () => {
    await act(async () => { root.unmount() })
    container.remove()
  })
  return container
}

test('uma linha para autopropelido, bike e patinete; aviso; histórico de bike sem Editar', async () => {
  const tela = await montar({
    categorias: ['autopropelido', 'ciclomotor'],
    versoes: [versao('v-bike', 'bike', 1, 'Texto antigo de bike'), versao('v-patinete', 'patinete', 1, 'Texto antigo de patinete')],
    podeEditar: true,
  })
  const linhas = [...tela.querySelectorAll('tbody tr')]
  assert.deepEqual(linhas.map(l => l.querySelector('td')?.textContent), ['Autopropelido, bike e patinete', 'Ciclomotor'])
  assert.ok(tela.textContent?.includes(AVISO))

  await clicar(linhas[0].querySelector('button'))
  const itemBike = [...tela.querySelectorAll('li')].find(li => li.textContent?.includes('Bike (antiga)'))
  assert.ok(itemBike, 'histórico sem a versão antiga de bike')
  assert.deepEqual([...itemBike.querySelectorAll('button')].map(b => b.textContent), ['Ver texto'])
})

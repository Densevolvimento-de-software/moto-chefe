// Conferência das peças da nota (#993): o campo de preço de venda da peça do catálogo, com o preço atual da peça, e o aviso de
// nota de remessa. A tela roda de verdade (ConferenciaPecas com o estado das linhas, como a entrada), sem mock.
import { createElement, useState } from 'react'
import test, { after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar, escolher } from '@/test/eventos-dom'
import { linhaInicial, problemaDaLinha, type LinhaConferencia } from '@/lib/conferencia-pecas'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const PECAS = [
  { id: 'p1', nome: 'Capacete azul', valor: '90.00' },
  { id: 'p2', nome: 'Luva', valor: '120.00' },
]

const item = (cfop: string) => ({
  codigo: 'C1', nomeXml: 'CAPACETE AZUL', nomeLegivel: 'CAPACETE AZUL', unidade: 'PC', quantidade: 1, quantidadeInteira: true,
  custoUnitario: 40, ncm: '65069900', cest: '', origem: '2', cfop,
})

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
})

// Estado das linhas fora do componente, para o teste olhar o que a entrada mandaria ao servidor.
let linhasAgora: LinhaConferencia[] = []

async function montar(cfop = '6102') {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ConferenciaPecas } = await import('./conferencia-pecas')
  function Pai() {
    const [linhas, setLinhas] = useState([linhaInicial(item(cfop), 'p1', PECAS)])
    linhasAgora = linhas
    return createElement(ConferenciaPecas, {
      linhas, pecas: PECAS, sugestoes: ['p1'], lojaNome: 'Loja Centro',
      onChange: (i: number, patch: Partial<LinhaConferencia>) => setLinhas(prev => prev.map((l, k) => k === i ? { ...l, ...patch } : l)),
    })
  }
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(Pai)) })
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
}

const texto = () => document.body.textContent ?? ''
const campoDePreco = () => document.querySelector<HTMLInputElement>('label input[placeholder="0,00"]')
const seletorDePeca = () => document.querySelector<HTMLSelectElement>('select[aria-label="Peça do catálogo"]')!
const radio = (titulo: string) => [...document.querySelectorAll<HTMLInputElement>('input[type=radio]')].find(r => r.closest('label')?.textContent?.includes(titulo))!

test('peça do catálogo: o campo de preço vem com o preço atual da peça, e digitar muda o preço da linha, sem mudar o "atual"', async () => {
  await montar()
  const campo = campoDePreco()
  assert.ok(campo, 'campo de preço de venda na peça do catálogo')
  assert.equal(campo.value, '90,00')
  assert.match(texto(), /Atual: R\$\s90,00/)

  await digitar(campo, '9990')
  assert.equal(campoDePreco()!.value, '99,90')
  assert.equal(linhasAgora[0].precoPeca, '99.90')
  assert.equal(linhasAgora[0].precoAtual, '90.00')
  assert.match(texto(), /Atual: R\$\s90,00/)
  assert.equal(problemaDaLinha(linhasAgora[0]), null)
})

test('apagar o preço da peça do catálogo mostra o problema na linha; trocar de peça reabre o preço com o da peça nova', async () => {
  await montar()
  await digitar(campoDePreco()!, '')
  assert.match(texto(), /Informe o preço de venda\./)

  await escolher(seletorDePeca(), 'p2')
  assert.equal(campoDePreco()!.value, '120,00')
  assert.match(texto(), /Atual: R\$\s120,00/)
  assert.doesNotMatch(texto(), /Informe o preço de venda\./)
})

test('virar "peça nova" não leva o preço da peça do catálogo: o campo da nova começa vazio', async () => {
  await montar()
  await clicar(radio('Cadastrar peça nova'))
  assert.equal(campoDePreco()!.value, '')
})

test('nota de remessa avisa que o custo da peça não muda; nota de compra não avisa', async () => {
  await montar('6910')
  assert.match(texto(), /Nota de remessa: o custo da peça não muda\./)
  for (const desmontar of montados.splice(0)) await desmontar()
  await montar('6102')
  assert.doesNotMatch(texto(), /Nota de remessa/)
})

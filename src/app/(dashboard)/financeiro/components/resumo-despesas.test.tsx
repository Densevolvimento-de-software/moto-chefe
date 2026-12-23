import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { somarDespesas, type ConfigDespesas } from '@/lib/despesas-operacionais'
import { ResumoDespesas } from './resumo-despesas'

const CONFIG: ConfigDespesas = {
  categoriasForaDoCalculo: new Set(['Consórcio']),
  cnpjsForaDoCalculo: new Map(),
  motivoPorCategoria: new Map<string, 'investimento'>([['Consórcio', 'investimento']]),
}

// Texto que a pessoa lê: sem tags e sem os comentários que o React põe entre dois trechos de texto.
const texto = (resumo: ReturnType<typeof somarDespesas>) =>
  renderToStaticMarkup(createElement(ResumoDespesas, { resumo })).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('investimento aparece em "Saiu da conta, mas não conta como despesa" com o rótulo próprio (#1006)', () => {
  const t = texto(somarDespesas(
    [{ valor: '-300.00', categoria: 'Consórcio', favorecidoNome: null, descricao: null }],
    [{ valor: '200.00', categoria: 'Consórcio' }],
    CONFIG,
  ))
  assert.match(t, /Saiu da conta, mas não conta como despesa/)
  assert.match(t, /Investimento \(consórcio, aplicação\) R\$\s500,00/)
  assert.ok(!t.includes('Categoria fora do cálculo'))
})

test('sem investimento no período o card não fala dele (#1006)', () => {
  const t = texto(somarDespesas(
    [{ valor: '-80.00', categoria: 'Aluguel', favorecidoNome: null, descricao: null }], [], CONFIG,
  ))
  assert.ok(!t.includes('Investimento'))
})

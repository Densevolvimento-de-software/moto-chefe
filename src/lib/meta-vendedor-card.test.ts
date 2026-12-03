// Cenários U1 a U8 e P2 do plano (Caixa metas-card-444.md). Datas: dezembro/2026 tem 27 dias de venda
// (seg-sáb); 15/12 é terça, 31/12 é quinta; maio/2026 termina num domingo (31/05); 01/11/2026 é domingo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { montarCardMeta } from './meta-vendedor-card'

const dez15 = { ano: 2026, mes: 12, dia: 15 }

test('U1: falta é a meta menos o já vendido', () => {
  const c = montarCardMeta({ meta: 120000, vendido: 50400, ...dez15 })
  assert.equal(c?.faltam, 69600)
  assert.equal(c?.percentual, 42)
})

test('U2: vendido acima da meta deixa falta zero e situação batida', () => {
  const c = montarCardMeta({ meta: 120000, vendido: 130000, ...dez15 })
  assert.equal(c?.faltam, 0)
  assert.equal(c?.ritmo, 'batida')
})

test('U3: por dia divide a falta pelos dias de venda que restam, contando hoje (15/12: 15 dias)', () => {
  const c = montarCardMeta({ meta: 120000, vendido: 50400, ...dez15 })
  assert.equal(c?.diasRestantes, 15)
  assert.equal(c?.porDia, 4640)
})

test('U4: no último dia útil de dezembro (31/12, quinta) restam só hoje, e por dia é a falta inteira', () => {
  const c = montarCardMeta({ meta: 120000, vendido: 100000, ano: 2026, mes: 12, dia: 31 })
  assert.equal(c?.diasRestantes, 1)
  assert.equal(c?.porDia, 20000)
})

test('U5: sem dia de venda restante (31/05/2026, domingo) com falta: por dia não existe e o card diz que acabou', () => {
  const c = montarCardMeta({ meta: 120000, vendido: 100000, ano: 2026, mes: 5, dia: 31 })
  assert.equal(c?.diasRestantes, 0)
  assert.equal(c?.porDia, null)
  assert.equal(c?.semDiaRestante, true)
})

test('U6: meta batida não tem por dia nem aviso de falta', () => {
  const c = montarCardMeta({ meta: 120000, vendido: 120000, ...dez15 })
  assert.equal(c?.porDia, null)
  assert.equal(c?.semDiaRestante, false)
})

test('U7: as quatro faixas de ritmo, com a régua da meta da loja (95% e 105%)', () => {
  // dez/2026 até o dia 15: 13 dias decorridos de 27; projeção = vendido x 27 / 13.
  const ritmo = (vendido: number) => montarCardMeta({ meta: 100000, vendido, ...dez15 })?.ritmo
  assert.equal(ritmo(43333), 'abaixo')   // projeção 90.000
  assert.equal(ritmo(48148), 'no_ritmo') // projeção 100.000
  assert.equal(ritmo(52963), 'acima')    // projeção 110.000
  assert.equal(ritmo(100000), 'batida')
})

test('U7 bordas: projeção 94.999 abaixo, 95.000 no ritmo, 104.999 no ritmo, 105.000 acima (meta 100.000, 29/12/2026)', () => {
  // Em 29/12 a projeção é vendido x 27/25 (arredondada); estes valores caem exatamente nas linhas de 95% e 105%.
  const dez29 = { meta: 100000, ano: 2026, mes: 12, dia: 29 }
  assert.equal(montarCardMeta({ ...dez29, vendido: 87962 })?.ritmo, 'abaixo')
  assert.equal(montarCardMeta({ ...dez29, vendido: 87963 })?.ritmo, 'no_ritmo')
  assert.equal(montarCardMeta({ ...dez29, vendido: 97221 })?.ritmo, 'no_ritmo')
  assert.equal(montarCardMeta({ ...dez29, vendido: 97222 })?.ritmo, 'acima')
})

test('U8: meta zero ou ausente não tem card', () => {
  assert.equal(montarCardMeta({ meta: null, vendido: 0, ...dez15 }), null)
  assert.equal(montarCardMeta({ meta: 0, vendido: 0, ...dez15 }), null)
})

test('P2: no dia 1 que ainda não teve dia de venda decorrido (01/11/2026, domingo) não há aviso de ritmo', () => {
  const c = montarCardMeta({ meta: 100000, vendido: 0, ano: 2026, mes: 11, dia: 1 })
  assert.equal(c?.ritmo, null)
  assert.equal(c?.faltam, 100000)
  assert.equal(c?.porDia, 4000) // nov/2026 tem 25 dias de venda
})

test('P2: a partir do 1º dia de venda decorrido (02/11, segunda) o aviso volta, pela régua da loja', () => {
  const c = montarCardMeta({ meta: 100000, vendido: 0, ano: 2026, mes: 11, dia: 2 })
  assert.equal(c?.ritmo, 'abaixo')
})

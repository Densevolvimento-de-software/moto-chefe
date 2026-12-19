// Aba Simulador da Saúde financeira (#977): o que a pessoa digita vira o resultado simulado, campo inválido some com o resultado
// e "Restaurar padrão" volta ao começo. Nada grava: não há fronteira de fora para trocar por mock.
import { after, afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { montarDialogo } from '@/test/dialogo-em-tela'
import { textoVisivel } from '@/test/texto-visivel'
import type { Partida } from '@/lib/saude-financeira/projecao'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

// Números sintéticos, toda ficha no preço de tabela: 12 unidades, 3 isentas (1 delas CD), 5 com cobrança e 7 pagantes depois de regularizar.
const PARTIDA: Partida = { competencia: '2026-12', unidades: 12, isentas: 3, cds: 1, comCobranca: 5, pagantesPotenciais: 7, mrrNominal: 1995, mrrPotencial: 2793 }

async function montar() {
  const { SimuladorAba } = await import('./simulador-aba')
  const tela = await montarDialogo(SimuladorAba, { partida: PARTIDA })
  montados.push(tela.desmontar)
  return tela
}
const tela = () => textoVisivel(document.body.innerHTML)
const campo = (chave: string) => document.getElementById(`simulador-${chave}`) as HTMLInputElement
const valores = () => ['novasPorMes', 'mensalidade', 'taxaAdesao', 'isentasPct', 'cancelamentoPct', 'horizonte'].map(c => campo(c).value)
const INICIAL = ['6,5', '399', '799', '0', '0', '12']

test('T1: começa nos padrões, parte da posição de hoje e o resultado acompanha o que se digita', async () => {
  const { preencher } = await montar()
  assert.deepEqual(valores(), INICIAL)
  assert.match(tela(), /Parte da posição de dez\/2026: 12 unidades, 7 lojas pagantes após a regularização e 3 isentas \(inclui 1 CD\)\./)
  assert.match(tela(), /dez\/2026/)
  assert.match(tela(), /12 meses/)
  assert.match(tela(), /Receita bruta acumulada R\$ 267\.009,00/)

  await preencher('simulador-horizonte', '24')
  assert.match(tela(), /24 meses/)
  assert.match(tela(), /Receita bruta acumulada R\$ 907\.482,00/)
  assert.match(tela(), /Total de unidades 168\b/)
  assert.match(tela(), /Lojas pagantes no último mês 156,5\b/)
  assert.match(tela(), /MRR final R\$ 62\.443,50/)
  assert.match(tela(), /ARR final R\$ 749\.322,00/)
  assert.match(tela(), /Receita recorrente acumulada R\$ 782\.838,00/)
  assert.match(tela(), /Receita pontual de adesões R\$ 124\.644,00/)

  // 2% de cancelamento ao mês, 24 meses (conta feita à parte, mês a mês, sem a função do app).
  await preencher('simulador-cancelamentoPct', '2')
  assert.match(tela(), /Receita bruta acumulada R\$ 785\.822,59/)
  assert.match(tela(), /Total de unidades 132,3\b/)
  assert.match(tela(), /Lojas pagantes no último mês 122,7\b/)
  assert.match(tela(), /MRR final R\$ 48\.950,06/)
  assert.match(tela(), /ARR final R\$ 587\.400,72/)
  assert.match(tela(), /Receita recorrente acumulada R\$ 661\.178,59/)
  assert.match(tela(), /Receita pontual de adesões R\$ 124\.644,00/)
})

test('T2: campo inválido é destacado, a frase manda revisar e o resultado some até corrigir', async () => {
  const { preencher } = await montar()
  await preencher('simulador-novasPorMes', '-1')
  await preencher('simulador-cancelamentoPct', '101')
  assert.deepEqual(['novasPorMes', 'cancelamentoPct'].map(c => campo(c).getAttribute('aria-invalid')), ['true', 'true'])
  assert.notEqual(campo('horizonte').getAttribute('aria-invalid'), 'true')
  assert.match(tela(), /Revise os campos destacados\. Use valores a partir de zero, até 1\.000 novas lojas por mês, preços até R\$ 100\.000 com até dois decimais, percentuais até 100% e horizonte inteiro entre 1 e 120 meses\./)
  assert.doesNotMatch(tela(), /Receita bruta acumulada|NaN|Infinity/)

  await preencher('simulador-novasPorMes', '6,5')
  await preencher('simulador-cancelamentoPct', '0')
  assert.match(tela(), /Receita bruta acumulada R\$ 267\.009,00/)
  assert.doesNotMatch(tela(), /Revise os campos destacados/)
})

test('T3: "Restaurar padrão" devolve os campos e o resultado ao começo', async () => {
  const { preencher, clique } = await montar()
  await preencher('simulador-horizonte', '24')
  await preencher('simulador-mensalidade', '500')
  await preencher('simulador-novasPorMes', '1')
  assert.notDeepEqual(valores(), INICIAL)
  assert.doesNotMatch(tela(), /Receita bruta acumulada R\$ 267\.009,00/)

  await clique('Restaurar padrão')
  assert.deepEqual(valores(), INICIAL)
  assert.match(tela(), /Receita bruta acumulada R\$ 267\.009,00/)
})

test('leitor de tela: só o número principal (ou o aviso de campo inválido) é anunciado a cada tecla, não os outros seis', async () => {
  const { preencher } = await montar()
  const vivas = () => [...document.querySelectorAll('[aria-live]')]
  const anunciado = () => textoVisivel(vivas()[0].innerHTML)
  assert.equal(vivas().length, 1)
  assert.match(anunciado(), /Receita bruta acumulada R\$ 267\.009,00/)
  assert.doesNotMatch(anunciado(), /Total de unidades|MRR final|ARR final/)

  await preencher('simulador-novasPorMes', '-1')
  assert.equal(vivas().length, 1)
  assert.match(anunciado(), /Revise os campos destacados/)
})

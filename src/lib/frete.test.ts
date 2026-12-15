// O pedido ao serviço de geocodificação se identifica como o MOVA, não com o e-mail de um cliente (#149).
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { geocodificarCep, geocodificarSeInformado } from './frete'
import { CONTRATADA } from './mova-empresa'

const fetchOriginal = globalThis.fetch
afterEach(() => { globalThis.fetch = fetchOriginal })

test('a identificação enviada ao serviço de geocodificação é a do MOVA', async () => {
  const agentes: string[] = []
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const texto = String(url)
    if (texto.includes('viacep')) return new Response(JSON.stringify({ localidade: 'Cidade', uf: 'MG' }))
    agentes.push(new Headers(init?.headers).get('User-Agent') ?? '')
    return new Response(JSON.stringify([{ lat: '-22.2', lon: '-45.9' }]))
  }) as typeof fetch
  await geocodificarCep('37550000')
  assert.deepEqual(agentes, [`${CONTRATADA.marca}-Simulador/1.0 (${CONTRATADA.email})`])
})

// O que a tela de loja e a de grupo leem para avisar do CEP: só há aviso quando o CEP foi informado e não foi localizado.
const servicoDeCep = (viacep: unknown) => (async (url: string | URL) =>
  new Response(JSON.stringify(String(url).includes('viacep') ? viacep : [{ lat: '-22.2', lon: '-45.9' }]))) as typeof fetch

test('loja com CEP localizado: guarda as coordenadas e não há aviso', async () => {
  globalThis.fetch = servicoDeCep({ localidade: 'Cidade', uf: 'MG' })
  const r = await geocodificarSeInformado('37550000')
  assert.deepEqual(r, { geo: { cep: '37550000', latitude: '-22.2', longitude: '-45.9' }, geocodificado: true })
})

test('loja com CEP que não foi localizado: guarda o CEP sem coordenadas e avisa', async () => {
  globalThis.fetch = servicoDeCep({ erro: true })
  const r = await geocodificarSeInformado('00000000')
  assert.deepEqual(r, { geo: { cep: '00000000', latitude: null, longitude: null }, geocodificado: false })
})

test('loja sem CEP: não consulta o serviço e não há o que avisar', async () => {
  let consultas = 0
  globalThis.fetch = (async () => { consultas++; return new Response('[]') }) as typeof fetch
  for (const vazio of [null, '', '   ']) {
    assert.deepEqual(await geocodificarSeInformado(vazio), { geo: { cep: null, latitude: null, longitude: null }, geocodificado: true })
  }
  assert.equal(consultas, 0)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { montarHtmlDocumento, type DadosDocumento } from './documento'
import { cabecalhoLogoContrato } from './logo-contrato'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='

const DADOS: DadosDocumento = {
  vendaId: 'v1', clienteNome: 'Cliente', clienteCpf: '52998224725', clienteEmail: 'c@teste.invalid',
  clienteEndereco: 'Rua A', vendedoraRazaoSocial: 'EMPRESA LTDA', vendedoraCnpj: '11222333000181',
  vendedoraEndereco: 'Sede', cidadeSede: 'Cidade', comarcaForo: 'Cidade', lojaNome: 'Loja', lojaCidade: 'Cidade',
  marca: 'M', modelo: 'X11', chassi: 'CHASSI1', cor: 'Azul', motor: '', valor: '1.000,00',
  formaPagamento: 'pix', pagamentos: [], dataVenda: '29/10/2026',
}

test('logo png válida sai como <img> com a data URI', () => {
  assert.equal(cabecalhoLogoContrato(PNG).includes(`<img src="${PNG}"`), true)
})

test('logo jpeg válida sai como <img>', () => {
  assert.equal(cabecalhoLogoContrato(JPEG).includes(`<img src="${JPEG}"`), true)
})

const PREFIXO_PNG = 'data:image/png;base64,'
const TETO_CARACTERES = 200 * 1024

test('logo de até 200 KB de data URI sai como <img>', () => {
  const payload = 'A'.repeat(Math.floor((TETO_CARACTERES - PREFIXO_PNG.length) / 4) * 4)
  const logo = PREFIXO_PNG + payload
  assert.ok(logo.length <= TETO_CARACTERES)
  assert.equal(cabecalhoLogoContrato(logo).includes('<img'), true)
})

test('logo acima de 200 KB de data URI, base64 válido, não gera <img>', () => {
  const logo = PREFIXO_PNG + 'A'.repeat(TETO_CARACTERES)
  assert.equal(cabecalhoLogoContrato(logo), '')
})

for (const [nome, valor] of [
  ['nula', null],
  ['vazia', ''],
  ['URL externa', 'https://exemplo.com/logo.png'],
  ['javascript:', 'javascript:alert(1)'],
  ['gif (fora da lista)', 'data:image/gif;base64,R0lGODlhAQABAAAAACw='],
  ['base64 com tamanho que não fecha em blocos de 4', 'data:image/png;base64,AAA'],
  ['aspas no valor (quebra o atributo)', 'data:image/png;base64,AAAA" onerror="alert(1)'],
  ['< no valor', 'data:image/png;base64,AA<AA'],
] as const) {
  test(`logo ${nome} não gera <img>`, () => {
    assert.equal(cabecalhoLogoContrato(valor), '')
  })
}

test('contrato com logo válida abre com a logo, antes do título', () => {
  const html = montarHtmlDocumento('contrato_venda', { ...DADOS, vendedoraLogo: PNG })
  assert.ok(html.indexOf(`<img src="${PNG}"`) > -1)
  assert.ok(html.indexOf('<img') < html.indexOf('<h1>'))
})

test('contrato sem logo não tem <img>', () => {
  assert.equal(montarHtmlDocumento('contrato_venda', { ...DADOS, vendedoraLogo: null }).includes('<img'), false)
})

test('checklist não leva a logo, mesmo com logo válida na empresa', () => {
  const html = montarHtmlDocumento('checklist_entrega', { ...DADOS, vendedoraLogo: PNG })
  assert.equal(html.includes('<img'), false)
})

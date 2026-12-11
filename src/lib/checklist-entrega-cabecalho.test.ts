import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cabecalhoDoChecklist } from './checklist-entrega-cabecalho'
import type { EmpresaDaVendaResolvida } from './empresa-da-venda'

const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const SEM_MARCA: EmpresaDaVendaResolvida = {
  grupoDaLojaId: 'g1',
  empresa: { grupoId: 'g1', razaoSocial: 'MOTOCHEFE SUL DE MINAS LTDA', cnpj: null, enderecoSede: null, cidadeSede: null, comarcaForo: null, logoContrato: LOGO },
}
const marcada = (razaoSocial: string | null, logoContrato: string | null): EmpresaDaVendaResolvida => ({
  grupoDaLojaId: 'g1',
  empresa: { grupoId: 'g2', razaoSocial, cnpj: null, enderecoSede: null, cidadeSede: null, comarcaForo: null, logoContrato },
})

test('sem marca: logo da MotoChefe e "MotoChefe {grupo}", mesmo que o grupo tenha logo de contrato', () => {
  assert.deepEqual(cabecalhoDoChecklist(SEM_MARCA, 'Sul de Minas'), {
    logo: '/motochefe-logo.png', titulo: 'MotoChefe Sul de Minas',
  })
})

test('marcada com logo: a logo e a razão social do grupo marcado', () => {
  assert.deepEqual(cabecalhoDoChecklist(marcada('VOE LTDA', LOGO), 'Sul de Minas'), {
    logo: LOGO, titulo: 'VOE LTDA',
  })
})

test('marcada sem logo: nenhuma imagem, só a razão social do grupo marcado', () => {
  assert.deepEqual(cabecalhoDoChecklist(marcada('VOE LTDA', null), 'Sul de Minas'), {
    logo: null, titulo: 'VOE LTDA',
  })
})

test('marcada com logo que não passa na validação (URL externa): nenhuma imagem', () => {
  assert.deepEqual(cabecalhoDoChecklist(marcada('VOE LTDA', 'https://exemplo.com/logo.png'), 'Sul de Minas'), {
    logo: null, titulo: 'VOE LTDA',
  })
})

test('marcada sem razão social: nenhum título, e nunca o nome da MotoChefe do grupo da loja', () => {
  assert.deepEqual(cabecalhoDoChecklist(marcada(null, LOGO), 'Sul de Minas'), {
    logo: LOGO, titulo: null,
  })
})

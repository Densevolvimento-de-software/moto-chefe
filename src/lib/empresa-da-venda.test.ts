import { test } from 'node:test'
import assert from 'node:assert/strict'
import { empresaDaLinha, vendedoraDoDocumento, type CamposDaEmpresa, type LinhaEmpresaDaVenda } from './empresa-da-venda'

const DA_LOJA: CamposDaEmpresa = {
  razaoSocial: 'VOE LTDA', cnpj: '11111111000111', enderecoSede: 'Rua da VOE, 1',
  cidadeSede: 'Lavras', comarcaForo: 'Lavras', logoContrato: null,
}
const MARCADA: CamposDaEmpresa = {
  razaoSocial: 'MOTOCHEFE SUL DE MINAS LTDA', cnpj: '57113017000172', enderecoSede: 'Av. Prefeito Tuany Toledo, 249',
  cidadeSede: 'Pouso Alegre', comarcaForo: 'Pouso Alegre', logoContrato: 'data:image/png;base64,AAAA',
}
const VAZIOS: CamposDaEmpresa = {
  razaoSocial: null, cnpj: null, enderecoSede: null, cidadeSede: null, comarcaForo: null, logoContrato: null,
}

const linha = (o: Partial<LinhaEmpresaDaVenda>): LinhaEmpresaDaVenda =>
  ({ grupoDaLojaId: 'g1', marcadaId: null, loja: DA_LOJA, marcada: VAZIOS, ...o })

test('loja com empresa marcada da mesma Conta: a empresa do contrato é a marcada, com a logo dela', () => {
  const r = empresaDaLinha(linha({ marcadaId: 'g2', marcada: MARCADA }))
  assert.deepEqual(r, { grupoDaLojaId: 'g1', empresa: { grupoId: 'g2', ...MARCADA } })
})

test('loja sem marca: a empresa é o grupo da própria loja', () => {
  const r = empresaDaLinha(linha({}))
  assert.deepEqual(r, { grupoDaLojaId: 'g1', empresa: { grupoId: 'g1', ...DA_LOJA } })
})

test('marca que o join não achou (outra Conta): a empresa é o grupo da própria loja', () => {
  const r = empresaDaLinha(linha({ marcadaId: null, marcada: VAZIOS }))
  assert.equal(r.empresa.grupoId, 'g1')
  assert.equal(r.empresa.razaoSocial, DA_LOJA.razaoSocial)
})

test('campos vazios da empresa viram texto vazio no documento, para o aviso de cadastro incompleto', () => {
  const d = vendedoraDoDocumento({ grupoId: 'g2', ...VAZIOS })
  assert.deepEqual(d, {
    vendedoraRazaoSocial: '', vendedoraCnpj: '', vendedoraEndereco: '', cidadeSede: '', comarcaForo: '', vendedoraLogo: null,
  })
})

test('vendedoraDoDocumento leva a logo da empresa resolvida, não a da loja', () => {
  const d = vendedoraDoDocumento({ grupoId: 'g2', ...MARCADA })
  assert.equal(d.vendedoraLogo, MARCADA.logoContrato)
  assert.equal(d.vendedoraRazaoSocial, MARCADA.razaoSocial)
})

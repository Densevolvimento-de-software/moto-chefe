import test from 'node:test'
import assert from 'node:assert/strict'
import { MENSAGEM_PEDIDO_INVALIDO } from './liberacao-gradual-mudanca'
import { MENSAGEM_SO_VENDEDOR, podeReceberPermissaoNfSaida, temPermissaoDeNfSaida, recusaCorrecaoDoVendedor, recusaDaVendaParaVendedor, recusaDoAlvoNfSaida, recusaDoPedidoNfSaida, trocouLojaOuPapel, vendasComNfDoVendedor } from './nf-saida-vendedor'
import type { CorrecaoNf } from './notagateway/correcao'

// Reenvio do vendedor: só a IE do comprador muda; NCM e CEST e o resto do comprador são da administração (a confirmar com o Luis).
const atuais = {
  comprador: {
    clienteNome: 'Ana Souza', clienteCpf: '12345678909', clienteCep: '37000000', clienteLogradouro: 'Rua A', clienteNumero: '10',
    clienteComplemento: null, clienteBairro: 'Centro', clienteCidade: 'Uberlândia', clienteEstado: 'MG',
    clienteIndicadorIe: '9', clienteInscricaoEstadual: null,
    clienteEmail: 'ana@exemplo.invalid', clienteCelular: '31999990000', representanteNome: null, representanteCpf: null,
  },
  moto: { ncm: '87116000', cest: '2600100' },
}

test('reenvio do vendedor: mudar só a IE do comprador passa; igual ao cadastro também', () => {
  const soIe = { comprador: { ...atuais.comprador, clienteIndicadorIe: '1', clienteInscricaoEstadual: '123456789' }, moto: atuais.moto }
  assert.equal(recusaCorrecaoDoVendedor(soIe, atuais), null)
  assert.equal(recusaCorrecaoDoVendedor({ comprador: atuais.comprador, moto: atuais.moto }, atuais), null)
  assert.equal(recusaCorrecaoDoVendedor({ ieComprador: { clienteIndicadorIe: '1', clienteInscricaoEstadual: '123' } }, atuais), null, 'denegada: só a IE')
})

test('reenvio do vendedor: NCM ou CEST diferente do cadastro recebe a frase da administração', () => {
  const frase = 'NCM e CEST são corrigidos pela administração.'
  assert.equal(recusaCorrecaoDoVendedor({ comprador: atuais.comprador, moto: { ncm: '87119999', cest: '2600100' } }, atuais), frase)
  assert.equal(recusaCorrecaoDoVendedor({ comprador: atuais.comprador, moto: { ncm: '87116000', cest: '2600200' } }, atuais), frase)
})

test('reenvio do vendedor: nome, CPF ou endereço diferente do cadastro recebe a frase de só IE, também no ieComprador da denegada', () => {
  const frase = 'Só a inscrição estadual do comprador muda aqui; o resto do cadastro é com a administração.'
  assert.equal(recusaCorrecaoDoVendedor({ comprador: { ...atuais.comprador, clienteNome: 'Outra Pessoa' }, moto: atuais.moto } as CorrecaoNf, atuais), frase)
  assert.equal(recusaCorrecaoDoVendedor({ comprador: { ...atuais.comprador, clienteLogradouro: 'Rua B' }, moto: atuais.moto } as CorrecaoNf, atuais), frase)
  assert.equal(recusaCorrecaoDoVendedor({ ieComprador: { clienteNome: 'Outra Pessoa', clienteCpf: '12345678909' } } as CorrecaoNf, atuais), frase)
})

test('reenvio do vendedor: e-mail ou celular vazio, valor diferente e campo que o cadastro não tem recebem a frase de só IE', () => {
  const frase = 'Só a inscrição estadual do comprador muda aqui; o resto do cadastro é com a administração.'
  assert.equal(recusaCorrecaoDoVendedor({ comprador: { ...atuais.comprador, clienteEmail: '' }, moto: atuais.moto } as CorrecaoNf, atuais), frase)
  assert.equal(recusaCorrecaoDoVendedor({ comprador: { ...atuais.comprador, clienteCelular: '' }, moto: atuais.moto } as CorrecaoNf, atuais), frase)
  assert.equal(recusaCorrecaoDoVendedor({ comprador: { ...atuais.comprador, clienteEmail: 'outro@exemplo.invalid' }, moto: atuais.moto } as CorrecaoNf, atuais), frase)
  assert.equal(recusaCorrecaoDoVendedor({ comprador: { ...atuais.comprador, campoInventado: 'x' }, moto: atuais.moto } as CorrecaoNf, atuais), frase)
})

test('reenvio do vendedor: vazio e nulo contam como igual, para a tela não recusar o que não mudou', () => {
  assert.equal(recusaCorrecaoDoVendedor({ comprador: { ...atuais.comprador, clienteComplemento: '' }, moto: atuais.moto }, atuais), null)
})

test('trocar a loja ou o papel conta como troca; salvar com os mesmos valores não conta', () => {
  const atual = { papel: 'vendedor', lojaId: 'a' }
  assert.equal(trocouLojaOuPapel(atual, { papel: 'vendedor', lojaId: 'b' }), true, 'troca de loja')
  assert.equal(trocouLojaOuPapel(atual, { papel: 'mecanico', lojaId: 'a' }), true, 'troca de papel')
  assert.equal(trocouLojaOuPapel(atual, { papel: 'vendedor', lojaId: 'a' }), false, 'sem troca')
})

test('pedido sim ou não passa; qualquer outro valor recebe "Pedido inválido"', () => {
  assert.equal(recusaDoPedidoNfSaida(true), null)
  assert.equal(recusaDoPedidoNfSaida(false), null)
  for (const pedido of ['true', 'false', 1, 0, null, undefined]) {
    assert.equal(recusaDoPedidoNfSaida(pedido), MENSAGEM_PEDIDO_INVALIDO, String(pedido))
  }
})

test('só o vendedor passa; os demais papéis recebem a frase de só vendedor', () => {
  assert.equal(recusaDoAlvoNfSaida('vendedor'), null)
  for (const papel of ['mecanico', 'aux_adm', 'admin_socio', 'motorista']) {
    assert.equal(recusaDoAlvoNfSaida(papel), MENSAGEM_SO_VENDEDOR, papel)
  }
})

test('a tela pergunta podeReceber: só o vendedor é verdadeiro', () => {
  assert.equal(podeReceberPermissaoNfSaida('vendedor'), true)
  for (const papel of ['mecanico', 'aux_adm', 'admin_socio', 'motorista']) {
    assert.equal(podeReceberPermissaoNfSaida(papel), false, papel)
  }
})

const vendedorNaLoja = { papel: 'vendedor', emiteNfSaida: true, lojaDoUsuario: 'a', lojaDaVenda: 'a', liberadaNaLoja: true, liberadaNoEmissor: true }

test('vendedor com a permissão, na própria loja e com a função liberada nas duas pontas, pode emitir e ver', () => {
  assert.equal(recusaDaVendaParaVendedor(vendedorNaLoja), null)
})

test('venda de outra loja recusa como "fora da loja", com ou sem permissão, e sem loja também', () => {
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, lojaDaVenda: 'b' }), 'fora_da_loja')
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, lojaDaVenda: 'b', emiteNfSaida: false }), 'fora_da_loja')
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, lojaDoUsuario: null }), 'fora_da_loja')
})

test('sem a permissão recusa, mesmo com a função liberada; papel que não é vendedor também', () => {
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, emiteNfSaida: false }), 'sem_permissao')
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, papel: 'mecanico' }), 'sem_permissao')
})

test('com a permissão, a função desligada na loja ou no grupo que emite dá liberação desligada', () => {
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, liberadaNaLoja: false }), 'liberacao_desligada')
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, liberadaNoEmissor: false }), 'liberacao_desligada')
})

test('lista: o botão fica só nas vendas da loja, com a função liberada na loja e no grupo que emite; moto de outro CNPJ sem liberação nele fica de fora', () => {
  const vendas = [
    { id: 'v1', lojaId: 'a', grupoEmissorId: 'ga' },
    { id: 'v2', lojaId: 'a', grupoEmissorId: 'gx' },
    { id: 'v3', lojaId: 'b', grupoEmissorId: 'ga' },
  ]
  const c = { papel: 'vendedor', emiteNfSaida: true, lojaDoUsuario: 'a', vendas, liberadaNaLoja: (l: string) => l === 'a', liberadaNoGrupo: (g: string) => g === 'ga' }
  assert.deepEqual([...vendasComNfDoVendedor(c)], ['v1'])
  assert.deepEqual([...vendasComNfDoVendedor({ ...c, liberadaNoGrupo: () => true })], ['v1', 'v2'])
  assert.deepEqual([...vendasComNfDoVendedor({ ...c, emiteNfSaida: false })], [])
  assert.deepEqual([...vendasComNfDoVendedor({ ...c, papel: 'mecanico' })], [])
  assert.deepEqual([...vendasComNfDoVendedor({ ...c, lojaDoUsuario: null })], [])
})

test('permissão de NF de saída: só o vendedor com a permissão ligada; sem ela, ou com outro papel, não', () => {
  assert.equal(temPermissaoDeNfSaida({ papel: 'vendedor', emiteNfSaida: true }), true)
  assert.equal(temPermissaoDeNfSaida({ papel: 'vendedor', emiteNfSaida: false }), false)
  assert.equal(temPermissaoDeNfSaida({ papel: 'admin_geral', emiteNfSaida: true }), false)
})

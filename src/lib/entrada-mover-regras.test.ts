import { test } from 'node:test'
import assert from 'node:assert/strict'
import { motivoParaMoverMoto, type EntradaQueChega, type MotoParaMover } from './entrada-mover-regras'

const CNPJ_IPATINGA = '63.477.493/0001-75'
const CNPJ_CARATINGA = '56.423.186/0001-46'
const MODELO = 'modelo-x'

const nfCompra: EntradaQueChega = { numero: '40697', modeloId: MODELO, emitenteCnpj: CNPJ_IPATINGA, destinatarioCnpj: CNPJ_CARATINGA }

const motoNaIpatinga: MotoParaMover = {
  arquivada: false,
  modeloId: MODELO,
  nfEntradaAtual: '596',
  cnpjEntradaAtual: CNPJ_IPATINGA,
  temReservaOuPedidoAtivo: false,
  vendaAtual: { nfSaida: '40697' },
}

test('move quando a NF vem do CNPJ que tem a moto e a venda vigente é essa mesma NF', () => {
  assert.equal(motivoParaMoverMoto(motoNaIpatinga, nfCompra, CNPJ_CARATINGA), null)
})

test('move moto sem venda quando a cadeia fecha', () => {
  assert.equal(motivoParaMoverMoto({ ...motoNaIpatinga, vendaAtual: null }, nfCompra, CNPJ_CARATINGA), null)
})

test('compara CNPJ só pelos dígitos, com ou sem máscara', () => {
  const nf = { ...nfCompra, emitenteCnpj: '63477493000175', destinatarioCnpj: '56423186000146' }
  assert.equal(motivoParaMoverMoto(motoNaIpatinga, nf, '56.423.186/0001-46'), null)
})

test('recusa NF que a moto já tem', () => {
  const motivo = motivoParaMoverMoto(motoNaIpatinga, { ...nfCompra, numero: '596' }, CNPJ_CARATINGA)
  assert.equal(motivo, 'a moto já tem entrada com esta NF')
})

test('recusa quando o destinatário não é o CNPJ da loja de destino', () => {
  const motivo = motivoParaMoverMoto(motoNaIpatinga, nfCompra, '00.000.000/0001-00')
  assert.equal(motivo, 'a NF não é do CNPJ da loja de destino')
})

test('recusa quando a loja de destino não tem CNPJ', () => {
  assert.equal(motivoParaMoverMoto(motoNaIpatinga, nfCompra, null), 'a NF não é do CNPJ da loja de destino')
})

test('recusa NF sem destinatário (XML sem <dest>)', () => {
  const motivo = motivoParaMoverMoto(motoNaIpatinga, { ...nfCompra, destinatarioCnpj: '' }, CNPJ_CARATINGA)
  assert.equal(motivo, 'a NF não é do CNPJ da loja de destino')
})

test('recusa moto sem CNPJ de entrada gravado', () => {
  assert.equal(motivoParaMoverMoto({ ...motoNaIpatinga, cnpjEntradaAtual: null }, nfCompra, CNPJ_CARATINGA), 'moto sem CNPJ de entrada')
})

test('recusa quando a NF não saiu do CNPJ que tem a moto hoje', () => {
  const nf = { ...nfCompra, emitenteCnpj: '99.999.999/0001-99' }
  assert.equal(motivoParaMoverMoto(motoNaIpatinga, nf, CNPJ_CARATINGA), 'a NF não saiu do CNPJ que tem a moto hoje')
})

test('recusa quando o destinatário já é o CNPJ da moto', () => {
  const nf = { ...nfCompra, destinatarioCnpj: CNPJ_IPATINGA }
  assert.equal(motivoParaMoverMoto(motoNaIpatinga, nf, CNPJ_IPATINGA), 'a NF é do mesmo CNPJ que já tem a moto')
})

test('recusa NF de modelo diferente do cadastrado', () => {
  assert.equal(motivoParaMoverMoto(motoNaIpatinga, { ...nfCompra, modeloId: 'outro' }, CNPJ_CARATINGA), 'modelo diferente do cadastrado')
})

test('recusa moto com reserva ou pedido ativo', () => {
  const motivo = motivoParaMoverMoto({ ...motoNaIpatinga, temReservaOuPedidoAtivo: true }, nfCompra, CNPJ_CARATINGA)
  assert.equal(motivo, 'moto com reserva ou pedido ativo')
})

test('recusa moto vendida em outra NF de saída', () => {
  const motivo = motivoParaMoverMoto({ ...motoNaIpatinga, vendaAtual: { nfSaida: '351' } }, nfCompra, CNPJ_CARATINGA)
  assert.equal(motivo, 'a moto foi vendida em outra NF (351)')
})

test('recusa venda sem NF de saída', () => {
  const motivo = motivoParaMoverMoto({ ...motoNaIpatinga, vendaAtual: { nfSaida: null } }, nfCompra, CNPJ_CARATINGA)
  assert.equal(motivo, 'a venda da moto não tem NF de saída')
})

test('recusa moto arquivada', () => {
  assert.equal(motivoParaMoverMoto({ ...motoNaIpatinga, arquivada: true }, nfCompra, CNPJ_CARATINGA), 'moto arquivada')
})

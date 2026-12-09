import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estadoDaMotoMovida, motivoParaMoverMoto, statusDaChegada, type EntradaQueChega, type MotoParaMover } from './entrada-mover-regras'

const CNPJ_ORIGEM = '11.111.111/0001-11'
const CNPJ_DESTINO = '22.222.222/0001-22'
const MODELO = 'modelo-x'

const nfCompra: EntradaQueChega = { numero: '40697', modeloId: MODELO, emitenteCnpj: CNPJ_ORIGEM, destinatarioCnpj: CNPJ_DESTINO }

const motoNaOrigem: MotoParaMover = {
  arquivada: false,
  modeloId: MODELO,
  nfEntradaAtual: '596',
  cnpjEntradaAtual: CNPJ_ORIGEM,
  temReservaOuPedidoAtivo: false,
  vendaAtual: { nfSaida: '40697' },
}

test('move quando a NF vem do CNPJ que tem a moto e a venda vigente é essa mesma NF', () => {
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nfCompra, CNPJ_DESTINO), null)
})

test('move moto sem venda quando a cadeia fecha', () => {
  assert.equal(motivoParaMoverMoto({ ...motoNaOrigem, vendaAtual: null }, nfCompra, CNPJ_DESTINO), null)
})

test('compara CNPJ só pelos dígitos, com ou sem máscara', () => {
  const nf = { ...nfCompra, emitenteCnpj: '11111111000111', destinatarioCnpj: '22222222000122' }
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nf, CNPJ_DESTINO), null)
})

test('recusa NF que a moto já tem', () => {
  const motivo = motivoParaMoverMoto(motoNaOrigem, { ...nfCompra, numero: '596' }, CNPJ_DESTINO)
  assert.equal(motivo, 'a moto já tem entrada com esta NF')
})

test('recusa quando o destinatário não é o CNPJ da loja de destino', () => {
  const motivo = motivoParaMoverMoto(motoNaOrigem, nfCompra, '00.000.000/0001-00')
  assert.equal(motivo, 'a NF não é do CNPJ da loja de destino')
})

test('recusa quando a loja de destino não tem CNPJ', () => {
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nfCompra, null), 'a NF não é do CNPJ da loja de destino')
})

test('recusa NF sem destinatário (XML sem <dest>)', () => {
  const motivo = motivoParaMoverMoto(motoNaOrigem, { ...nfCompra, destinatarioCnpj: '' }, CNPJ_DESTINO)
  assert.equal(motivo, 'a NF não é do CNPJ da loja de destino')
})

test('recusa moto sem CNPJ de entrada gravado', () => {
  assert.equal(motivoParaMoverMoto({ ...motoNaOrigem, cnpjEntradaAtual: null }, nfCompra, CNPJ_DESTINO), 'moto sem CNPJ de entrada')
})

test('recusa quando a NF não saiu do CNPJ que tem a moto hoje', () => {
  const nf = { ...nfCompra, emitenteCnpj: '99.999.999/0001-99' }
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nf, CNPJ_DESTINO), 'a NF não saiu do CNPJ que tem a moto hoje')
})

test('recusa quando o destinatário já é o CNPJ da moto', () => {
  const nf = { ...nfCompra, destinatarioCnpj: CNPJ_ORIGEM }
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nf, CNPJ_ORIGEM), 'a NF é do mesmo CNPJ que já tem a moto')
})

test('recusa NF de modelo diferente do cadastrado', () => {
  assert.equal(motivoParaMoverMoto(motoNaOrigem, { ...nfCompra, modeloId: 'outro' }, CNPJ_DESTINO), 'modelo diferente do cadastrado')
})

test('recusa moto com reserva ou pedido ativo', () => {
  const motivo = motivoParaMoverMoto({ ...motoNaOrigem, temReservaOuPedidoAtivo: true }, nfCompra, CNPJ_DESTINO)
  assert.equal(motivo, 'moto com reserva ou pedido ativo')
})

test('recusa moto vendida em outra NF de saída', () => {
  const motivo = motivoParaMoverMoto({ ...motoNaOrigem, vendaAtual: { nfSaida: '351' } }, nfCompra, CNPJ_DESTINO)
  assert.equal(motivo, 'a moto foi vendida em outra NF (351)')
})

test('recusa venda sem NF de saída', () => {
  const motivo = motivoParaMoverMoto({ ...motoNaOrigem, vendaAtual: { nfSaida: null } }, nfCompra, CNPJ_DESTINO)
  assert.equal(motivo, 'a venda da moto não tem NF de saída')
})

test('recusa moto arquivada', () => {
  assert.equal(motivoParaMoverMoto({ ...motoNaOrigem, arquivada: true }, nfCompra, CNPJ_DESTINO), 'moto arquivada')
})

test('moto que volta de venda entra montada e disponível, mesmo com a entrada marcada como caixa', () => {
  assert.deepEqual(estadoDaMotoMovida('caixa', true), { status: 'montada', disponibilidade: 'disponivel' })
})

test('moto que volta de venda com a entrada em transporte fica em transporte, sem disponibilidade', () => {
  assert.deepEqual(estadoDaMotoMovida('em_transporte', true), { status: 'em_transporte', disponibilidade: null })
})

test('moto movida que não tinha venda segue o status da entrada', () => {
  assert.deepEqual(estadoDaMotoMovida('caixa', false), { status: 'caixa', disponibilidade: null })
})

test('chegada de moto que voltou de venda vai para montada; sem venda, para caixa', () => {
  assert.equal(statusDaChegada(true), 'montada')
  assert.equal(statusDaChegada(false), 'caixa')
})

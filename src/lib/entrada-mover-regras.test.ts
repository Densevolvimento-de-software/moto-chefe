import { test } from 'node:test'
import assert from 'node:assert/strict'
import { motivoParaMoverMoto, type EntradaQueChega, type MotoParaMover } from './entrada-mover-regras'

const CNPJ_ORIGEM = '11.111.111/0001-11'
const CNPJ_DESTINO = '22.222.222/0001-22'
const CNPJ_DO_GRUPO_2 = '33.333.333/0001-33'
const CNPJ_FORA = '99.999.999/0001-99'
const MODELO = 'modelo-x'
const GRUPO_DESTINO = [CNPJ_DESTINO]

const nfCompra: EntradaQueChega = { numero: '40697', modeloId: MODELO, emitenteCnpj: CNPJ_ORIGEM, destinatarioCnpj: CNPJ_DESTINO }

const motoNaOrigem: MotoParaMover = {
  arquivada: false,
  modeloId: MODELO,
  nfEntradaAtual: '596',
  cnpjEntradaAtual: CNPJ_ORIGEM,
  temReservaOuPedidoAtivo: false,
  vendaAtual: { nfSaida: '40697' },
}

const FRASE_DESTINO = 'a NF não é de CNPJ do grupo da loja de destino'

test('move quando a NF vem do CNPJ que tem a moto e a venda vigente é essa mesma NF', () => {
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nfCompra, GRUPO_DESTINO), null)
})

test('move moto sem venda quando a cadeia fecha', () => {
  assert.equal(motivoParaMoverMoto({ ...motoNaOrigem, vendaAtual: null }, nfCompra, GRUPO_DESTINO), null)
})

test('compara CNPJ só pelos dígitos, com ou sem máscara', () => {
  const nf = { ...nfCompra, emitenteCnpj: '11111111000111', destinatarioCnpj: '22222222000122' }
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nf, GRUPO_DESTINO), null)
})

test('move quando a NF é para o 2º CNPJ do grupo de destino, e a moto não precisa ser da loja que o tem', () => {
  const nf = { ...nfCompra, destinatarioCnpj: CNPJ_DO_GRUPO_2 }
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nf, [CNPJ_DESTINO, CNPJ_DO_GRUPO_2]), null)
})

test('recusa NF que a moto já tem', () => {
  const motivo = motivoParaMoverMoto(motoNaOrigem, { ...nfCompra, numero: '596' }, GRUPO_DESTINO)
  assert.equal(motivo, 'a moto já tem entrada com esta NF')
})

test('recusa quando o destinatário não é de CNPJ do grupo de destino', () => {
  const motivo = motivoParaMoverMoto(motoNaOrigem, nfCompra, [CNPJ_FORA])
  assert.equal(motivo, FRASE_DESTINO)
})

test('recusa quando o grupo de destino não tem CNPJ', () => {
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nfCompra, []), FRASE_DESTINO)
})

test('recusa NF sem destinatário (XML sem <dest>)', () => {
  const motivo = motivoParaMoverMoto(motoNaOrigem, { ...nfCompra, destinatarioCnpj: '' }, GRUPO_DESTINO)
  assert.equal(motivo, FRASE_DESTINO)
})

test('recusa moto sem CNPJ de entrada gravado', () => {
  assert.equal(motivoParaMoverMoto({ ...motoNaOrigem, cnpjEntradaAtual: null }, nfCompra, GRUPO_DESTINO), 'moto sem CNPJ de entrada')
})

test('recusa quando a NF não saiu do CNPJ que tem a moto hoje', () => {
  const nf = { ...nfCompra, emitenteCnpj: '99.999.999/0001-99' }
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nf, GRUPO_DESTINO), 'a NF não saiu do CNPJ que tem a moto hoje')
})

test('recusa quando o destinatário já é o CNPJ da moto', () => {
  const nf = { ...nfCompra, destinatarioCnpj: CNPJ_ORIGEM }
  assert.equal(motivoParaMoverMoto(motoNaOrigem, nf, [CNPJ_ORIGEM]), 'a NF é do mesmo CNPJ que já tem a moto')
})

test('recusa NF de modelo diferente do cadastrado', () => {
  assert.equal(motivoParaMoverMoto(motoNaOrigem, { ...nfCompra, modeloId: 'outro' }, GRUPO_DESTINO), 'modelo diferente do cadastrado')
})

test('recusa moto com reserva ou pedido ativo', () => {
  const motivo = motivoParaMoverMoto({ ...motoNaOrigem, temReservaOuPedidoAtivo: true }, nfCompra, GRUPO_DESTINO)
  assert.equal(motivo, 'moto com reserva ou pedido ativo')
})

test('recusa moto vendida em outra NF de saída', () => {
  const motivo = motivoParaMoverMoto({ ...motoNaOrigem, vendaAtual: { nfSaida: '351' } }, nfCompra, GRUPO_DESTINO)
  assert.equal(motivo, 'a moto foi vendida em outra NF (351)')
})

test('recusa venda sem NF de saída', () => {
  const motivo = motivoParaMoverMoto({ ...motoNaOrigem, vendaAtual: { nfSaida: null } }, nfCompra, GRUPO_DESTINO)
  assert.equal(motivo, 'a venda da moto não tem NF de saída')
})

test('recusa moto arquivada', () => {
  assert.equal(motivoParaMoverMoto({ ...motoNaOrigem, arquivada: true }, nfCompra, GRUPO_DESTINO), 'moto arquivada')
})

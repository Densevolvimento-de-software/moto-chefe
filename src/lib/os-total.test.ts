import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recusaPagamentoOS, somarItensOS } from './os-total'

const FRASE_SOMA = 'A soma dos pagamentos precisa bater com o valor total da OS'
const FRASE_GRATUITA = 'OS gratuita não deve ter formas de pagamento lançadas'

test('somarItensOS: serviço e peça somam separados, quantidade entra no valor, outro tipo fica de fora', () => {
  assert.deepEqual(
    somarItensOS([
      { tipo: 'servico', quantidade: '2', valorUnitario: '150' },
      { tipo: 'peca', quantidade: '1.5', valorUnitario: '40' },
      { tipo: 'outro', quantidade: '1', valorUnitario: '999' },
    ]),
    { valorServicos: 300, valorPecas: 60, valorTotal: 360 },
  )
})

test('somarItensOS: sem itens, tudo zero', () => {
  assert.deepEqual(somarItensOS([]), { valorServicos: 0, valorPecas: 0, valorTotal: 0 })
})

test('recusaPagamentoOS: a soma das formas tem que fechar com o total da OS', () => {
  assert.equal(recusaPagamentoOS(1500, [{ tipo: 'pix', valor: 1000 }, { tipo: 'dinheiro', valor: 500 }]), null)
  assert.equal(recusaPagamentoOS(1500, [{ tipo: 'pix', valor: 1000 }]), FRASE_SOMA)
})

test('recusaPagamentoOS: total com centavo de folga fecha', () => {
  assert.equal(recusaPagamentoOS(50, [{ tipo: 'pix', valor: 49.995 }]), null)
})

test('recusaPagamentoOS: diferença de um centavo passa; de dois centavos é recusada', () => {
  assert.equal(recusaPagamentoOS(1500, [{ tipo: 'pix', valor: 1500.01 }]), null)
  assert.equal(recusaPagamentoOS(1500, [{ tipo: 'pix', valor: 1499.98 }]), FRASE_SOMA)
  assert.equal(recusaPagamentoOS(1500, [{ tipo: 'pix', valor: 1500.02 }]), FRASE_SOMA)
})

test('recusaPagamentoOS: OS com total e sem pagamento é recusada', () => {
  assert.equal(recusaPagamentoOS(1500, []), FRASE_SOMA)
})

test('recusaPagamentoOS: OS sem total (gratuita) só fecha sem pagamento', () => {
  assert.equal(recusaPagamentoOS(0, []), null)
  assert.equal(recusaPagamentoOS(0, [{ tipo: 'pix', valor: 100 }]), FRASE_GRATUITA)
})

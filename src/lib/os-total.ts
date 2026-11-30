import type { PgtoOS } from './conciliacao-status'
import { somaPagamentos } from './pagamentos-entrada'

export type ItemDaOS = { tipo: string; quantidade: string; valorUnitario: string }
export type TotaisDaOS = { valorServicos: number; valorPecas: number; valorTotal: number }

const somaDoTipo = (itens: readonly ItemDaOS[], tipo: string) => itens
  .filter(i => i.tipo === tipo)
  .reduce((acc, i) => acc + parseFloat(i.quantidade) * parseFloat(i.valorUnitario), 0)

/** Total da OS pelos itens. Só serviço e peça entram; é a conta que a OS grava ao mudar um item. */
export function somarItensOS(itens: readonly ItemDaOS[]): TotaisDaOS {
  const valorServicos = somaDoTipo(itens, 'servico')
  const valorPecas = somaDoTipo(itens, 'peca')
  return { valorServicos, valorPecas, valorTotal: valorServicos + valorPecas }
}

/**
 * Frase de recusa do pagamento da OS, ou null. `valorTotal` é a soma dos itens da OS. OS sem total
 * (gratuita) não tem forma de pagamento.
 */
export function recusaPagamentoOS(valorTotal: number, pagamentos: PgtoOS[]): string | null {
  if (valorTotal < 0.01) return pagamentos.length > 0 ? 'OS gratuita não deve ter formas de pagamento lançadas' : null
  return Math.abs(somaPagamentos(pagamentos) - valorTotal) > 0.01 ? 'A soma dos pagamentos precisa bater com o valor total da OS' : null
}

/**
 * Moto que já existe na Conta e chega por NF de compra de outro CNPJ do mesmo dono (Cesar,
 * 08/12/2026; ADR-0026). Entra só se a cadeia fiscal fecha: a NF sai do CNPJ que tem a moto hoje
 * e vai para o CNPJ da loja de destino. A venda vigente só passa se for a própria NF que chega:
 * a venda entre CNPJs do mesmo dono fica no histórico (decisão do Luis, 08/12).
 */
import { soDigitosDoc } from '@/lib/documento'
import type { StatusNaEntrada } from '@/lib/entrada-motos-regras'

export type MotoParaMover = {
  arquivada: boolean
  modeloId: string
  nfEntradaAtual: string
  /** CNPJ de entrada gravado na moto (cnpjs_grupo ligado por motos.cnpj_entrada_id). */
  cnpjEntradaAtual: string | null
  temReservaOuPedidoAtivo: boolean
  /** Venda mais recente da moto; null se nunca foi vendida. */
  vendaAtual: { nfSaida: string | null } | null
}

/** A entrada que chega pela NF do XML. Sem emitente ou destinatário, a regra recusa (falha fechada). */
export type EntradaQueChega = {
  numero: string
  modeloId: string
  emitenteCnpj: string
  destinatarioCnpj: string
}

/** Motivo para recusar a movimentação, ou null se ela pode entrar. */
export function motivoParaMoverMoto(
  moto: MotoParaMover,
  entrada: EntradaQueChega,
  cnpjDaLojaDestino: string | null,
): string | null {
  if (moto.arquivada) return 'moto arquivada'
  if (moto.nfEntradaAtual === entrada.numero) return 'a moto já tem entrada com esta NF'
  const destino = soDigitosDoc(cnpjDaLojaDestino)
  if (!destino || soDigitosDoc(entrada.destinatarioCnpj) !== destino) return 'a NF não é do CNPJ da loja de destino'
  const atual = soDigitosDoc(moto.cnpjEntradaAtual)
  if (!atual) return 'moto sem CNPJ de entrada'
  if (soDigitosDoc(entrada.emitenteCnpj) !== atual) return 'a NF não saiu do CNPJ que tem a moto hoje'
  if (atual === destino) return 'a NF é do mesmo CNPJ que já tem a moto'
  if (moto.modeloId !== entrada.modeloId) return 'modelo diferente do cadastrado'
  if (moto.temReservaOuPedidoAtivo) return 'moto com reserva ou pedido ativo'
  if (moto.vendaAtual) {
    if (!moto.vendaAtual.nfSaida) return 'a venda da moto não tem NF de saída'
    if (moto.vendaAtual.nfSaida !== entrada.numero) return `a moto foi vendida em outra NF (${moto.vendaAtual.nfSaida})`
  }
  return null
}

export type EstadoDaMotoMovida = { status: StatusNaEntrada | 'montada'; disponibilidade: 'disponivel' | null }

/**
 * Estado com que a moto movida entra. Moto que volta de venda já foi montada antes da saída: entra
 * montada e disponível, como ao cancelar a venda (vendas/actions.ts). Em transporte fica como está,
 * porque a moto ainda não chegou à loja e a trava de venda não deixa vender.
 */
export function estadoDaMotoMovida(statusDaEntrada: StatusNaEntrada, voltaDeVenda: boolean): EstadoDaMotoMovida {
  if (voltaDeVenda && statusDaEntrada === 'caixa') return { status: 'montada', disponibilidade: 'disponivel' }
  return { status: statusDaEntrada, disponibilidade: null }
}

/**
 * Status ao marcar a chegada. Moto que voltou de venda já foi montada: chega montada, como ao entrar,
 * e não em caixa (decisão do Luis, 08/12). A chegada não ocorre com venda nova, pois venda não se faz em trânsito.
 */
export function statusDaChegada(voltouDeVenda: boolean): 'montada' | 'caixa' {
  return voltouDeVenda ? 'montada' : 'caixa'
}

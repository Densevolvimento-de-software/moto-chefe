/**
 * Moto que já existe na Conta e chega por NF de compra de outro CNPJ do mesmo dono (Cesar,
 * 08/12/2026; ADR-0026). Entra só se a cadeia fiscal fecha: a NF sai do CNPJ que tem a moto hoje
 * e vai para um CNPJ do grupo da loja de destino (o destinatário da nota). A venda vigente só passa
 * se for a própria NF que chega:
 * a venda entre CNPJs do mesmo dono fica no histórico (decisão do Luis, 08/12).
 */
import { soDigitosDoc } from '@/lib/documento'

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

/** Frase da recusa quando a NF não é de CNPJ do grupo da loja de destino (ou o grupo não tem CNPJ). */
export const FRASE_NF_FORA_DO_GRUPO_DE_DESTINO = 'a NF não é de CNPJ do grupo da loja de destino'

/** Motivo para recusar a movimentação, ou null se ela pode entrar. */
export function motivoParaMoverMoto(
  moto: MotoParaMover,
  entrada: EntradaQueChega,
  cnpjsDoGrupoDestino: readonly string[],
): string | null {
  if (moto.arquivada) return 'moto arquivada'
  if (moto.nfEntradaAtual === entrada.numero) return 'a moto já tem entrada com esta NF'
  const destino = soDigitosDoc(entrada.destinatarioCnpj)
  if (!destino || !cnpjsDoGrupoDestino.some(c => soDigitosDoc(c) === destino)) return FRASE_NF_FORA_DO_GRUPO_DE_DESTINO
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

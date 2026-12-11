import { podeDevolver } from '@/lib/notagateway/devolucao'

// Em arquivo próprio, e não em `nfe-propria-actions.ts`: lá o 'use server' só
// deixa exportar função async. A tela e as actions leem a mesma lista, como em
// `pecas/papeis.ts` (uma cópia desalinhada já derrubou a página de Peças).

/** Emite, consulta e cancela NF de saída. aux_adm entra: é quem opera a loja. */
const PAPEIS_NF_SAIDA = ['admin_geral', 'admin_socio', 'aux_adm'] as const

export function podeOperarNfSaida(papel: string): boolean {
  return (PAPEIS_NF_SAIDA as readonly string[]).includes(papel)
}

/** NF de saída numa venda da tela (emitir ou abrir): admin pelo papel; vendedor só nas vendas que a lista dele marca (#535). O servidor confere de novo. */
export function podeNfSaidaNaVenda(papel: string, vendaId: string, vendasComNf: readonly string[]): boolean {
  return podeOperarNfSaida(papel) || vendasComNf.includes(vendaId)
}

/**
 * Botão de emitir NF na venda (#536). Admin pelo papel, como antes. Vendedor só na venda da lista
 * que não tem NF viva da própria Conta: a NF em emissão ainda não preenche o número da venda.
 */
export function podeEmitirNfNaVenda(papel: string, vendaId: string, vendasComNf: readonly string[], vendasComNfViva: readonly string[]): boolean {
  return podeOperarNfSaida(papel) || (vendasComNf.includes(vendaId) && !vendasComNfViva.includes(vendaId))
}

/**
 * Vendedor acompanha a NF da venda quando uma NF de produção viva a trava: o diálogo mostra o bloqueio e a consulta,
 * e a emissão nova segue recusada pelo servidor (#567). `vendasComNf` são as vendas em que o vendedor pode emitir
 * (permissão, liberação e loja), não as com NF; `vendasComNfViva` são as travadas por NF viva. Sem NF viva, quem
 * decide é `podeEmitirNfNaVenda`.
 */
export function podeAcompanharNfNaVenda(
  papel: string,
  vendaId: string,
  vendasComNf: readonly string[],
  vendasComNfViva: readonly string[],
): boolean {
  return !podeOperarNfSaida(papel) && vendasComNf.includes(vendaId) && vendasComNfViva.includes(vendaId)
}

/** Grava a configuração fiscal do grupo (Admin → Notas fiscais): só sócios. */
const PAPEIS_CONFIG_FISCAL = ['admin_geral', 'admin_socio'] as const

export function podeConfigurarFiscal(papel: string): boolean {
  return (PAPEIS_CONFIG_FISCAL as readonly string[]).includes(papel)
}

/**
 * Pede a devolução da NF de saída. É a mesma lista de operar a NF: admin_rede não tem literal aqui porque
 * `usuarioDaRede` troca o papel por admin_socio na sessão, antes de a tela e a action lerem o papel.
 */
export function podeDevolverNf(papel: string): boolean {
  return podeOperarNfSaida(papel)
}

/** Tela e action decidem com esta função: a permissão primeiro, depois a regra da nota (`podeDevolver`). */
export function podeDevolverNota(papel: string, nota: Parameters<typeof podeDevolver>[0], agora: Date): ReturnType<typeof podeDevolver> {
  if (!podeDevolverNf(papel)) return { ok: false, erro: 'Sem permissão para emitir NF de devolução' }
  return podeDevolver(nota, agora)
}

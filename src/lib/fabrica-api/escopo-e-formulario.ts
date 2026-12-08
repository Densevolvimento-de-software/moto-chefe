import { chaveValida, normalizarChave } from './chave'

// Decisões puras da chave da API da fábrica: o campo do cadastro da loja e quem atualiza quais lojas.
// Sem banco de propósito: é aqui que um erro gravaria a chave errada ou varreria a loja de outro.

export const MENSAGEM_CHAVE_INVALIDA = 'Chave da API inválida: começa com mcb_live_ e tem 40 letras e números depois'

export type CampoChave = { acao: 'manter' } | { acao: 'remover' } | { acao: 'gravar'; chave: string }

/** Campo vazio mantém a chave gravada (a tela nunca a recebe); "remover" apaga; senão valida e normaliza. */
export function lerCampoChave(valor: string | null, remover: boolean): CampoChave {
  if (remover) return { acao: 'remover' }
  const chave = normalizarChave(valor ?? '')
  if (!chave) return { acao: 'manter' }
  if (!chaveValida(chave)) throw new Error(MENSAGEM_CHAVE_INVALIDA)
  return { acao: 'gravar', chave }
}

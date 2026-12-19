// Abas da Saúde financeira (#976), na ordem da tela; a 1ª é a padrão. Aba nova entra só aqui (a casca e a página derivam desta lista).
export const ABAS = [
  { id: 'visao-geral', rotulo: 'Visão geral' },
  { id: 'comercial', rotulo: 'Comercial' },
] as const

export type AbaId = (typeof ABAS)[number]['id']

/** A aba do `?aba=` da URL; ausente, repetida ou desconhecida cai na primeira. */
export const abaDaUrl = (v: unknown): AbaId => ABAS.find(a => a.id === v)?.id ?? ABAS[0].id

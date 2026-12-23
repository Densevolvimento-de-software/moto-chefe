// Abas da Saúde financeira (#976), na ordem da tela; a 1ª é a padrão. Aba nova entra aqui e no conteúdo do painel (o tipo `Record<AbaId, ReactNode>` cobra os dois).
export const ABAS = [
  { id: 'visao-geral', rotulo: 'Visão geral' },
  { id: 'comercial', rotulo: 'Comercial' },
  { id: 'simulador', rotulo: 'Simulador' },
] as const

export type AbaId = (typeof ABAS)[number]['id']

/** A aba do `?aba=` da URL; ausente, repetida ou desconhecida cai na primeira. */
export const abaDaUrl = (v: unknown): AbaId => ABAS.find(a => a.id === v)?.id ?? ABAS[0].id

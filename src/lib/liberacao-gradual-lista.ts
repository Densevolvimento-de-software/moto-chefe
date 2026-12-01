// Lista única das Liberações gradual (ADR-0022). A chave fica gravada no banco: renomear uma chave
// perde o estado dela. Tirar uma chave daqui é o passo de remoção (#365).
export const LIBERACOES_GRADUAIS = [
  { chave: 'liberacao_de_teste', nome: 'Liberação de teste' },
] as const

export type ChaveLiberacao = (typeof LIBERACOES_GRADUAIS)[number]['chave']

export const ESTADOS_LIBERACAO = ['desligada', 'escolhidos', 'todos'] as const
export type EstadoLiberacao = (typeof ESTADOS_LIBERACAO)[number]

const NOMES = Object.fromEntries(LIBERACOES_GRADUAIS.map(l => [l.chave, l.nome])) as Record<ChaveLiberacao, string>

export const nomeDaLiberacao = (chave: ChaveLiberacao): string => NOMES[chave]

export function ehChaveDaLista(valor: string): valor is ChaveLiberacao {
  return LIBERACOES_GRADUAIS.some(liberacao => liberacao.chave === valor)
}

export function ehEstado(valor: string): valor is EstadoLiberacao {
  return (ESTADOS_LIBERACAO as readonly string[]).includes(valor)
}

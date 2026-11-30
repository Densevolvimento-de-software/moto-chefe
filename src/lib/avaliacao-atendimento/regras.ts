// Avaliação de atendimento por venda: as 10 perguntas aprovadas pelo Cesar (spec 2026-11-30) e as
// regras puras da resposta. Lista fixa no código de propósito: só aparece em grupo com a avaliação
// ligada; se outra Conta quiser a avaliação, as perguntas passam para o banco por grupo.

export const PERGUNTAS_AVALIACAO = [
  'Fui bem recebido e tratado com atenção',
  'Conhecia bem os modelos e os dados técnicos',
  'Entendeu o que eu precisava',
  'Explicou com clareza a garantia e os serviços do pós-venda',
  'Na entrega técnica, explicou como funciona a moto e os cuidados que ela precisa',
  'Loja limpa, organizada e agradável',
  'Fui atendido sem demora',
  'A moto foi entregue no prazo combinado',
  'A moto foi entregue em perfeito estado',
  'Eu indicaria esta loja para um amigo',
] as const

export type NotasAvaliacao = [number, number, number, number, number, number, number, number, number, number]

export const MAX_COMENTARIO = 1000

/** Abaixo disto o vendedor não vê números do mês: a média seria a nota de um cliente que ele conhece. */
export const MINIMO_PARA_VENDEDOR = 3

export type RespostaValida = { ok: true; notas: NotasAvaliacao; comentario: string | null }

/** Lê o que veio do navegador campo a campo; qualquer outro campo é ignorado. */
export function validarResposta(entrada: unknown): RespostaValida | { ok: false; erro: string } {
  const { notas, comentario } = (entrada && typeof entrada === 'object' ? entrada : {}) as Record<string, unknown>
  if (!Array.isArray(notas) || notas.length !== PERGUNTAS_AVALIACAO.length
    || !notas.every(n => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 5)) {
    return { ok: false, erro: 'Responda as 10 perguntas com uma nota de 1 a 5.' }
  }
  if (comentario !== undefined && comentario !== null && typeof comentario !== 'string') {
    return { ok: false, erro: 'Comentário inválido.' }
  }
  const texto = typeof comentario === 'string' ? comentario.trim() : ''
  if (texto.length > MAX_COMENTARIO) {
    return { ok: false, erro: `O comentário pode ter até ${MAX_COMENTARIO} caracteres.` }
  }
  return { ok: true, notas: [...notas] as NotasAvaliacao, comentario: texto || null }
}

export function mediaDasNotas(notas: readonly number[]): number {
  return notas.reduce((s, n) => s + n, 0) / notas.length
}

export function primeiroNome(nome: string): string {
  return nome.trim().split(/\s+/)[0] ?? ''
}

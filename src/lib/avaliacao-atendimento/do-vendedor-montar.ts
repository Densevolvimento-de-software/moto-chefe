import { MINIMO_PARA_VENDEDOR, PERGUNTAS_AVALIACAO, mediaDasNotas } from './regras'

// O que o vendedor vê das próprias avaliações: só números do mês e o texto dos comentários, sem
// cliente, venda nem data, e nada abaixo de MINIMO_PARA_VENDEDOR (spec, "O que o vendedor vê").

export type MinhaAvaliacao =
  | { ligada: false }
  | { ligada: true; avaliacoes: number; suficiente: false }
  | { ligada: true; avaliacoes: number; suficiente: true; media: number; porItem: number[]; comentarios: string[] }

function embaralharAoAcaso<T>(xs: T[]): T[] {
  const r = [...xs]
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[r[i], r[j]] = [r[j], r[i]]
  }
  return r
}

export function montarMinhaAvaliacao(
  respostas: { notas: number[]; comentario: string | null }[],
  { embaralhar = embaralharAoAcaso }: { embaralhar?: <T>(xs: T[]) => T[] } = {},
): MinhaAvaliacao {
  if (respostas.length < MINIMO_PARA_VENDEDOR) return { ligada: true, avaliacoes: respostas.length, suficiente: false }
  return {
    ligada: true,
    avaliacoes: respostas.length,
    suficiente: true,
    media: mediaDasNotas(respostas.map(r => mediaDasNotas(r.notas))),
    porItem: PERGUNTAS_AVALIACAO.map((_, i) => mediaDasNotas(respostas.map(r => r.notas[i]))),
    comentarios: embaralhar(respostas.flatMap(r => (r.comentario ? [r.comentario] : []))),
  }
}

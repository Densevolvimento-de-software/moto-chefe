import { PASTA_COMPROVANTES_SINAL } from '@/lib/comprovante-sinal'
import { PAGINA, listarTudo, type Armazem, type Objeto } from '@/lib/armazem-listagem'

// O comprovante do sinal entra em demandas.comprovantesSinal quando o sinal é marcado e sai quando a demanda
// fecha (baixa, venda, reserva convertida ou cancelada) ou o sinal é desmarcado. O arquivo fica no bucket sem
// referência; o mesmo vale para upload cuja gravação falhou. Este módulo apaga o órfão com mais de 1 hora.
export const IDADE_MINIMA_ORFAO_MS = 60 * 60 * 1000

const RAIZ = PASTA_COMPROVANTES_SINAL.replace(/\/$/, '')

/**
 * Percorre só `demandas/<grupo>/` (o bucket também guarda `caixa/...`, que nunca é tocado).
 * `referenciados` devolve, dentre os caminhos recebidos (lotes de 100), os que alguma demanda usa.
 * Lista tudo antes de apagar: apagar no meio da paginação desloca o offset.
 */
export async function apagarComprovantesSinalOrfaos(
  a: Armazem,
  referenciados: (caminhos: string[]) => Promise<Set<string>>,
  agora: Date,
): Promise<{ apagados: number; falhas: number }> {
  const limite = agora.getTime() - IDADE_MINIMA_ORFAO_MS
  const candidatos: string[] = []
  let falhas = 0
  let grupos: Objeto[]
  try {
    grupos = await listarTudo(a, RAIZ)
  } catch {
    return { apagados: 0, falhas: 1 }
  }
  // Na pasta, id null é subpasta (grupo). Grupo que falhou não impede os outros; a falha volta contada.
  for (const grupo of grupos.filter(o => o.id === null)) {
    try {
      for (const o of await listarTudo(a, `${RAIZ}/${grupo.name}`)) {
        if (o.created_at && Date.parse(o.created_at) < limite) candidatos.push(`${RAIZ}/${grupo.name}/${o.name}`)
      }
    } catch {
      falhas++
    }
  }
  const orfaos: string[] = []
  for (let i = 0; i < candidatos.length; i += PAGINA) {
    const lote = candidatos.slice(i, i + PAGINA)
    try {
      const usados = await referenciados(lote)
      orfaos.push(...lote.filter(c => !usados.has(c)))
    } catch {
      // Sem saber o que é referenciado, o lote inteiro fica: apagar no escuro perderia comprovante de demanda.
      falhas++
    }
  }
  let apagados = 0
  for (let i = 0; i < orfaos.length; i += PAGINA) {
    const lote = orfaos.slice(i, i + PAGINA)
    try {
      await a.remover(lote)
      apagados += lote.length
    } catch {
      falhas++
    }
  }
  return { apagados, falhas }
}

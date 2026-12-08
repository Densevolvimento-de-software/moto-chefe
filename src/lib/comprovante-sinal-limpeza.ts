import { PASTA_COMPROVANTES_SINAL } from '@/lib/comprovante-sinal'
import { PAGINA, listarTudo, type Armazem } from '@/lib/armazem-listagem'

// O comprovante do sinal nasce no upload e só entra em demandas.comprovantesSinal ao fechar a demanda.
// Arquivo de upload abandonado fica sem referência: este módulo apaga o que passou de 1 hora.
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
  let grupos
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
    const usados = await referenciados(lote)
    orfaos.push(...lote.filter(c => !usados.has(c)))
  }
  for (let i = 0; i < orfaos.length; i += PAGINA) await a.remover(orfaos.slice(i, i + PAGINA))
  return { apagados: orfaos.length, falhas }
}

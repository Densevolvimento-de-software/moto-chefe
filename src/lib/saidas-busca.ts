import { normalizar } from '@/lib/texto'

// Filtro da lista de saídas do banco (Despesas, aba Importar do Banco): status e busca. Roda só sobre a lista que o
// servidor já recortou por grupo e período (buscarSaidasDoBanco): nunca alcança saída fora dela. Regra pura.

export type StatusFiltro = 'todas' | 'lancadas' | 'pendentes'

export type SaidaFiltravel = {
  despesaId: string | null
  favorecidoNome: string | null
  descricao: string | null
  observacao: string | null
  categoria: string | null
}

/** Saídas no status escolhido que casam com a busca (trecho, sem acento e sem caixa) no favorecido, na descrição do extrato, na observação ou na categoria. */
export function filtrarSaidas<T extends SaidaFiltravel>(saidas: T[], status: StatusFiltro, busca: string): T[] {
  const q = normalizar(busca)
  return saidas.filter(s => {
    if (status === 'lancadas' && !s.despesaId) return false
    if (status === 'pendentes' && s.despesaId) return false
    return !q || normalizar([s.favorecidoNome, s.descricao, s.observacao, s.categoria].join(' ')).includes(q)
  })
}

import { addDias, diffDias } from '@/lib/calendario'
import { hojeBrt, inicioDoDiaBrt } from '@/lib/data-venda'
import { DIAS_VALIDADE_ORCAMENTO_PECAS } from '@/lib/orcamento-pecas'

// O prazo conta por dia de Brasília da última alteração, não por hora: o orçamento fica até o fim do dia
// "alteração + 7 dias" (0 = "some hoje") e some na virada. `hoje` entra por parâmetro.

/** Dias que faltam para sumir; 0 é o último dia; negativo já passou do prazo. */
export const diasParaSumir = (alteradoEm: Date, hoje: string): number =>
  DIAS_VALIDADE_ORCAMENTO_PECAS - diffDias(hojeBrt(alteradoEm), hoje)

export const estaVigente = (alteradoEm: Date, hoje: string): boolean => diasParaSumir(alteradoEm, hoje) >= 0

/** Menor `alterado_em` ainda vigente: serve de filtro na consulta (lista, reabrir) e na limpeza. */
export const inicioDaVigencia = (hoje: string): Date => inicioDoDiaBrt(addDias(hoje, -DIAS_VALIDADE_ORCAMENTO_PECAS))

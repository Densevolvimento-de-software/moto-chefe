import { listarMotos } from '@/lib/queries/motos'
import type { filtrosDoShowroom } from '@/lib/showroom-filtros'

// Lista do Showroom, a mesma na tela (/estoque) e na impressão (#512): os filtros da URL dentro da Conta do grupo
// ativo, e o grupo liberado do usuário (ADR-0019) no where. Quem chama já tem a Conta e os filtros.
export function listarMotosDoShowroom(
  filtros: ReturnType<typeof filtrosDoShowroom>,
  contaId: string,
  grupoLiberado: string | null | undefined,
) {
  return listarMotos({ ...filtros, contaId, grupoLiberado: grupoLiberado ?? null })
}

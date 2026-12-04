import { inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { motos } from '@/lib/db/schema'
import { lojasDoEscopo } from '@/lib/conta'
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

// Cores do filtro da lista: as da Conta e do grupo liberado, o mesmo escopo de motos da lista ao lado
// (listarMotos). Sem o escopo, a cor de outra Conta aparece no filtro.
export async function listarCoresDoShowroom(contaId: string, grupoLiberado: string | null | undefined): Promise<string[]> {
  const rows = await db.selectDistinct({ cor: motos.cor }).from(motos)
    .where(inArray(motos.lojaId, lojasDoEscopo({ contaId, grupoLiberado: grupoLiberado ?? null })))
    .orderBy(motos.cor)
  return rows.map(r => r.cor)
}

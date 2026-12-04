import { and, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { motos } from '@/lib/db/schema'
import { contaDoGrupoAtivo } from '@/lib/grupo'
import { lojasDoEscopo } from '@/lib/conta'
import { listarMotos } from '@/lib/queries/motos'
import { filtrosDoShowroom, type ParamsShowroom } from '@/lib/showroom-filtros'
import { lojasDaTelaDoShowroom } from '@/lib/showroom-lojas'
import { listaDoParametro } from '@/lib/vendas-relatorio'

// Lista do Showroom, a mesma na tela (/estoque) e na impressão (#512): os filtros da URL dentro da Conta do grupo
// ativo, e o grupo liberado do usuário (ADR-0019) no where. Quem chama já tem a Conta e os filtros.
export function listarMotosDoShowroom(
  filtros: ReturnType<typeof filtrosDoShowroom>,
  contaId: string,
  grupoLiberado: string | null | undefined,
) {
  return listarMotos({ ...filtros, contaId, grupoLiberado: grupoLiberado ?? null })
}

type Quem = Parameters<typeof filtrosDoShowroom>[1] & { grupoLiberado?: string | null }

// Filtros da URL e lista do Showroom: a composição que a tela, a impressão e os testes compartilham (#463, #512).
// Tela e Conta vêm de quem chama, que já as tem (a página tem timeouts próprios).
export async function montarListaDoShowroom(quem: Quem, params: ParamsShowroom, tela: Parameters<typeof filtrosDoShowroom>[2], contaId: string) {
  const filtros = filtrosDoShowroom(params, quem, tela)
  const lista = await listarMotosDoShowroom(filtros, contaId, quem.grupoLiberado)
  return { filtros, lista }
}

// Tela, filtros e lista para a impressão e os testes: as lojas da tela e a Conta do grupo ativo saem daqui.
export async function montarShowroom(usuario: Quem & Parameters<typeof lojasDaTelaDoShowroom>[0] & Parameters<typeof contaDoGrupoAtivo>[0], params: ParamsShowroom) {
  const [tela, contaId] = await Promise.all([
    lojasDaTelaDoShowroom(usuario, listaDoParametro(params.loja)),
    contaDoGrupoAtivo(usuario),
  ])
  return { tela, ...(await montarListaDoShowroom(usuario, params, tela, contaId)) }
}

// Cores do filtro da lista: as motos da Conta e do grupo liberado, nas lojas que a tela mostra (o escopo da
// tela, não a escolha do filtro). Sem a Conta no SQL, a cor de outra Conta aparece; sem o escopo, a de outro grupo.
export async function listarCoresDoShowroom(
  contaId: string,
  grupoLiberado: string | null | undefined,
  lojaIdsDaTela: string[],
): Promise<string[]> {
  if (lojaIdsDaTela.length === 0) return []
  const rows = await db.selectDistinct({ cor: motos.cor }).from(motos)
    .where(and(
      inArray(motos.lojaId, lojasDoEscopo({ contaId, grupoLiberado: grupoLiberado ?? null })),
      inArray(motos.lojaId, lojaIdsDaTela),
    ))
    .orderBy(motos.cor)
  return rows.map(r => r.cor)
}

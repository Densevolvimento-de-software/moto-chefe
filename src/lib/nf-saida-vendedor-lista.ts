import { temPermissaoDeNfSaida, vendasComNfDoVendedor } from '@/lib/nf-saida-vendedor'
import { db } from '@/lib/db'
import { notasFiscaisSaida } from '@/lib/db/schema'
import { condicoesDeNfVivaDeProducao, notaDaConta } from '@/lib/notagateway/nf-viva'
import { and, inArray } from 'drizzle-orm'

type UsuarioDaLista = { papel: string; emiteNfSaida: boolean; lojaId: string | null }
type VendaDaLista = { id: string; lojaId: string }

/**
 * Ids das vendas da lista com NF viva de produção da Conta do usuário (#536). Uma consulta para a
 * lista inteira. Quem não é vendedor com a permissão não consulta nada.
 */
export async function vendasComNfVivaDoUsuario(usuario: UsuarioDaLista & { contaId: string | null }, vendas: VendaDaLista[]): Promise<string[]> {
  if (!temPermissaoDeNfSaida(usuario) || vendas.length === 0 || !usuario.contaId) return []
  const linhas = await db.select({ vendaId: notasFiscaisSaida.vendaId }).from(notasFiscaisSaida).where(and(
    inArray(notasFiscaisSaida.vendaId, vendas.map(v => v.id)),
    notaDaConta(usuario.contaId),
    ...condicoesDeNfVivaDeProducao(),
  ))
  return [...new Set(linhas.map(l => l.vendaId).filter((id): id is string => id !== null))]
}

/** Ids das vendas da lista em que o vendedor com a permissão vê e emite a NF (#535). Quem não é vendedor com a permissão recebe lista vazia. */
export function vendasComNfDoUsuario(usuario: UsuarioDaLista, vendas: VendaDaLista[]): string[] {
  return [...vendasComNfDoVendedor({
    papel: usuario.papel,
    emiteNfSaida: usuario.emiteNfSaida,
    lojaDoUsuario: usuario.lojaId,
    vendas,
  })]
}

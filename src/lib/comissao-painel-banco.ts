// Leitura das regras de comissão de um vendedor para o painel (#512). Quem chama passa o id do usuário logado,
// nunca o de um pedido: o painel só mostra a regra de quem está vendo.
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { folhaRegrasComissao } from '@/lib/db/schema'
import type { RegraFolha } from '@/lib/folha'
import { colunasDaRegraFolha } from '@/lib/queries/folha'

type Leitor = Pick<typeof db, 'select'>

export async function regrasDeComissaoDoUsuario(usuarioId: string, exec: Leitor = db): Promise<RegraFolha[]> {
  return exec
    .select(colunasDaRegraFolha)
    .from(folhaRegrasComissao)
    .where(and(eq(folhaRegrasComissao.usuarioId, usuarioId), eq(folhaRegrasComissao.tipo, 'comissao')))
}

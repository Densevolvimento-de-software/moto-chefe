// Leitura das regras de comissão de um vendedor para o painel (#512). Quem chama passa o id do usuário logado,
// nunca o de um pedido: o painel só mostra a regra de quem está vendo.
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { folhaRegrasComissao } from '@/lib/db/schema'
import type { RegraFolha } from '@/lib/folha'

type Leitor = Pick<typeof db, 'select'>

export async function regrasDeComissaoDoUsuario(usuarioId: string, exec: Leitor = db): Promise<RegraFolha[]> {
  return exec
    .select({
      id: folhaRegrasComissao.id,
      usuarioId: folhaRegrasComissao.usuarioId,
      tipo: folhaRegrasComissao.tipo,
      base: folhaRegrasComissao.base,
      percentual: folhaRegrasComissao.percentual,
      vigenciaInicio: folhaRegrasComissao.vigenciaInicio,
      vigenciaFim: folhaRegrasComissao.vigenciaFim,
      descricao: folhaRegrasComissao.descricao,
    })
    .from(folhaRegrasComissao)
    .where(and(eq(folhaRegrasComissao.usuarioId, usuarioId), eq(folhaRegrasComissao.tipo, 'comissao')))
}

import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { avaliacoesAtendimento, lojas, vendas } from '@/lib/db/schema'
import { MES_VALIDO, avaliacaoLigadaNoGrupo } from './relatorio'
import { montarMinhaAvaliacao, type MinhaAvaliacao } from './do-vendedor-montar'

/**
 * Avaliações das vendas do próprio usuário no mês (data da venda em Brasília), nas lojas do grupo
 * ativo (`grupoId` resolvido pela página com getGrupoAtivo). A consulta seleciona só notas e
 * comentário: cliente, venda, data e código nem saem do banco.
 */
export async function minhaAvaliacao(
  usuarioId: string, grupoId: string, mes: string, exec: Pick<typeof db, 'select'> = db,
): Promise<MinhaAvaliacao> {
  if (!(await avaliacaoLigadaNoGrupo(grupoId, exec))) return { ligada: false }
  if (!MES_VALIDO.test(mes)) return montarMinhaAvaliacao([])
  const av = avaliacoesAtendimento
  const rows = await exec.select({
    n1: av.nota1, n2: av.nota2, n3: av.nota3, n4: av.nota4, n5: av.nota5,
    n6: av.nota6, n7: av.nota7, n8: av.nota8, n9: av.nota9, n10: av.nota10,
    comentario: av.comentario,
  })
    .from(av)
    .innerJoin(vendas, eq(vendas.id, av.vendaId))
    .innerJoin(lojas, eq(lojas.id, vendas.lojaId))
    .where(and(
      eq(vendas.vendedorId, usuarioId),
      eq(lojas.grupoId, grupoId),
      isNotNull(av.respondidaEm),
      sql`to_char(${vendas.dataVenda} at time zone 'America/Sao_Paulo', 'YYYY-MM') = ${mes}`,
    ))
  return montarMinhaAvaliacao(rows.map(r => ({
    notas: [r.n1, r.n2, r.n3, r.n4, r.n5, r.n6, r.n7, r.n8, r.n9, r.n10] as number[],
    comentario: r.comentario,
  })))
}

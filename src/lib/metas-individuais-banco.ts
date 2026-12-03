// Casca das metas individuais (#442): lê e grava pelo banco. A regra está em metas-individuais.ts. Quem chama (a
// action) já conferiu login, papel e a opção do grupo; o grupo chega aqui já validado pelo servidor.
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { metasIndividuais } from '@/lib/db/schema'
import { listarUsuariosDoGrupo } from '@/lib/usuarios-do-grupo'
import { liquidoDoVendedorNoMes } from '@/lib/queries/metas'
import { montarLinhasDoMes, type LinhaDaMeta, type PedidoDeMeta } from '@/lib/metas-individuais'

// A chave é (usuário, grupo, ano, mês): a gravação só alcança a linha deste grupo, nunca a de outro.
export async function gravarMetaIndividual(grupoId: string, autorId: string, pedido: PedidoDeMeta): Promise<void> {
  if (pedido.valor === null) {
    await db.delete(metasIndividuais).where(and(
      eq(metasIndividuais.grupoId, grupoId),
      eq(metasIndividuais.usuarioId, pedido.usuarioId),
      eq(metasIndividuais.ano, pedido.ano),
      eq(metasIndividuais.mes, pedido.mes),
    ))
    return
  }
  await db.insert(metasIndividuais)
    .values({
      grupoId, usuarioId: pedido.usuarioId, ano: pedido.ano, mes: pedido.mes,
      valorMeta: String(pedido.valor), atualizadoPor: autorId,
    })
    .onConflictDoUpdate({
      target: [metasIndividuais.usuarioId, metasIndividuais.grupoId, metasIndividuais.ano, metasIndividuais.mes],
      set: { valorMeta: String(pedido.valor), atualizadoPor: autorId, atualizadoEm: new Date() },
    })
}

async function metasDoMesDoGrupo(grupoId: string, ano: number, mes: number): Promise<Map<string, number>> {
  const linhas = await db
    .select({ usuarioId: metasIndividuais.usuarioId, valor: metasIndividuais.valorMeta })
    .from(metasIndividuais)
    .where(and(eq(metasIndividuais.grupoId, grupoId), eq(metasIndividuais.ano, ano), eq(metasIndividuais.mes, mes)))
  return new Map(linhas.map(l => [l.usuarioId, Number(l.valor)]))
}

/** O usuário é vendedor do grupo agora (mesma lista da tela): quem saiu do grupo ou é de outra Conta, não. */
export async function ehVendedorDoGrupo(grupoId: string, usuarioId: string): Promise<boolean> {
  const vendedores = await listarUsuariosDoGrupo(grupoId, { papeis: ['vendedor'] })
  return vendedores.some(v => v.id === usuarioId)
}

/** Uma linha por vendedor do grupo: meta do mês (ou null) e já vendido líquido. Quem deixou o grupo não aparece. */
export async function linhasDoMesDoGrupo(grupoId: string, ano: number, mes: number): Promise<LinhaDaMeta[]> {
  const [vendedores, metas, vendidos] = await Promise.all([
    listarUsuariosDoGrupo(grupoId, { papeis: ['vendedor'] }),
    metasDoMesDoGrupo(grupoId, ano, mes),
    liquidoDoVendedorNoMes(grupoId, ano, mes),
  ])
  return montarLinhasDoMes(vendedores, metas, vendidos)
}

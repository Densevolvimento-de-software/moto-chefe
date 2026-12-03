// Casca das metas individuais (#442): lê e grava pelo banco. A regra está em metas-individuais.ts. Quem chama (a
// action) já conferiu login, papel e a opção do grupo; o grupo chega aqui já validado pelo servidor.
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { metasIndividuais } from '@/lib/db/schema'
import { listarUsuariosDoGrupo } from '@/lib/usuarios-do-grupo'
import { vendidoDoVendedorNoMes } from '@/lib/queries/metas'
import { montarLinhasDoMes, type LinhaDaMeta, type PedidoDeMeta } from '@/lib/metas-individuais'

type Escritor = Pick<typeof db, 'insert' | 'delete'>

// A chave é (usuário, grupo, ano, mês): a gravação só alcança a linha deste grupo, nunca a de outro.
export async function gravarMetaIndividual(grupoId: string, autorId: string, pedido: PedidoDeMeta, exec: Escritor = db): Promise<void> {
  if (pedido.valor === null) {
    await exec.delete(metasIndividuais).where(and(
      eq(metasIndividuais.grupoId, grupoId),
      eq(metasIndividuais.usuarioId, pedido.usuarioId),
      eq(metasIndividuais.ano, pedido.ano),
      eq(metasIndividuais.mes, pedido.mes),
    ))
    return
  }
  await exec.insert(metasIndividuais)
    .values({
      grupoId, usuarioId: pedido.usuarioId, ano: pedido.ano, mes: pedido.mes,
      valorMeta: String(pedido.valor), atualizadoPor: autorId,
    })
    .onConflictDoUpdate({
      target: [metasIndividuais.usuarioId, metasIndividuais.grupoId, metasIndividuais.ano, metasIndividuais.mes],
      set: { valorMeta: String(pedido.valor), atualizadoPor: autorId, atualizadoEm: new Date() },
    })
}

/** Um mês inteiro da tela numa transação: se uma linha falhar, nenhuma grava (#443). */
export async function gravarLoteDeMetas(grupoId: string, autorId: string, pedidos: PedidoDeMeta[]): Promise<void> {
  await db.transaction(async tx => {
    for (const pedido of pedidos) await gravarMetaIndividual(grupoId, autorId, pedido, tx)
  })
}

/** Ids dos vendedores do grupo agora (a lista da tela): quem saiu do grupo ou é de outra Conta não aparece. */
export async function idsDosVendedoresDoGrupo(grupoId: string): Promise<string[]> {
  return (await listarUsuariosDoGrupo(grupoId, { papeis: ['vendedor'] })).map(v => v.id)
}

async function metasDoMesDoGrupo(grupoId: string, ano: number, mes: number, usuarioId?: string): Promise<Map<string, number>> {
  const linhas = await db
    .select({ usuarioId: metasIndividuais.usuarioId, valor: metasIndividuais.valorMeta })
    .from(metasIndividuais)
    .where(and(
      eq(metasIndividuais.grupoId, grupoId), eq(metasIndividuais.ano, ano), eq(metasIndividuais.mes, mes),
      usuarioId ? eq(metasIndividuais.usuarioId, usuarioId) : undefined,
    ))
  return new Map(linhas.map(l => [l.usuarioId, Number(l.valor)]))
}

/** O usuário é vendedor do grupo agora (mesma lista da tela, filtrada pelo id no banco): quem saiu do grupo ou é de outra Conta, não. */
export async function ehVendedorDoGrupo(grupoId: string, usuarioId: string): Promise<boolean> {
  const vendedores = await listarUsuariosDoGrupo(grupoId, { papeis: ['vendedor'], usuarioId })
  return vendedores.length > 0
}

/** A linha do próprio vendedor no mês. Meta e venda saem do banco já filtrados por ele: nada dos colegas é lido. */
export async function linhaDoVendedorNoMes(grupoId: string, usuarioId: string, ano: number, mes: number): Promise<LinhaDaMeta | null> {
  const vendedores = await listarUsuariosDoGrupo(grupoId, { papeis: ['vendedor'], usuarioId })
  if (!vendedores.length) return null
  const [metas, vendidos] = await Promise.all([
    metasDoMesDoGrupo(grupoId, ano, mes, usuarioId),
    vendidoDoVendedorNoMes(grupoId, ano, mes, usuarioId),
  ])
  return montarLinhasDoMes(vendedores, metas, vendidos)[0]
}

/** Uma linha por vendedor do grupo: meta do mês (ou null) e já vendido (valor cheio). Quem deixou o grupo não aparece. */
export async function linhasDoMesDoGrupo(grupoId: string, ano: number, mes: number): Promise<LinhaDaMeta[]> {
  const [vendedores, metas, vendidos] = await Promise.all([
    listarUsuariosDoGrupo(grupoId, { papeis: ['vendedor'] }),
    metasDoMesDoGrupo(grupoId, ano, mes),
    vendidoDoVendedorNoMes(grupoId, ano, mes),
  ])
  return montarLinhasDoMes(vendedores, metas, vendidos)
}

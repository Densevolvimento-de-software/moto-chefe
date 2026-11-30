import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { avaliacoesAtendimento, grupos, lojas, usuarios, vendas } from '@/lib/db/schema'
import { podeVerGrupo } from '@/lib/acesso-grupo'
import { grupoIdDaPropriaLoja } from '@/lib/grupo'
import { registrarAcao, type Origem } from '@/lib/log-acoes'
import { agregarRelatorio, type LinhaRelatorio, type RelatorioAvaliacoes } from './relatorio-agregar'

type Exec = Pick<typeof db, 'select' | 'update' | 'insert' | 'delete'>

/**
 * Lojas que o relatório pode ler: as do grupo ativo (resolvido no servidor por getGrupoAtivo, com a
 * Conta conferida), e para o aux_adm só a própria. A consulta ainda prende cada loja ao grupo.
 */
export type EscopoRelatorio = { grupoId: string; lojaIds: string[]; usuarioId: string }

export const MES_VALIDO = /^\d{4}-(0[1-9]|1[0-2])$/

export async function linhasDoRelatorio(
  escopo: EscopoRelatorio, filtro: { mes: string; lojaId?: string }, exec: Exec = db,
): Promise<LinhaRelatorio[]> {
  if (!MES_VALIDO.test(filtro.mes)) return []
  const lojaIds = filtro.lojaId ? escopo.lojaIds.filter(id => id === filtro.lojaId) : escopo.lojaIds
  if (!lojaIds.length) return []
  const av = avaliacoesAtendimento
  const rows = await exec.select({
    vendaId: vendas.id, numero: vendas.numero, dataVenda: vendas.dataVenda, cliente: vendas.clienteNome,
    vendedorId: vendas.vendedorId, vendedor: usuarios.nome, lojaId: lojas.id, loja: lojas.nome,
    avaliacaoId: av.id, respondidaEm: av.respondidaEm, comentario: av.comentario,
    n1: av.nota1, n2: av.nota2, n3: av.nota3, n4: av.nota4, n5: av.nota5,
    n6: av.nota6, n7: av.nota7, n8: av.nota8, n9: av.nota9, n10: av.nota10,
  })
    .from(vendas)
    .innerJoin(lojas, eq(lojas.id, vendas.lojaId))
    .innerJoin(usuarios, eq(usuarios.id, vendas.vendedorId))
    .leftJoin(av, eq(av.vendaId, vendas.id))
    .where(and(
      eq(lojas.grupoId, escopo.grupoId),
      inArray(vendas.lojaId, lojaIds),
      // Mês da venda no calendário de Brasília (spec: a resposta tardia entra no mês da venda).
      sql`to_char(${vendas.dataVenda} at time zone 'America/Sao_Paulo', 'YYYY-MM') = ${filtro.mes}`,
    ))
  return rows.map(r => ({
    vendaId: r.vendaId, numero: r.numero, dataVenda: r.dataVenda.toISOString(), cliente: r.cliente,
    vendedorId: r.vendedorId, vendedor: r.vendedor, lojaId: r.lojaId, loja: r.loja,
    link: r.avaliacaoId !== null,
    notas: r.respondidaEm ? [r.n1, r.n2, r.n3, r.n4, r.n5, r.n6, r.n7, r.n8, r.n9, r.n10] as number[] : null,
    comentario: r.respondidaEm ? r.comentario : null,
  }))
}

export async function relatorioAvaliacoes(
  escopo: EscopoRelatorio, filtro: { mes: string; lojaId?: string }, exec: Exec = db,
): Promise<RelatorioAvaliacoes> {
  return agregarRelatorio(await linhasDoRelatorio(escopo, filtro, exec), escopo.usuarioId)
}

export async function avaliacaoLigadaNoGrupo(grupoId: string, exec: Pick<typeof db, 'select'> = db): Promise<boolean> {
  const [g] = await exec.select({ ligada: grupos.avaliacaoAtendimentoAtiva }).from(grupos).where(eq(grupos.id, grupoId)).limit(1)
  return g?.ligada ?? false
}

type UsuarioSocio = {
  id: string; papel: string; lojaId: string | null; contaId: string | null
  gruposAcesso?: readonly string[] | null
}

/** Liga ou desliga a avaliação num grupo que o sócio vê. Só admin_geral e admin_socio. */
export async function ligarAvaliacaoAtendimento(
  usuario: UsuarioSocio, grupoId: string, ligada: boolean, origem: Origem, exec: Exec = db,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const recusa = { ok: false as const, erro: 'Sem permissão.' }
  if (usuario.papel !== 'admin_geral' && usuario.papel !== 'admin_socio') return recusa
  const [g] = await exec.select({ id: grupos.id, contaId: grupos.contaId }).from(grupos).where(eq(grupos.id, grupoId)).limit(1)
  if (!g) return recusa
  const propria = await grupoIdDaPropriaLoja(usuario.lojaId, exec)
  const ve = podeVerGrupo(
    { papel: usuario.papel, gruposAcesso: usuario.gruposAcesso ? [...usuario.gruposAcesso] : null, contaId: usuario.contaId },
    propria, g,
  )
  if (!ve) return recusa
  await exec.update(grupos).set({ avaliacaoAtendimentoAtiva: ligada === true }).where(eq(grupos.id, g.id))
  await registrarAcao({
    tipo: 'avaliacao_atendimento_ligada', usuarioId: usuario.id, contaId: g.contaId, grupoId: g.id,
    detalhe: { ligada: ligada === true }, ...origem,
  }, exec)
  return { ok: true }
}

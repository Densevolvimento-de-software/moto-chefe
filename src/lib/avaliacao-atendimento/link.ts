import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { avaliacoesAtendimento, grupos, lojas, usuarios, vendas } from '@/lib/db/schema'
import { podeEditarVendaDaLoja } from '@/lib/acesso-registro'
import { vendasDoEscopo } from '@/lib/venda-do-usuario'
import { registrarAcao, type Origem } from '@/lib/log-acoes'
import { urlBase } from '@/lib/assinatura/url'
import { gerarCodigoAvaliacao } from '@/lib/token-publico'
import { ehUuid } from '@/lib/uuid'
import { mediaDasNotas, type NotasAvaliacao } from './regras'

type Exec = Pick<typeof db, 'select' | 'insert' | 'delete'>

/** Quem pode gerar e ver: admin_geral, admin_socio (e a persona do admin_rede) e aux_adm da loja. */
export type UsuarioGestor = Parameters<typeof podeEditarVendaDaLoja>[0] & { id: string }

export type EstadoAvaliacao =
  | { estado: 'sem_link' }
  | { estado: 'pendente'; link: string; geradoPor: string; geradoEm: string }
  | { estado: 'respondida'; respondidaEm: string; media: number; notas: NotasAvaliacao; comentario: string | null }

const NAO_ENCONTRADA = 'Venda não encontrada.'

export function linkDaAvaliacao(codigo: string): string {
  return `${urlBase()}/avaliacao/${codigo}`
}

/**
 * A venda, se o usuário pode mexer na avaliação dela; senão null, igual para todo motivo (outra
 * Conta, inexistente, sem papel, outra loja, grupo desligado e, principalmente, ser o vendedor da
 * venda: quem vendeu nunca vê o link nem o resultado da própria venda).
 */
async function vendaParaGestor(usuario: UsuarioGestor, vendaId: string, exec: Exec) {
  if (!ehUuid(vendaId)) return null
  const daConta = vendasDoEscopo(usuario)
  if (daConta === null) return null
  const [v] = await exec.select({
    id: vendas.id, lojaId: vendas.lojaId, vendedorId: vendas.vendedorId,
    grupoId: lojas.grupoId, contaId: grupos.contaId, ligada: grupos.avaliacaoAtendimentoAtiva,
  })
    .from(vendas)
    .innerJoin(lojas, eq(lojas.id, vendas.lojaId))
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(and(eq(vendas.id, vendaId), daConta))
    .limit(1)
  if (!v || !v.ligada || v.vendedorId === usuario.id) return null
  if (!(await podeEditarVendaDaLoja(usuario, v.lojaId, exec))) return null
  return v
}

/** Mesma regra do servidor, para a tela decidir se mostra a aba (review.md: tela e servidor pela mesma função). */
export async function podeVerAvaliacaoDaVenda(usuario: UsuarioGestor, vendaId: string, exec: Exec = db): Promise<boolean> {
  return (await vendaParaGestor(usuario, vendaId, exec)) !== null
}

export async function avaliacaoDaVendaParaGestor(
  usuario: UsuarioGestor, vendaId: string, exec: Exec = db,
): Promise<EstadoAvaliacao | null> {
  const venda = await vendaParaGestor(usuario, vendaId, exec)
  if (!venda) return null
  const [a] = await exec.select({ av: avaliacoesAtendimento, geradoPor: usuarios.nome })
    .from(avaliacoesAtendimento)
    .innerJoin(usuarios, eq(usuarios.id, avaliacoesAtendimento.geradoPor))
    .where(eq(avaliacoesAtendimento.vendaId, venda.id))
    .limit(1)
  if (!a) return { estado: 'sem_link' }
  const { av } = a
  if (!av.respondidaEm) {
    return { estado: 'pendente', link: linkDaAvaliacao(av.codigo), geradoPor: a.geradoPor, geradoEm: av.geradoEm.toISOString() }
  }
  const notas = [av.nota1, av.nota2, av.nota3, av.nota4, av.nota5, av.nota6, av.nota7, av.nota8, av.nota9, av.nota10] as NotasAvaliacao
  return { estado: 'respondida', respondidaEm: av.respondidaEm.toISOString(), media: mediaDasNotas(notas), notas, comentario: av.comentario }
}

export async function gerarLinkAvaliacao(
  usuario: UsuarioGestor, vendaId: string, origem: Origem, exec: Exec = db,
): Promise<{ ok: true; link: string } | { ok: false; erro: string }> {
  const venda = await vendaParaGestor(usuario, vendaId, exec)
  if (!venda) return { ok: false, erro: NAO_ENCONTRADA }
  const criadas = await exec.insert(avaliacoesAtendimento).values({
    grupoId: venda.grupoId,
    lojaId: venda.lojaId,
    vendaId: venda.id,
    codigo: gerarCodigoAvaliacao(),
    geradoPor: usuario.id,
  }).onConflictDoNothing({ target: avaliacoesAtendimento.vendaId }).returning({ codigo: avaliacoesAtendimento.codigo })
  if (criadas.length) {
    await registrarAcao({
      tipo: 'avaliacao_link_gerado', usuarioId: usuario.id, contaId: venda.contaId, grupoId: venda.grupoId,
      detalhe: { vendaId: venda.id }, ...origem,
    }, exec)
  }
  const [a] = criadas.length ? criadas : await exec.select({ codigo: avaliacoesAtendimento.codigo })
    .from(avaliacoesAtendimento).where(eq(avaliacoesAtendimento.vendaId, venda.id)).limit(1)
  return { ok: true, link: linkDaAvaliacao(a.codigo) }
}

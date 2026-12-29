'use server'
import { and, desc, eq, like, sql } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { db, execRows } from '@/lib/db'
import { grupos, mensalidadeConfig, mensalidades, mensalidadeWebhookEventos } from '@/lib/db/schema'
import { getUsuarioLogado } from '@/lib/auth'
import { hojeBrt } from '@/lib/data-venda'
import { buscarPagamentos, consultarPagamento } from '@/lib/mercadopago/cliente'
import { aplicarBaixa } from '@/lib/mensalidade/baixa'
import { INICIO_RECUSA_POR_VALOR } from '@/lib/mercadopago/webhook'
import { lojasBloqueadas, valorAtualizado } from '@/lib/mensalidade/regras'
import { lojaQuePaga } from '@/lib/mensalidade/regime'

async function assertAdmin() {
  const u = await getUsuarioLogado()
  if (u.papel !== 'admin_geral') throw new Error('Acesso restrito ao Admin Geral')
  return u
}

export async function listarMensalidadesAction() {
  await assertAdmin()
  const hoje = hojeBrt()
  const gruposLinhas = await execRows(sql`
    select g.id, g.nome, coalesce(c.isento, false) as isento, g.primeiro_acesso_em::text as primeiro_acesso_em
    from grupos g
    left join mensalidade_config c on c.grupo_id = g.id
    where g.ativo
    order by g.nome
  `) as { id: string; nome: string; isento: boolean; primeiro_acesso_em: string | null }[]
  // As lojas em consulta à parte: a ficha é única por loja (índice), então o join não a repete, e o grupo não multiplica por loja.
  const lojasLinhas = await execRows(sql`
    select l.id, l.grupo_id, l.nome, l.tipo, l.ativa, ${lojaQuePaga} as paga, a.valor_mensal::text as valor_mensal, a.id is not null as tem_ficha
    from lojas l
    join grupos g on g.id = l.grupo_id and g.ativo
    left join adesoes_mova a on a.loja_id = l.id
    order by ${lojaQuePaga} desc, l.nome
  `) as { id: string; grupo_id: string; nome: string; tipo: string; ativa: boolean; paga: boolean; valor_mensal: string | null; tem_ficha: boolean }[]
  const abertas = await db.select({
    id: mensalidades.id, grupoId: mensalidades.grupoId, lojaId: mensalidades.lojaId, tipo: mensalidades.tipo, competencia: mensalidades.competencia,
    valor: mensalidades.valor, acrescimo: mensalidades.acrescimo, vencimento: mensalidades.vencimento,
    temLink: sql<boolean>`${mensalidades.linkPagamento} is not null`,
  }).from(mensalidades).where(eq(mensalidades.status, 'aberta')).orderBy(mensalidades.vencimento)
  // Recusa por valor do pagamento que a cobrança aberta guarda; das notificações dele, a mais recente.
  const recusas = await db.selectDistinctOn([mensalidades.id], {
    id: mensalidades.id, em: mensalidadeWebhookEventos.recebidoEm, motivo: mensalidadeWebhookEventos.erro,
  }).from(mensalidades)
    .innerJoin(mensalidadeWebhookEventos, eq(mensalidadeWebhookEventos.dataId, mensalidades.mpPaymentId))
    .where(and(eq(mensalidades.status, 'aberta'), like(mensalidadeWebhookEventos.erro, `${INICIO_RECUSA_POR_VALOR}%`)))
    .orderBy(mensalidades.id, desc(mensalidadeWebhookEventos.recebidoEm))
  const recusaDa = new Map(recusas.map(({ id, ...r }) => [id, r]))

  return gruposLinhas.map(g => {
    const doGrupo = abertas.filter(m => m.grupoId === g.id)
    // Grupo isento não bloqueia: as cobranças seguem abertas, mas nenhuma loja cai.
    const bloqueadas = g.isento ? new Set<string>() : lojasBloqueadas(doGrupo, hoje)
    return {
      ...g,
      // timestamptz::text vem em UTC; o dia mostrado é o de Brasília.
      primeiro_acesso_em: g.primeiro_acesso_em ? hojeBrt(new Date(g.primeiro_acesso_em)) : null,
      lojas: lojasLinhas.filter(l => l.grupo_id === g.id).flatMap(({ grupo_id: _, ...l }) => {
        // Valor do dia, com multa e juros: o mesmo que o lojista vê em /mensalidade.
        const daLoja = doGrupo.filter(m => m.lojaId === l.id)
          .map(m => ({ ...m, total: valorAtualizado(m, hoje).total, recusa: recusaDa.get(m.id) ?? null }))
        // Loja desativada só aparece enquanto tem cobrança em aberto.
        return l.ativa || daLoja.length > 0 ? [{ ...l, abertas: daLoja, bloqueada: bloqueadas.has(l.id) }] : []
      }),
    }
  })
}

export type GrupoMensalidade = Awaited<ReturnType<typeof listarMensalidadesAction>>[number]

export async function marcarIsentoAction(grupoId: string, isento: boolean): Promise<{ ok: true } | { ok: false; erro: string }> {
  await assertAdmin()
  const [g] = await db.select({ id: grupos.id }).from(grupos).where(eq(grupos.id, grupoId))
  if (!g) return { ok: false, erro: 'Grupo não encontrado' }
  await db.insert(mensalidadeConfig).values({ grupoId, isento })
    .onConflictDoUpdate({ target: mensalidadeConfig.grupoId, set: { isento } })
  revalidatePath('/admin/mensalidades')
  return { ok: true }
}

/**
 * Procura no Mercado Pago um pagamento aprovado desta mensalidade e dá baixa. É a
 * saída quando o cliente diz que pagou e o webhook não chegou (spec, seção 8).
 */
export async function conferirPagamentoAction(mensalidadeId: string): Promise<{ ok: true; paga: boolean; motivo: string } | { ok: false; erro: string }> {
  await assertAdmin()
  const [m] = await db.select().from(mensalidades).where(eq(mensalidades.id, mensalidadeId))
  if (!m) return { ok: false, erro: 'Mensalidade não encontrada' }
  if (m.status === 'paga') return { ok: true, paga: true, motivo: 'Já estava paga' }

  let pagamentos
  try {
    // A busca só serve para achar os ids: nela o live_mode de um pagamento do sandbox
    // veio true, e na consulta direta (a mesma do webhook) veio false (19/10/2026).
    const achados = await buscarPagamentos(m.id)
    pagamentos = await Promise.all(achados.map(p => consultarPagamento(String(p.id))))
  } catch {
    return { ok: false, erro: 'Não deu para consultar o Mercado Pago agora' }
  }
  const producao = process.env.VERCEL_ENV === 'production'
  const erros: string[] = []
  for (const pg of pagamentos) {
    const r = await aplicarBaixa(pg, m, producao)
    if (r.acao === 'pagar') {
      revalidatePath('/admin/mensalidades')
      return { ok: true, paga: true, motivo: 'Pagamento aprovado encontrado; baixa feita' }
    }
    // O webhook deu a baixa entre a leitura e a gravação: está paga do mesmo jeito.
    if (r.acao === 'ignorar' && r.registro) {
      revalidatePath('/admin/mensalidades')
      return { ok: true, paga: true, motivo: 'Já tinha sido baixada pelo aviso do Mercado Pago' }
    }
    if (r.registro) erros.push(r.registro)
  }
  // Achou pagamento, mas não deu baixa (valor menor, estorno, outro ambiente): mostra o porquê.
  if (erros.length) return { ok: true, paga: false, motivo: erros.join('; ') }
  // A busca do Mercado Pago pode não listar pendentes e recusados (visto no sandbox
  // em 17/10/2026): a resposta fala só do que importa, o aprovado.
  return { ok: true, paga: false, motivo: 'Nenhum pagamento aprovado encontrado no Mercado Pago' }
}

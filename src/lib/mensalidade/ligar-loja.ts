import { and, eq, isNull, ne } from 'drizzle-orm'
import { db } from '@/lib/db'
import { adesoesMova, grupos, lojas } from '@/lib/db/schema'
import { indiceDeUnicidade } from '@/lib/erro-pg'
import { ehUuid } from '@/lib/uuid'
import { criarAdesaoDaLoja } from './adesao'

type Executor = Pick<typeof db, 'select' | 'update' | 'transaction'>
export type ResultadoLigacao = { ok: true } | { ok: false; erro: string }

// Uma frase só para a loja que não existe, a de outro grupo e a de outra Conta: quem pergunta não descobre onde ela está.
export const LOJA_NAO_ENCONTRADA = 'Loja não encontrada neste grupo'

/**
 * Liga a ficha à loja que ela cobra (#704): sem a ligação a loja não paga mensalidade. A loja tem de ser do grupo da ficha,
 * do tipo loja (o CD não paga) e ativa. A cobrança dela conta daqui (`loja_ligada_em`), sem retroativas; se o grupo já teve o
 * 1º acesso, a adesão da loja nasce na hora (a mesma regra do 1º acesso e do cron, que fica de rede e é quem pede o link do
 * Mercado Pago e manda o e-mail). Uma ficha ligada não muda de loja: trocar fica de fora.
 */
export async function ligarFichaALoja(
  p: { adesaoId: string; lojaId: string; usuarioId: string }, exec: Executor = db, agora: Date = new Date(),
): Promise<ResultadoLigacao> {
  const naoAchou = (erro: string): ResultadoLigacao => ({ ok: false, erro })
  const [ficha] = ehUuid(p.adesaoId)
    ? await exec.select({ grupoId: adesoesMova.grupoId, lojaId: adesoesMova.lojaId }).from(adesoesMova).where(eq(adesoesMova.id, p.adesaoId))
    : []
  if (!ficha) return naoAchou('Adesão não encontrada')
  if (!ficha.grupoId) return naoAchou('Vincule a adesão a um grupo antes')
  if (ficha.lojaId === p.lojaId) return { ok: true }
  if (ficha.lojaId) return naoAchou('Esta adesão já está ligada a outra loja')

  // Do grupo da ficha, na consulta: a loja de outro grupo ou de outra Conta e o id que não existe dão a mesma resposta.
  const [loja] = ehUuid(p.lojaId)
    ? await exec.select({ tipo: lojas.tipo, ativa: lojas.ativa }).from(lojas).where(and(eq(lojas.id, p.lojaId), eq(lojas.grupoId, ficha.grupoId)))
    : []
  if (!loja) return naoAchou(LOJA_NAO_ENCONTRADA)
  if (loja.tipo === 'cd') return naoAchou('O CD não paga mensalidade')
  if (!loja.ativa) return naoAchou('Loja desativada não gera cobrança')

  // A loja é do grupo da ficha, então a outra ficha dela, se houver, é do mesmo grupo (da mesma Conta).
  const [jaLigada] = await exec.select({ loja: adesoesMova.loja }).from(adesoesMova)
    .where(and(eq(adesoesMova.lojaId, p.lojaId), ne(adesoesMova.id, p.adesaoId)))
  const frase = (loja: string) => `Esta loja já está ligada à adesão de ${loja}`
  if (jaLigada) return naoAchou(frase(jaLigada.loja))

  try {
    const ligada = await exec.update(adesoesMova)
      .set({ lojaId: p.lojaId, lojaLigadaEm: agora, atualizadoPor: p.usuarioId, atualizadoEm: agora })
      .where(and(eq(adesoesMova.id, p.adesaoId), isNull(adesoesMova.lojaId)))
      .returning({ id: adesoesMova.id })
    if (ligada.length === 0) return naoAchou('Esta adesão já está ligada a outra loja')
  } catch (e) {
    // Duas ligações ao mesmo tempo: a checagem acima passou nas duas, e o índice único da loja barrou a segunda.
    if (indiceDeUnicidade(e) === 'adesoes_mova_loja_id_unico') return naoAchou('Esta loja já está ligada a outra adesão')
    throw e
  }

  // A ligação vale mesmo se a adesão falhar: o cron tenta de novo e põe o erro no resultado dele.
  const [grupo] = await exec.select({ ativo: grupos.ativo, primeiroAcessoEm: grupos.primeiroAcessoEm }).from(grupos).where(eq(grupos.id, ficha.grupoId))
  if (!grupo?.ativo || !grupo.primeiroAcessoEm) return { ok: true }
  try {
    await exec.transaction(sp => criarAdesaoDaLoja(sp, p.lojaId, agora))
  } catch (e) {
    console.error('[ligar-loja] adesão não criada, fica para o cron:', e instanceof Error ? e.message : e)
  }
  return { ok: true }
}

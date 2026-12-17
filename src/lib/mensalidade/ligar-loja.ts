import { and, eq, isNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { adesoesMova, lojas } from '@/lib/db/schema'
import { motivoBloqueioVinculo } from '@/lib/adesao-grupo'
import { indiceDeUnicidade } from '@/lib/erro-pg'
import { ehUuid } from '@/lib/uuid'
import { criarAdesaoDaLoja } from './adesao'
import { grupoQuePaga } from './regime'

type Executor = Pick<typeof db, 'select' | 'update' | 'transaction' | 'execute'>
type ResultadoLigacao = { ok: true } | { ok: false; erro: string }

/**
 * Liga a ficha à loja que ela cobra (#704): sem a ligação a loja não paga mensalidade. A loja tem de ser do grupo da ficha, do tipo
 * loja (o CD não paga) e ativa. A cobrança dela conta daqui (`loja_ligada_em`), sem retroativas. Se o grupo já cobra (teve o 1º
 * acesso), a adesão da loja nasce na hora, pela mesma regra do 1º acesso e do cron, mas sem link nem e-mail: eles saem pelo cron do
 * dia seguinte ou pelo "Pagar". Uma ficha ligada não muda de loja: o `update` só vale para ficha sem loja.
 */
export async function ligarFichaALoja(
  p: { adesaoId: string; lojaId: string; usuarioId: string }, exec: Executor = db, agora: Date = new Date(),
): Promise<ResultadoLigacao> {
  const recusar = (erro: string): ResultadoLigacao => ({ ok: false, erro })
  const lerFicha = async () => (ehUuid(p.adesaoId)
    ? await exec.select({ grupoId: adesoesMova.grupoId, lojaId: adesoesMova.lojaId, status: adesoesMova.status }).from(adesoesMova).where(eq(adesoesMova.id, p.adesaoId))
    : [])[0]
  const ficha = await lerFicha()
  if (!ficha) return recusar('Adesão não encontrada')
  if (!ficha.grupoId) return recusar('Vincule a adesão a um grupo antes')
  // A mesma regra do vínculo do grupo: ficha recusada não define a mensalidade. O contrato assinado não se exige aqui, para não travar a
  // ficha de antes dessa regra.
  const bloqueio = motivoBloqueioVinculo({ grupoId: ficha.grupoId, statusAdesao: ficha.status, contratoAssinado: true })
  if (bloqueio) return recusar(bloqueio)

  // Do grupo da ficha, na consulta: a loja de outro grupo ou de outra Conta e o id que não existe dão uma frase só, e quem pergunta
  // não descobre onde a loja está.
  const [loja] = ehUuid(p.lojaId)
    ? await exec.select({ tipo: lojas.tipo, ativa: lojas.ativa }).from(lojas).where(and(eq(lojas.id, p.lojaId), eq(lojas.grupoId, ficha.grupoId)))
    : []
  if (!loja) return recusar('Loja não encontrada neste grupo')
  if (loja.tipo === 'cd') return recusar('O CD não paga mensalidade')
  if (!loja.ativa) return recusar('Loja desativada não gera cobrança')

  // O grupo já cobrou de uma loja que hoje não tem ficha: a ficha foi solta depois de cobrar (o grupo foi desligado dela e ligado de novo).
  // Ligar de novo recomeçaria a cobrança (a taxa do contrato antigo outra vez) ou nunca cobraria (a adesão do grupo já está na outra loja).
  // Só a cobrança de loja SEM ficha conta: a loja que tem ficha e cobrança não impede ligar a ficha de outra loja do grupo.
  const { rows: soltas } = await exec.execute(sql`select 1 from mensalidades m where m.grupo_id = ${ficha.grupoId}
    and not exists (select 1 from adesoes_mova o where o.loja_id = m.loja_id) limit 1`) as unknown as { rows: unknown[] }
  if (soltas.length > 0) return recusar('Este grupo já tem cobrança de uma loja que ficou sem ficha. Ligar por aqui erraria a cobrança: o acerto é no banco, com o time técnico.')

  // Savepoint: se o índice único da loja barrar, só esta gravação se desfaz (na `db` é uma transação de uma gravação só).
  try {
    const ligada = await exec.transaction(sp => sp.update(adesoesMova)
      .set({ lojaId: p.lojaId, lojaLigadaEm: agora, atualizadoPor: p.usuarioId, atualizadoEm: agora })
      .where(and(eq(adesoesMova.id, p.adesaoId), isNull(adesoesMova.lojaId))).returning({ id: adesoesMova.id }))
    // A ficha já tinha loja (a mesma de um pedido repetido ou de outro que chegou junto, ou outra): a mesma loja é o que se pediu.
    if (ligada.length === 0) return (await lerFicha())?.lojaId === p.lojaId ? { ok: true } : recusar('Esta adesão já está ligada a outra loja')
  } catch (e) {
    if (indiceDeUnicidade(e) !== 'adesoes_mova_loja_id_unico') throw e
    // A loja é do grupo da ficha, então a outra ficha dela é do mesmo grupo (da mesma Conta): pode citar o nome.
    const [dona] = await exec.select({ loja: adesoesMova.loja }).from(adesoesMova).where(eq(adesoesMova.lojaId, p.lojaId))
    return recusar(`Esta loja já está ligada à adesão de ${dona?.loja ?? 'outra loja'}`)
  }

  // A ligação vale mesmo se a adesão falhar: o cron tenta de novo e põe o erro no resultado dele.
  const { rows } = await exec.execute(sql`select 1 from grupos g left join mensalidade_config c on c.grupo_id = g.id
    where g.id = ${ficha.grupoId} and ${grupoQuePaga}`) as unknown as { rows: unknown[] }
  if (rows.length === 0) return { ok: true }
  try {
    await exec.transaction(sp => criarAdesaoDaLoja(sp, p.lojaId, agora))
  } catch (e) {
    console.error('[ligar-loja] adesão não criada, fica para o cron:', e instanceof Error ? e.message : e)
  }
  return { ok: true }
}

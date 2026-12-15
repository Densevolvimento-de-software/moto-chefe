import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { aprovacoesVenda, motos, pedidosVenda, reservas } from '@/lib/db/schema'
import { lojaIdEhCd, podeAgirNaLoja, podeVenderMotoDaLoja } from '@/lib/acesso-registro'
import { lojaNoEscopo } from '@/lib/conta'
import { RecusaUsuario } from '@/lib/resultado-action'
import { MOTO_ARQUIVADA } from '@/lib/arquivar-moto-regras'
import { FRASE_CD_SO_MOTO, FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD } from '@/lib/loja-cd'

// Recusa de travarMotoNaLoja quando a moto já está em outra loja comum: a frase manda recarregar, não diz que a moto sumiu.
export const MOTO_MUDOU_DE_LOJA = 'A moto mudou de loja. Recarregue a página.'

type Executor = Pick<typeof db, 'select'>
// Só dentro de transação: fora dela o FOR UPDATE soltaria a moto logo depois da leitura.
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Conta no where: undefined = admin_geral (todas), null = sem Conta (nenhuma). */
export const daContaDo = (usuario: { papel: string; contaId: string | null; grupoLiberado?: string | null }) =>
  lojaNoEscopo(usuario, motos.lojaId)

/**
 * Moto que o usuário pode vender, reservar ou pedir venda, ou null. A Conta entra no
 * where; a regra de loja (com a exceção do Galpão) vem depois, no podeVenderMotoDaLoja.
 * Moto de outra Conta volta null, igual a moto inexistente: quem chama responde
 * "Moto não encontrada" nos dois casos (#404). Moto arquivada da Conta recusa com a frase
 * que manda desarquivar (#688): não se vende, reserva nem pede. Moto da Conta que está no
 * CD recusa com a frase do CD, para todo papel (ADR-0030).
 */
export async function motoDoUsuario(
  usuario: Parameters<typeof podeVenderMotoDaLoja>[0],
  motoId: string,
  exec: Executor = db,
) {
  const daConta = daContaDo(usuario)
  if (daConta === null) return null
  const [moto] = await exec.select().from(motos).where(and(eq(motos.id, motoId), daConta)).limit(1)
  if (!moto) return null
  if (!(await podeVenderMotoDaLoja(usuario, moto.lojaId, exec))) {
    // Só aqui, depois da Conta no where: o tipo da loja de outra Conta nunca é lido por esta rota.
    if (await lojaIdEhCd(moto.lojaId, exec)) throw new RecusaUsuario(FRASE_CD_SO_MOTO)
    return null
  }
  if (moto.arquivadaEm) throw new RecusaUsuario(MOTO_ARQUIVADA)
  return moto
}

/**
 * Trava a moto até o commit e recusa a arquivada (#688). Quem grava venda, reserva, pedido,
 * aprovação, transferência ou garantia chama isto dentro da transação, antes de gravar: a
 * conferência feita antes da transação não segura um arquivar que termine no meio. Quem precisa
 * fixar a loja conferida passa a autorização para revalidá-la antes da recusa de arquivamento.
 * Sem ela, lê só pelo id: quem chama já conferiu a Conta (motoDoUsuario, lojaDaMotoParaGravar).
 * Quem grava a loja que leu antes da transação usa travarMotoNaLoja.
 */
export async function travarMotoNaoArquivada(
  tx: Tx,
  motoId: string,
  authorization?: { storeId: string; user: Parameters<typeof podeAgirNaLoja>[0] },
) {
  const scope = authorization ? daContaDo(authorization.user) : undefined
  if (scope === null) throw new RecusaUsuario('Moto não encontrada')
  const [moto] = await tx
    .select({ lojaId: motos.lojaId, status: motos.status, disponibilidade: motos.disponibilidade, arquivadaEm: motos.arquivadaEm })
    .from(motos)
    .where(and(eq(motos.id, motoId), scope, authorization ? eq(motos.lojaId, authorization.storeId) : undefined))
    .for('update')
  if (!moto || (authorization && !(await podeAgirNaLoja(authorization.user, moto.lojaId, tx)))) {
    throw new RecusaUsuario('Moto não encontrada')
  }
  if (moto.arquivadaEm) throw new RecusaUsuario(MOTO_ARQUIVADA)
  return moto
}

/**
 * Como travarMotoNaoArquivada, e com a linha já travada confere a loja que a ação leu antes da transação (motoDoUsuario; na garantia,
 * lojaDaMotoParaGravar ou a busca por chassi da importação): reservar, vender, pedir aprovação e abrir garantia gravam essa loja, e um
 * aceite de transferência que comita no intervalo deixa a moto em outra. O gatilho da 0260 (venda, pedido e reserva) só olha o
 * loja_id gravado, então não pega a gravação na loja antiga com a moto já no CD. Loja do CD: a frase do CD; loja
 * diferente da lida: a frase de que a moto mudou de loja (a Conta já foi conferida antes, então não revela nada).
 */
export async function travarMotoNaLoja(tx: Tx, motoId: string, lojaIdLida: string) {
  const moto = await travarMotoNaoArquivada(tx, motoId)
  if (await lojaIdEhCd(moto.lojaId, tx)) throw new RecusaUsuario(FRASE_CD_SO_MOTO)
  if (moto.lojaId !== lojaIdLida) throw new RecusaUsuario(MOTO_MUDOU_DE_LOJA)
  return moto
}

/**
 * Recusa o destino CD (transferir, aceitar, Editar moto, Reatribuir loja) para a moto com reserva ativa, pedido de aprovação
 * pendente, pedido de venda pendente ou faturada: o CD não vende (ADR-0030) e a venda dela ficaria nele (D6 do #631). Destino que
 * não é CD: nada muda. Lê pelo id, sem Conta: quem chama já conferiu a moto e o destino na Conta (ex.: lojaDaMotoParaGravar,
 * checarLojaDestino, podeAbrirRegistroDaLoja, destinoDeTransferenciaPermitido, conferirVinculosDaConta), nessa ordem, para a frase
 * não revelar o CD de outra Conta.
 */
export async function exigirMotoPodeIrAoDestino(exec: Executor, motoId: string, lojaDestinoId: string): Promise<void> {
  if (!(await lojaIdEhCd(lojaDestinoId, exec))) return
  const [moto] = await exec.select({ status: motos.status }).from(motos).where(eq(motos.id, motoId)).limit(1)
  const [reserva] = await exec.select({ id: reservas.id }).from(reservas)
    .where(and(eq(reservas.motoId, motoId), eq(reservas.status, 'ativa'))).limit(1)
  const [aprovacao] = await exec.select({ id: aprovacoesVenda.id }).from(aprovacoesVenda)
    .where(and(eq(aprovacoesVenda.motoId, motoId), eq(aprovacoesVenda.status, 'pendente'))).limit(1)
  const [pedidoDeVenda] = await exec.select({ id: pedidosVenda.id }).from(pedidosVenda)
    .where(and(eq(pedidosVenda.motoId, motoId), eq(pedidosVenda.status, 'pendente'))).limit(1)
  if (moto?.status === 'faturada' || reserva || aprovacao || pedidoDeVenda) throw new RecusaUsuario(FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD)
}

/**
 * Loja e status da moto que a ação vai gravar (transferência, garantia), ou null se não
 * existe, é de outra Conta ou a pessoa não age na loja dela. A recusa de arquivada vem só
 * depois do acesso: senão a frase revelaria a moto de outra Conta (#688).
 */
export async function lojaDaMotoParaGravar(
  usuario: Parameters<typeof podeAgirNaLoja>[0],
  motoId: string,
  exec: Executor = db,
): Promise<{ lojaId: string; status: typeof motos.$inferSelect.status } | null> {
  const daConta = daContaDo(usuario)
  if (daConta === null) return null
  const [moto] = await exec.select({ lojaId: motos.lojaId, status: motos.status, arquivadaEm: motos.arquivadaEm })
    .from(motos).where(and(eq(motos.id, motoId), daConta)).limit(1)
  if (!moto || !(await podeAgirNaLoja(usuario, moto.lojaId, exec))) return null
  if (moto.arquivadaEm) throw new RecusaUsuario(MOTO_ARQUIVADA)
  return { lojaId: moto.lojaId, status: moto.status }
}

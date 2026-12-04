import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { motos } from '@/lib/db/schema'
import { podeAbrirRegistroDaLoja, podeAgirNaLoja, podeVenderMotoDaLoja } from '@/lib/acesso-registro'
import { lojaNoEscopo } from '@/lib/conta'
import { listarLojaIdsDoGrupoAtivo } from '@/lib/grupo'
import { podeAgirNaMoto } from '@/lib/showroom-acoes'
import { RecusaUsuario } from '@/lib/resultado-action'
import { MOTO_ARQUIVADA } from '@/lib/arquivar-moto-regras'

/**
 * A ação sobre a moto só vale no grupo ativo: a de outro grupo visível é só "Ver moto" na tela
 * (#474). Fica junto da leitura de gravação, para a action e a correção de preço usarem a mesma regra.
 */
export async function podeAgirNaMotoDoGrupoAtivo(
  usuario: Parameters<typeof podeAbrirRegistroDaLoja>[0],
  lojaIdDaMoto: string,
): Promise<boolean> {
  // admin_geral age como antes desta regra: o grupo ativo dele é só o padrão quando não escolhe um.
  if (usuario.papel === 'admin_geral') return true
  // Espalha o usuário inteiro (o grupo ativo lê outros campos, como o grupo liberado); só normaliza os grupos.
  const comGrupos = { ...usuario, gruposAcesso: usuario.gruposAcesso ? [...usuario.gruposAcesso] : null }
  return podeAgirNaMoto(lojaIdDaMoto, await listarLojaIdsDoGrupoAtivo(comGrupos))
}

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
 * que manda desarquivar (#688): não se vende, reserva nem pede.
 */
export async function motoDoUsuario(
  usuario: Parameters<typeof podeVenderMotoDaLoja>[0],
  motoId: string,
  exec: Executor = db,
) {
  const daConta = daContaDo(usuario)
  if (daConta === null) return null
  const [moto] = await exec.select().from(motos).where(and(eq(motos.id, motoId), daConta)).limit(1)
  if (!moto || !(await podeVenderMotoDaLoja(usuario, moto.lojaId, exec))) return null
  if (moto.arquivadaEm) throw new RecusaUsuario(MOTO_ARQUIVADA)
  return moto
}

/**
 * Trava a moto até o commit e recusa a arquivada (#688). Quem grava venda, reserva, pedido,
 * aprovação, transferência ou garantia chama isto dentro da transação, antes de gravar: a
 * conferência feita antes da transação não segura um arquivar que termine no meio. Lê só
 * pelo id; quem chama já conferiu a Conta (motoDoUsuario, lojaDaMotoParaGravar).
 */
export async function travarMotoNaoArquivada(tx: Tx, motoId: string) {
  const [moto] = await tx
    .select({ lojaId: motos.lojaId, status: motos.status, disponibilidade: motos.disponibilidade, arquivadaEm: motos.arquivadaEm })
    .from(motos)
    .where(eq(motos.id, motoId))
    .for('update')
  if (!moto) throw new RecusaUsuario('Moto não encontrada')
  if (moto.arquivadaEm) throw new RecusaUsuario(MOTO_ARQUIVADA)
  return moto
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

'use server'
import { getUsuarioLogado } from '@/lib/auth'
import { exigirMotoPodeIrAoDestino, lojaDaMotoParaGravar, travarMotoNaoArquivada } from '@/lib/moto-do-usuario'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { motos, transferencias } from '@/lib/db/schema'
import { podeAbrirRegistroDaLoja } from '@/lib/acesso-registro'
import { lojaDoEscopo } from '@/lib/conta'
import { destinoDeTransferenciaPermitido } from '@/lib/transferencia-grupos'
import { eq, sql } from 'drizzle-orm'
import { acao, RecusaUsuario } from '@/lib/resultado-action'
import { motivoParaNaoTransferir } from '@/lib/estado-moto'

const ADMINS = ['admin_geral', 'admin_socio']

type Usuario = Awaited<ReturnType<typeof getUsuarioLogado>>

// aux_adm só pode responder por transferências destinadas à própria loja —
// a tela já esconde o botão pra outras lojas, mas isso reforça no servidor
// (antes só o RPC checava "status pendente", não a loja de quem responde).
// Admin responde só por destino em grupo que ele vê.
async function checarLojaDestino(usuario: Usuario, transferenciaId: string) {
  const [t] = await db
    .select({ motoId: transferencias.motoId, lojaDestinoId: transferencias.lojaDestinoId })
    .from(transferencias)
    .where(eq(transferencias.id, transferenciaId))
    .limit(1)
  if (!t) throw new RecusaUsuario('Transferência não encontrada')
  if (ADMINS.includes(usuario.papel)) {
    if (!(await podeAbrirRegistroDaLoja(usuario, t.lojaDestinoId))) throw new RecusaUsuario('Transferência não encontrada')
    return t
  }
  if (t.lojaDestinoId !== usuario.lojaId) {
    // Transferência de outra Conta recebe a frase do id inexistente: a de permissão revelaria que ela existe.
    if (!(await lojaDoEscopo(usuario, t.lojaDestinoId))) throw new RecusaUsuario('Transferência não encontrada')
    throw new RecusaUsuario('Sem permissão para responder transferência de outra loja')
  }
  return t
}

// Recusa volta como valor ({ ok: false, erro }): em produção o React troca a mensagem do throw (#404).
export async function solicitarTransferenciaAction(...a: Parameters<typeof solicitarTransferencia>) {
  return acao(() => solicitarTransferencia(...a))
}

async function solicitarTransferencia(
  motoId: string,
  lojaDestinoId: string,
  observacao?: string
) {
  const usuario = await getUsuarioLogado()
  if (!['admin_geral', 'admin_socio', 'aux_adm', 'vendedor'].includes(usuario.papel)) {
    throw new RecusaUsuario('Sem permissão para solicitar transferência')
  }
  // A moto tem de ser da loja do usuário (admin: do grupo que vê), como na tela; o
  // destino, de grupo que ele vê, ou, com a chave da Conta ligada, de qualquer grupo dela (#552).
  const moto = await lojaDaMotoParaGravar(usuario, motoId)
  if (!moto) throw new RecusaUsuario('Moto não encontrada')
  const destinoOk = await destinoDeTransferenciaPermitido(usuario, moto.lojaId, lojaDestinoId)
  if (!destinoOk) {
    throw new RecusaUsuario('Loja de destino fora do seu grupo')
  }
  // A função do banco roda na transação que já travou a moto: um arquivar no meio faz recusar (#688).
  // O status vem da linha travada, a mesma que a função do banco vai ler.
  await db.transaction(async tx => {
    const { status } = await travarMotoNaoArquivada(tx, motoId)
    const naoTransfere = motivoParaNaoTransferir(status)
    if (naoTransfere) throw new RecusaUsuario(naoTransfere)
    // A moto travada acima não ganha reserva nem pedido de aprovação até o commit.
    await exigirMotoPodeIrAoDestino(tx, motoId, lojaDestinoId)
    await tx.execute(sql`select solicitar_transferencia(${motoId}::uuid, ${lojaDestinoId}::uuid, ${usuario.id}::uuid, ${observacao ?? null}::text)`)
  })
  revalidatePath('/transferencias')
  revalidatePath('/estoque')
}

// Como o pedir: a recusa volta como valor (#404).
export async function aceitarTransferenciaAction(...a: Parameters<typeof aceitarTransferencia>) {
  return acao(() => aceitarTransferencia(...a))
}

async function aceitarTransferencia(transferenciaId: string) {
  const usuario = await getUsuarioLogado()
  if (!['admin_geral', 'admin_socio', 'aux_adm'].includes(usuario.papel)) {
    throw new RecusaUsuario('Sem permissão para aceitar transferência')
  }
  const { motoId, lojaDestinoId } = await checarLojaDestino(usuario, transferenciaId)
  // A transferência pendente não segura a moto: ela pode ter ganhado reserva ou pedido de aprovação depois do pedido.
  // A conferência e o aceite rodam na transação que trava a moto, como o pedir: reservar e pedir aprovação travam essa linha
  // antes de gravar, então a reserva que comita enquanto esperamos a linha é vista pela conferência. Trava simples, sem a
  // recusa de arquivada do travarMotoNaoArquivada: a função do banco não olha arquivada_em e o aceite de hoje não a recusa.
  await db.transaction(async tx => {
    await tx.select({ id: motos.id }).from(motos).where(eq(motos.id, motoId)).for('update')
    await exigirMotoPodeIrAoDestino(tx, motoId, lojaDestinoId)
    await tx.execute(sql`select aceitar_transferencia(${transferenciaId}::uuid, ${usuario.id}::uuid)`)
  })
  revalidatePath('/transferencias')
  revalidatePath('/estoque')
}

export async function recusarTransferenciaAction(transferenciaId: string, observacao: string) {
  const usuario = await getUsuarioLogado()
  if (!['admin_geral', 'admin_socio', 'aux_adm'].includes(usuario.papel)) {
    throw new Error('Sem permissão para recusar transferência')
  }
  await checarLojaDestino(usuario, transferenciaId)
  await db.execute(sql`select recusar_transferencia(${transferenciaId}::uuid, ${usuario.id}::uuid, ${observacao}::text)`)
  revalidatePath('/transferencias')
  revalidatePath('/estoque')
}

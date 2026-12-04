// src/app/(dashboard)/estoque/[id]/actions.ts
'use server'
import { mudarStatusMoto } from '@/lib/mudar-status-moto'
import { hojeBrt } from '@/lib/data-venda'
import { getUsuarioLogado } from '@/lib/auth'
import { daContaDo, lojaDaMotoParaGravar, podeAgirNaMotoDoGrupoAtivo, travarMotoNaoArquivada } from '@/lib/moto-do-usuario'
import { podeAbrirRegistroDaLoja } from '@/lib/acesso-registro'
import { db } from '@/lib/db'
import { motos, reservas, vendas } from '@/lib/db/schema'
import { eq, and, desc } from 'drizzle-orm'
import {
  getTransicoesStatusPermitidas,
  getTransicoesDisponibilidadePermitidas,
  motivoBloqueioPorVenda,
  motivoParaNaoMarcarChegada,
  statusLabel,
  disponibilidadeLabel,
  type Status,
  type Disponibilidade,
  type VendaVinculada,
} from '@/lib/estado-moto'
import { revalidatePath } from 'next/cache'
import { acao, RecusaUsuario } from '@/lib/resultado-action'
import { modeloUsavelNaLoja } from '@/lib/modelos-da-conta'
import { garantias, historicoEstoque } from '@/lib/db/schema'
import { normalizarCor } from '@/lib/cores-moto'
import { corrigirPrecoCompra } from '@/lib/preco-compra-moto'
import { MECANICO_NAO_ENCONTRADO, mecanicoDaConta } from '@/lib/vinculos-da-conta'
import { MENSAGEM_OUTRO_GRUPO } from '@/lib/showroom-acoes'

/**
 * A venda não cancelada desta moto, se houver. Cancelar venda apaga a linha
 * (ver cancelarVendaCompletaAction), então qualquer linha aqui é venda de pé.
 */
async function vendaDaMoto(motoId: string): Promise<VendaVinculada | null> {
  const [venda] = await db
    .select({ numero: vendas.numero, notaFiscalSaida: vendas.notaFiscalSaida })
    .from(vendas)
    .where(eq(vendas.motoId, motoId))
    .orderBy(desc(vendas.dataVenda))
    .limit(1)
  return venda ?? null
}

export async function alterarStatusAction(
  motoId: string,
  novoStatus: string,
  observacao?: string,
  mecanicoId?: string,
  dataMontagem?: string,
) {
  const usuario = await getUsuarioLogado()

  const [moto] = await db.select().from(motos).where(eq(motos.id, motoId)).limit(1)
  if (!moto || !(await podeAbrirRegistroDaLoja(usuario, moto.lojaId))) throw new Error('Moto não encontrada')
  if (!(await podeAgirNaMotoDoGrupoAtivo(usuario, moto.lojaId))) throw new Error(MENSAGEM_OUTRO_GRUPO)

  if (!(novoStatus in statusLabel)) throw new Error('Status inválido')
  const status = novoStatus as Status

  // Moto vendida não volta a ser estoque. A checagem de transição abaixo olha só
  // o motos.status e não pega o caso em que o status já foi revertido por fora —
  // foi assim que a LYDAE3936T1207627 acabou remontada depois de faturada.
  const bloqueioVenda = motivoBloqueioPorVenda(await vendaDaMoto(motoId), { status: novoStatus })
  if (bloqueioVenda) throw new Error(bloqueioVenda)

  if (novoStatus === 'montada' && !mecanicoId) {
    throw new Error('Selecione o mecânico responsável pela montagem')
  }

  const isMinhaLoja = usuario.lojaId === moto.lojaId
  const permitidas = getTransicoesStatusPermitidas(moto.status as Status, usuario.papel, isMinhaLoja)

  if (!permitidas.includes(status)) {
    throw new Error(`Transição ${moto.status} → ${novoStatus} não permitida`)
  }

  // Monta observação incluindo o mecânico responsável quando aplicável. O mecânico vem do navegador:
  // de outra Conta ou inexistente, a mesma frase e nada gravado (#133).
  let obsHistorico = observacao ?? null
  if (novoStatus === 'montada' && mecanicoId) {
    const mecanico = await mecanicoDaConta(moto.lojaId, mecanicoId, usuario.grupoLiberado)
    if (!mecanico) throw new RecusaUsuario(MECANICO_NAO_ENCONTRADO)
    const partes = [`Mecânico responsável: ${mecanico.nome}`]
    if (observacao) partes.push(observacao)
    obsHistorico = partes.join(' — ')
  }

  await mudarStatusMoto({ motoId, novoStatus, usuarioId: usuario.id, observacao: obsHistorico })

  if (novoStatus === 'montada' && mecanicoId) {
    // Uma moto em "caixa" pode já ter sido reservada antes de montar — não
    // pisar nessa reserva forçando disponibilidade pra 'disponivel'.
    const [reservaAtiva] = await db
      .select({ id: reservas.id })
      .from(reservas)
      .where(and(eq(reservas.motoId, motoId), eq(reservas.status, 'ativa')))
      .limit(1)

    await db.update(motos)
      .set({
        responsavelMontagemId: mecanicoId,
        dataMontagem: dataMontagem ?? hojeBrt(),
        disponibilidade: reservaAtiva ? 'reservada' : 'disponivel',
      })
      .where(eq(motos.id, motoId))
  }

  revalidatePath(`/estoque/${motoId}`)
  revalidatePath('/estoque')
}

// Botão Chegou (#11). Recusa volta como valor ({ ok: false, erro }): em produção o React troca a mensagem do throw (#404).
export async function marcarChegadaAction(motoId: string) {
  return acao(() => marcarChegada(motoId))
}

async function marcarChegada(motoId: string) {
  const usuario = await getUsuarioLogado()
  // Conta no where: moto de outra Conta recebe a mesma frase do id inexistente.
  const moto = await lojaDaMotoParaGravar(usuario, motoId)
  if (!moto) throw new RecusaUsuario('Moto não encontrada')
  if (!(await podeAgirNaMotoDoGrupoAtivo(usuario, moto.lojaId))) throw new RecusaUsuario(MENSAGEM_OUTRO_GRUPO)
  // Status e loja vêm da linha travada, a mesma que a função do banco vai mudar: dois cliques não marcam duas vezes.
  await db.transaction(async tx => {
    const { status, lojaId, arquivadaEm } = await travarMotoNaoArquivada(tx, motoId)
    const motivo = motivoParaNaoMarcarChegada({ status, arquivada: arquivadaEm !== null }, usuario, usuario.lojaId === lojaId)
    if (motivo) throw new RecusaUsuario(motivo)
    await mudarStatusMoto({ motoId, novoStatus: 'caixa', usuarioId: usuario.id, observacao: 'Chegada marcada' }, tx)
  })
  revalidatePath(`/estoque/${motoId}`)
  revalidatePath('/estoque')
}

export async function editarMotoAction(
  motoId: string,
  dados: {
    chassi?: string
    cor?: string
    motor?: string
    modeloId?: string
    lojaId?: string
    notaFiscalEntrada?: string
    status?: string
    disponibilidade?: string | null
  },
) {
  const usuario = await getUsuarioLogado()
  if (!['admin_geral', 'admin_socio'].includes(usuario.papel)) {
    throw new Error('Sem permissão para editar moto')
  }

  const [moto] = await db.select().from(motos).where(eq(motos.id, motoId)).limit(1)
  if (!moto || !(await podeAbrirRegistroDaLoja(usuario, moto.lojaId))) throw new Error('Moto não encontrada')
  if (!(await podeAgirNaMotoDoGrupoAtivo(usuario, moto.lojaId))) throw new Error(MENSAGEM_OUTRO_GRUPO)

  // Esta action é a ferramenta de correção do admin, e por isso aceita pular a
  // máquina de estados. O que ela NÃO pode fazer é aceitar valor fora do enum
  // nem tirar do estado vendido uma moto que tem venda de pé.
  const statusEditaveis = new Set([...Object.keys(statusLabel), 'vendida'])
  if (dados.status !== undefined && !statusEditaveis.has(dados.status)) {
    throw new Error('Status inválido')
  }
  if (
    dados.disponibilidade !== undefined &&
    dados.disponibilidade !== null &&
    !(dados.disponibilidade in disponibilidadeLabel)
  ) {
    throw new Error('Disponibilidade inválida')
  }

  const updates: Record<string, unknown> = {}
  if (dados.chassi !== undefined && dados.chassi !== moto.chassi) updates.chassi = dados.chassi
  // Normaliza aqui também, não só na entrada por XML: esta action é a
  // ferramenta de correção do admin, e foi por uma edição manual que a grafia
  // avulsa entrou na base da primeira vez.
  if (dados.cor !== undefined) {
    const cor = normalizarCor(dados.cor)
    if (cor !== moto.cor) updates.cor = cor
  }
  if (dados.motor !== undefined && dados.motor !== moto.motor) updates.motor = dados.motor || null
  if (dados.lojaId !== undefined && dados.lojaId !== moto.lojaId) {
    if (!(await podeAbrirRegistroDaLoja(usuario, dados.lojaId))) throw new Error('Loja fora do seu grupo')
    updates.lojaId = dados.lojaId
  }
  if (dados.modeloId !== undefined && dados.modeloId !== moto.modeloId) {
    if (!(await modeloUsavelNaLoja(dados.lojaId ?? moto.lojaId, dados.modeloId))) throw new Error('Modelo não encontrado')
    updates.modeloId = dados.modeloId
  }
  if (dados.notaFiscalEntrada !== undefined && dados.notaFiscalEntrada !== moto.notaFiscalEntrada) updates.notaFiscalEntrada = dados.notaFiscalEntrada
  if (dados.status !== undefined && dados.status !== moto.status) updates.status = dados.status
  if (dados.disponibilidade !== undefined && dados.disponibilidade !== moto.disponibilidade) updates.disponibilidade = dados.disponibilidade

  if (Object.keys(updates).length === 0) return

  // Só chaves presentes em updates chegam aqui — campo não mexido não vira
  // bloqueio, então corrigir cor/chassi de uma moto vendida segue liberado.
  const bloqueioVenda = motivoBloqueioPorVenda(await vendaDaMoto(motoId), {
    status: updates.status as string | undefined,
    disponibilidade: updates.disponibilidade as string | null | undefined,
  })
  if (bloqueioVenda) throw new Error(bloqueioVenda)

  // Toda edição por aqui deixa rastro. A alteração silenciosa de 24/08/2026 na
  // LYDAE3936T1207627 saiu desta action e não gerou linha nenhuma no histórico:
  // sem rastro, a reconstrução do que houve virou dedução em vez de leitura.
  const rotulos: Record<string, string> = {
    chassi: 'Chassi', cor: 'Cor', motor: 'Motor', modeloId: 'Modelo',
    lojaId: 'Loja', notaFiscalEntrada: 'NF de entrada',
    status: 'Status', disponibilidade: 'Disponibilidade',
  }
  const valor = (v: unknown) => (v === null || v === undefined || v === '' ? '(vazio)' : String(v))
  const descricao = Object.keys(updates)
    .map(campo => `${rotulos[campo] ?? campo}: ${valor((moto as Record<string, unknown>)[campo])} → ${valor(updates[campo])}`)
    .join(' — ')

  await db.transaction(async (tx) => {
    await tx.update(motos).set(updates).where(eq(motos.id, motoId))

    await tx.insert(historicoEstoque).values({
      motoId,
      usuarioId: usuario.id,
      tipo: 'mudanca_status',
      statusAnterior: updates.status ? (moto.status as any) : null,
      statusNovo: updates.status ? (updates.status as any) : null,
      observacao: `Edição manual (admin) — ${descricao}`,
    })
  })

  revalidatePath(`/estoque/${motoId}`)
  revalidatePath('/estoque')
}

export async function resolverGarantiaSemRegistroAction(...a: Parameters<typeof resolverGarantiaSemRegistro>) {
  return acao(() => resolverGarantiaSemRegistro(...a))
}

async function resolverGarantiaSemRegistro(motoId: string, observacao?: string) {
  const usuario = await getUsuarioLogado()
  if (!['admin_geral', 'admin_socio', 'aux_adm'].includes(usuario.papel)) {
    throw new RecusaUsuario('Sem permissão')
  }

  const moto = await lojaDaMotoParaGravar(usuario, motoId)
  if (!moto) throw new RecusaUsuario('Moto não encontrada')
  if (!(await podeAgirNaMotoDoGrupoAtivo(usuario, moto.lojaId))) throw new RecusaUsuario(MENSAGEM_OUTRO_GRUPO)
  if (moto.status !== 'em_garantia') throw new RecusaUsuario('Moto não está em garantia')

  const [garantiaAtiva] = await db
    .select({ id: garantias.id })
    .from(garantias)
    .where(eq(garantias.motoId, motoId))
    .limit(1)

  if (garantiaAtiva) throw new RecusaUsuario('Esta moto tem garantia formal registrada. Use o fluxo de encerramento de garantia.')

  await db.transaction(async tx => {
    await travarMotoNaoArquivada(tx, motoId)
    await tx.update(motos)
      .set({ status: 'montada', disponibilidade: 'disponivel' })
      .where(eq(motos.id, motoId))

    await tx.insert(historicoEstoque).values({
      motoId,
      usuarioId: usuario.id,
      tipo: 'mudanca_status',
      statusAnterior: 'em_garantia',
      statusNovo: 'montada',
      observacao: observacao || 'Garantia resolvida (sem registro formal)',
    })
  })

  revalidatePath(`/estoque/${motoId}`)
  revalidatePath('/estoque')
  revalidatePath('/dashboard')
}

export async function alterarDisponibilidadeAction(motoId: string, novaDisp: string, observacao?: string) {
  const usuario = await getUsuarioLogado()

  const [moto] = await db.select().from(motos).where(eq(motos.id, motoId)).limit(1)
  if (!moto || !(await podeAbrirRegistroDaLoja(usuario, moto.lojaId))) throw new Error('Moto não encontrada')
  if (!(await podeAgirNaMotoDoGrupoAtivo(usuario, moto.lojaId))) throw new Error(MENSAGEM_OUTRO_GRUPO)

  if (!(novaDisp in disponibilidadeLabel)) throw new Error('Disponibilidade inválida')
  const disp = novaDisp as Disponibilidade

  const isMinhaLoja = usuario.lojaId === moto.lojaId
  const permitidas = getTransicoesDisponibilidadePermitidas(
    moto.status as Status,
    moto.disponibilidade as Disponibilidade | null,
    usuario.papel,
    isMinhaLoja,
  )

  if (!permitidas.includes(disp)) {
    throw new Error(`Transição de disponibilidade não permitida`)
  }

  await db.update(motos).set({ disponibilidade: disp }).where(eq(motos.id, motoId))

  revalidatePath(`/estoque/${motoId}`)
  revalidatePath('/estoque')
}

// Correção do preço de compra (#514): permissão, Conta, moto vendida e log ficam na lib. Moto de outro
// grupo visível é recusada antes, com a frase da tela (#474). A leitura leva a Conta no where: moto de outra
// Conta segue para a lib, que responde "não encontrada".
export async function corrigirPrecoCompraAction(motoId: string, preco: string) {
  const usuario = await getUsuarioLogado()
  const daConta = daContaDo(usuario)
  if (daConta !== null) {
    const [moto] = await db.select({ lojaId: motos.lojaId }).from(motos).where(and(eq(motos.id, motoId), daConta)).limit(1)
    if (moto && !(await podeAgirNaMotoDoGrupoAtivo(usuario, moto.lojaId))) return { ok: false as const, erro: MENSAGEM_OUTRO_GRUPO }
  }
  const r = await corrigirPrecoCompra(usuario, motoId, preco)
  if (r.ok) revalidatePath(`/estoque/${motoId}`)
  return r
}

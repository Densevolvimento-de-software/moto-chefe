import { db } from '@/lib/db'
import { ordensServico, osItens, lancamentosCaixa, cuponsRevisao } from '@/lib/db/schema'
import { and, eq, notInArray } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { getUsuarioLogado } from '@/lib/auth'
import type { PgtoOS } from '@/lib/conciliacao-status'
import { TIPO_PAGAMENTO_CUPOM, normalizarCodigoCupom } from '@/lib/cupom-revisao'
import { conferirMaquininhas, operadorasGravadas } from '@/lib/maquininhas'
import { RecusaUsuario } from '@/lib/resultado-action'
import { CAMPOS_PAGAMENTO_OS, pagamentosParaGravar, recusaDePagamentoForcado } from '@/lib/pagamentos-gravacao'
import { auxAdmPodeForcarDaLoja } from '@/lib/conciliacao-forcar-opcao'
import { recusaPagamentoOS, somarItensOS, type TotaisDaOS } from '@/lib/os-total'

export type DadosPagamentoOS = {
  /** Campo do formulário de pagamento. O total gravado é a soma dos itens (ver aplicarPagamentoOSNaTx). */
  valorTotal: number
  pagamentos: PgtoOS[]
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Maquininha do pagamento é do grupo da loja da OS; a já gravada na OS continua aceita (#460). */
export async function conferirMaquininhasDaOS(
  exec: Pick<typeof db, 'select'>, osId: string, pagamentos: { operadora?: string | null }[],
) {
  const [os] = await exec.select({ lojaId: ordensServico.lojaId, pagamentos: ordensServico.pagamentos })
    .from(ordensServico).where(eq(ordensServico.id, osId)).limit(1)
  if (!os) throw new RecusaUsuario('OS não encontrada')
  await conferirMaquininhas(exec, os.lojaId, pagamentos, operadorasGravadas(os.pagamentos))
}

/** Totais da OS pelos itens, lidos no banco. É esse número que o pagamento grava e confere. */
export async function totaisDosItensDaOS(exec: Pick<typeof db, 'select'>, osId: string): Promise<TotaisDaOS> {
  const itens = await exec.select({ tipo: osItens.tipo, quantidade: osItens.quantidade, valorUnitario: osItens.valorUnitario })
    .from(osItens)
    .where(eq(osItens.osId, osId))
  return somarItensOS(itens)
}

// Aprovações de pagamento sensível criadas antes da migração pra array de
// pagamentos guardam o formato antigo (só formaPagamento, sem `pagamentos`).
// Normaliza aqui pra não quebrar ao aprovar uma aprovação pendente antiga.
function pagamentosDaTela(dados: DadosPagamentoOS, valorTotal: number): PgtoOS[] {
  const legado = dados as unknown as { formaPagamento?: string }
  return dados.pagamentos ?? (legado.formaPagamento
    ? [{ tipo: legado.formaPagamento, valor: valorTotal }]
    : [])
}

// Aplica o pagamento de fato na OS, dentro da transação de quem chama (a aprovação faz o claim
// na mesma transação, para a recusa daqui não deixar a aprovação marcada sem pagamento). Sem
// checagem de permissão: quem chama confere antes.
export async function aplicarPagamentoOSNaTx(tx: Tx, os: { id: string; lojaId: string }, dados: DadosPagamentoOS) {
  const osId = os.id
  const usuario = await getUsuarioLogado()
  // Data no fuso de SP — evita cair no dia anterior à noite (toISOString é UTC).
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

  const daOS = and(eq(ordensServico.id, osId), eq(ordensServico.lojaId, os.lojaId))
  const [osAtual] = await tx
    .select({ status: ordensServico.status, lojaId: ordensServico.lojaId, numero: ordensServico.numero, pagamentos: ordensServico.pagamentos })
    .from(ordensServico)
    .where(daOS)
    .for('update')
  if (!osAtual) throw new RecusaUsuario('OS não encontrada')
  // Total calculado pelo servidor a partir dos itens, lido dentro da transação.
  const { valorTotal } = await totaisDosItensDaOS(tx, osId)
  const daTela = pagamentosDaTela(dados, valorTotal)
  const recusaForcado = recusaDePagamentoForcado(usuario.papel, await auxAdmPodeForcarDaLoja(osAtual.lojaId, tx), daTela, CAMPOS_PAGAMENTO_OS, osAtual.pagamentos)
  if (recusaForcado) throw new RecusaUsuario(recusaForcado)
  const pagamentos = pagamentosParaGravar(daTela, CAMPOS_PAGAMENTO_OS, osAtual.pagamentos)
  const recusaSoma = recusaPagamentoOS(valorTotal, pagamentos)
  if (recusaSoma) throw new RecusaUsuario(recusaSoma)
  // Aqui, e não só no fechamento: a aprovação de pagamento sensível chega direto (#460).
  await conferirMaquininhas(tx, osAtual.lojaId, pagamentos, operadorasGravadas(osAtual.pagamentos))
  const pagamentosDinheiro = pagamentos.filter(p => p.tipo === 'dinheiro')

  await tx.update(ordensServico).set({
    valorTotal:     String(valorTotal),
    formaPagamento: pagamentos[0]?.tipo ?? (valorTotal < 0.01 ? 'Gratuita' : null),
    pagamentos:     pagamentos.length > 0 ? pagamentos : null,
    ...(osAtual.status === 'pendente_pagamento'
      ? { status: 'concluida' as any, dataConclusao: new Date() }
      : {}),
  }).where(daOS)

  // Recebimento em dinheiro entra no caixa da loja, como na venda de moto.
  // Re-sincroniza: apaga os lançamentos de dinheiro anteriores desta OS e
  // recria — assim editar o pagamento (ou trocá-lo por outra forma, ou zerar
  // uma OS gratuita) não duplica nem deixa resíduo no caixa.
  if (osAtual.lojaId) {
    await tx.delete(lancamentosCaixa)
      .where(and(eq(lancamentosCaixa.osId, osId), eq(lancamentosCaixa.tipo, 'entrada')))
    for (const pgto of pagamentosDinheiro) {
      await tx.insert(lancamentosCaixa).values({
        lojaId:    osAtual.lojaId,
        usuarioId: usuario.id,
        tipo:      'entrada',
        categoria: 'Serviço',
        descricao: `OS #${osAtual.numero ?? '—'} dinheiro`,
        valor:     Number(pgto.valor).toFixed(2),
        data:      hoje,
        osId,
      })
    }
  }

  // Cupom de revisão: re-sincroniza como o caixa acima. Primeiro SOLTA os cupons
  // presos a esta OS que sumiram do pagamento — trocar o cupom por dinheiro numa
  // reedição deixaria o cupom queimado sem nada em troca —, depois prende os que
  // ficaram. Fora da transação isso abriria janela pra dois caixas gastarem o
  // mesmo código.
  const linhasCupom = pagamentos.filter(p => p.tipo === TIPO_PAGAMENTO_CUPOM && p.cupom)
  const codigosCupom = linhasCupom.map(p => normalizarCodigoCupom(p.cupom))

  await tx.update(cuponsRevisao)
    .set({ status: 'ativo', osId: null, usadoEm: null, valorAbatido: null })
    .where(and(
      eq(cuponsRevisao.osId, osId),
      codigosCupom.length > 0 ? notInArray(cuponsRevisao.codigo, codigosCupom) : undefined,
    ))

  for (const linha of linhasCupom) {
    await tx.update(cuponsRevisao).set({
      status: 'usado',
      osId,
      usadoEm: new Date(),
      valorAbatido: Number(linha.valor).toFixed(2),
    }).where(eq(cuponsRevisao.codigo, normalizarCodigoCupom(linha.cupom)))
  }
}

export function revalidarPagamentoOS(osId: string) {
  revalidatePath('/ordens-servico')
  revalidatePath(`/ordens-servico/${osId}`)
  revalidatePath('/caixa')
}

// Fora de arquivo 'use server' de propósito: lá, função exportada vira endpoint que qualquer usuário chama direto (#328).
export async function aplicarPagamentoOS(os: { id: string; lojaId: string }, dados: DadosPagamentoOS) {
  await db.transaction((tx) => aplicarPagamentoOSNaTx(tx, os, dados))
  revalidarPagamentoOS(os.id)
}

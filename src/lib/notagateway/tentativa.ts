import { and, eq, sql } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { notasFiscaisSaida } from '@/lib/db/schema'
import { motivoDoErro } from '@/lib/erro-motivo'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { grupoDaMesmaConta } from '@/lib/notagateway/nf-viva'
import { reenviaMesmoNumero } from '@/lib/notagateway/status'
import type { AlteracaoDaNota } from '@/lib/notagateway/tributacao-editada'
import type { EdicaoGuardada } from '@/lib/notagateway/valores-da-nota'
import { idExternoNfe, proximaTentativa } from '@/lib/notagateway/venda'
import { RecusaUsuario } from '@/lib/resultado-action'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete'>
type Ambiente = 'Homologacao' | 'Producao'

/** notaId preenchido: reenvio da tentativa recusada, na mesma linha. */
export type Tentativa = { notaId: string | null; idExterno: string }

/** O log do reenvio não gravou: a tela recebe só esta frase, e o motivo vai ao log do servidor. */
class ReenvioSemLog extends RecusaUsuario {
  constructor() {
    super('Não foi possível registrar o reenvio. Tente de novo.')
  }
}

/**
 * Id do próximo envio da venda (#347). A última tentativa recusada que não foi
 * denegada se reenvia com o mesmo id, e a Nota Gateway mantém o número da nota;
 * nos demais casos, id novo. Conta as NF da venda dos grupos da Conta que emite: nota de outra Conta nunca
 * vira reenvio nem entra no número (#536). Só reenvia a linha do CNPJ que emite agora (#628).
 */
export async function escolherTentativa(
  tx: Executor,
  venda: { vendaId: string; grupoId: string; cnpjGrupoId: string; numeroVenda: number; ambiente: Ambiente },
): Promise<Tentativa & { tentativa: number }> {
  const notas = await tx.select({ id: notasFiscaisSaida.id, idExterno: notasFiscaisSaida.idExterno, status: notasFiscaisSaida.status, motivoStatus: notasFiscaisSaida.motivoStatus, cnpjGrupoId: notasFiscaisSaida.cnpjGrupoId })
    .from(notasFiscaisSaida)
    .where(and(eq(notasFiscaisSaida.vendaId, venda.vendaId), grupoDaMesmaConta(notasFiscaisSaida.grupoId, venda.grupoId)))
  // id_externo é único no banco e não leva o grupo: a contagem fica na Conta, para o 2º grupo não repetir o número.
  const proxima = proximaTentativa(notas.map(n => n.idExterno), venda.numeroVenda, venda.ambiente)
  const ultima = proxima > 1 ? notas.find(n => n.idExterno === idExternoNfe(venda.numeroVenda, proxima - 1, venda.ambiente)) : undefined
  if (ultima && reenviaMesmoNumero(ultima) && ultima.cnpjGrupoId === venda.cnpjGrupoId) return { notaId: ultima.id, idExterno: ultima.idExterno, tentativa: proxima - 1 }
  return { notaId: null, idExterno: idExternoNfe(venda.numeroVenda, proxima, venda.ambiente), tentativa: proxima }
}

/**
 * Grava o envio: linha nova, ou a linha recusada volta a "Enviando" com o payload
 * novo. O número da nota fica; o motivo da recusa anterior está no log
 * nf_emitida daquele envio. Só reaproveita linha recusada do mesmo grupo.
 * `tributacaoEditada`: o que este envio levou diferente do padrão, com a alíquota de cada código trocado (#846), e em `valores` o valor e os
 * pagamentos diferentes da venda (#1037). O reenvio sempre a regrava: ausente ou nula limpa a do envio anterior.
 */
export async function gravarEnvio(
  tx: Executor,
  tentativa: Tentativa,
  v: { vendaId: string; vendaNumero: number; grupoId: string; cnpjGrupoId: string; ambiente: Ambiente; payload: unknown; emitidaPor: string; tributacaoEditada?: EdicaoGuardada | null },
): Promise<string> {
  if (!tentativa.notaId) {
    const [nova] = await tx.insert(notasFiscaisSaida).values({
      vendaId: v.vendaId, vendaNumero: v.vendaNumero, grupoId: v.grupoId, cnpjGrupoId: v.cnpjGrupoId, idExterno: tentativa.idExterno, ambiente: v.ambiente,
      status: 'Enviando', payload: v.payload, emitidaPor: v.emitidaPor, tributacaoEditada: v.tributacaoEditada ?? null,
    }).returning({ id: notasFiscaisSaida.id })
    return nova.id
  }
  const mesmaLinha = and(
    eq(notasFiscaisSaida.id, tentativa.notaId),
    eq(notasFiscaisSaida.idExterno, tentativa.idExterno),
    eq(notasFiscaisSaida.vendaId, v.vendaId),
    eq(notasFiscaisSaida.grupoId, v.grupoId),
    eq(notasFiscaisSaida.cnpjGrupoId, v.cnpjGrupoId),
    eq(notasFiscaisSaida.status, 'Negada'),
  )
  const [anterior] = await tx.select({ numero: notasFiscaisSaida.numero, status: notasFiscaisSaida.status, motivoStatus: notasFiscaisSaida.motivoStatus })
    .from(notasFiscaisSaida).where(mesmaLinha).limit(1)
  if (!anterior) throw new RecusaUsuario('A nota recusada mudou enquanto o reenvio era preparado. Atualize a tela e tente de novo.')
  const [reenvio] = await tx.update(notasFiscaisSaida)
    .set({
      status: 'Enviando', motivoStatus: null, payload: v.payload, emitidaPor: v.emitidaPor, tributacaoEditada: v.tributacaoEditada ?? null,
      chave: null, protocolo: null, linkDanfe: null, linkXml: null, dataAutorizacao: null,
      atualizadoEm: sql`now()` as unknown as Date,
    })
    .where(mesmaLinha)
    .returning({ id: notasFiscaisSaida.id })
  if (!reenvio) throw new RecusaUsuario('A nota recusada mudou enquanto o reenvio era preparado. Atualize a tela e tente de novo.')
  // O UPDATE apagou o motivo: a recusa de antes do deploy, sem log, se perderia (#347).
  // Na transação de quem chama: se o log falhar, o reenvio cai antes do envio à Nota Gateway.
  await registrarAcaoSensivel({
    tipo: 'nf_emitida', usuarioId: v.emitidaPor, grupoId: v.grupoId,
    detalhe: {
      origem: 'mova', etapa: 'reenvio', notaId: tentativa.notaId, vendaId: v.vendaId, numeroVenda: v.vendaNumero, numeroNf: anterior.numero,
      ambiente: v.ambiente, statusAnterior: anterior.status, motivoAnterior: anterior.motivoStatus,
    },
  }, tx).catch(err => {
    console.error('[nf-reenvio] o log não gravou; o reenvio foi cancelado:', motivoDoErro(err))
    throw new ReenvioSemLog()
  })
  return reenvio.id
}

/**
 * Um registro nf_emitida por envio, com o motivo: o reenvio sobrescreve o motivo
 * na linha da nota, e a recusa de cada envio só fica aqui (#347).
 */
export async function registrarEnvio(
  tx: Executor,
  envio: { usuarioId: string; grupoId: string; vendaId: string; numeroVenda: number; ambiente: Ambiente; alteracoes?: AlteracaoDaNota[] },
  nota: { id: string; numero: string | null; status: string; motivoStatus: string | null },
): Promise<void> {
  await registrarAcaoSensivel({
    tipo: 'nf_emitida', usuarioId: envio.usuarioId, grupoId: envio.grupoId,
    detalhe: {
      origem: 'mova', notaId: nota.id, vendaId: envio.vendaId, numeroVenda: envio.numeroVenda, numeroNf: nota.numero,
      ambiente: envio.ambiente, status: nota.status, motivoStatus: nota.motivoStatus,
      // Só quando a nota levou algo diferente do padrão: o envio sem edição grava o detalhe de sempre.
      ...(envio.alteracoes?.length ? { alteracoes: envio.alteracoes } : {}),
    },
  }, tx)
}

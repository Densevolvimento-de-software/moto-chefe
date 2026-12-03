// Lote da tela de metas individuais (#443): regra pura, sem banco. Cada linha passa pela mesma leitura do
// pedido de uma meta (#442). A casca grava o lote numa transação só.
import {
  lerMes, lerPedidoDeMeta, MENSAGEM_PEDIDO_INVALIDO, MENSAGEM_VENDEDOR_NAO_ENCONTRADO, type LeituraDoPedido, type PedidoDeMeta,
} from '@/lib/metas-individuais'

export type LeituraDoLote = { ok: true; pedidos: PedidoDeMeta[] } | { ok: false; erro: string }
export type ConferenciaDoLote = { ok: true } | { ok: false; erro: string }

/** Monta o pedido só com vendedor e valor da linha: o resto do objeto do navegador não entra. */
function montarPedido(linha: unknown, periodo: { ano: number; mes: number }): unknown {
  if (typeof linha !== 'object' || linha === null) return linha
  const { usuarioId, valor } = linha as Record<string, unknown>
  return { usuarioId, valor, ano: periodo.ano, mes: periodo.mes }
}

/**
 * Tudo ou nada: uma linha inválida recusa o lote inteiro e nenhum pedido sai. Ano e mês vêm do pedido: a tela
 * manda o mês corrente, mas a action aceita qualquer mês válido. Cada linha leva o mesmo ano e mês. Vendedor
 * repetido no lote é pedido inválido.
 */
export function lerLoteDeMetas(ano: unknown, mes: unknown, linhas: unknown): LeituraDoLote {
  if (!Array.isArray(linhas)) return { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO }
  const periodo = lerMes(ano, mes)
  if (!periodo.ok) return periodo
  const lidas = linhas.map(linha => lerPedidoDeMeta(montarPedido(linha, periodo)))
  const primeiroErro = lidas.find((l): l is Extract<LeituraDoPedido, { ok: false }> => !l.ok)
  if (primeiroErro) return { ok: false, erro: primeiroErro.erro }
  const pedidos = lidas.flatMap(l => (l.ok ? [l.pedido] : []))
  if (new Set(pedidos.map(p => p.usuarioId)).size !== pedidos.length) return { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO }
  return { ok: true, pedidos }
}

/** Todo vendedor do lote tem que ser do grupo ativo. Quem chama passa os ids do grupo lidos no servidor. */
export function conferirVendedoresDoLote(pedidos: PedidoDeMeta[], idsDoGrupo: string[]): ConferenciaDoLote {
  const doGrupo = new Set(idsDoGrupo)
  return pedidos.every(p => doGrupo.has(p.usuarioId)) ? { ok: true } : { ok: false, erro: MENSAGEM_VENDEDOR_NAO_ENCONTRADO }
}

export const MENSAGEM_SO_MES_CORRENTE = 'Só dá para gravar a meta do mês corrente'

/** O lote grava só o mês corrente de Brasília (quem chama passa o mês de hoje, lido no servidor), como a tela. */
export function conferirMesCorrente(periodo: { ano: number; mes: number }, hoje: { ano: number; mes: number }): ConferenciaDoLote {
  return periodo.ano === hoje.ano && periodo.mes === hoje.mes ? { ok: true } : { ok: false, erro: MENSAGEM_SO_MES_CORRENTE }
}

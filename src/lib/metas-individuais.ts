import { ehUuid } from './uuid'

// Metas individuais do vendedor (#442): regra pura, sem banco nem data atual. A casca (metas-individuais-banco.ts)
// busca e grava; a action confere login, papel e opção do grupo.

export type VendedorDoGrupo = { id: string; nome: string }
export type LinhaDaMeta = { usuarioId: string; nome: string; meta: number | null; vendido: number }
/** `valor` null quer dizer "sem meta no mês": a casca apaga a linha. */
export type PedidoDeMeta = { usuarioId: string; ano: number; mes: number; valor: number | null }
export type LeituraDoPedido = { ok: true; pedido: PedidoDeMeta } | { ok: false; erro: string }

// admin_rede chega aqui como admin_socio (usuarioDaRede, grupos-liberados.ts): a lista não precisa dele.
const PAPEIS_QUE_DEFINEM = ['admin_geral', 'admin_socio']
const LIMITE_DA_META = 9_999_999_999.99 // numeric(12,2) do banco

// Menu, página e action usam esta rota (#443): a tela de definir as metas do mês, em Gestão > Metas.
export const ROTA_DEFINIR_METAS_INDIVIDUAIS = '/admin/metas/individuais'

export const MENSAGEM_PEDIDO_INVALIDO = 'Pedido inválido'
// A mesma frase para id que não é do grupo e id inexistente: a resposta não revela que a pessoa existe.
export const MENSAGEM_VENDEDOR_NAO_ENCONTRADO = 'Vendedor não encontrado'
export const MENSAGEM_ANO_INVALIDO = 'Ano inválido'
export const MENSAGEM_MES_INVALIDO = 'Mês inválido'
export const MENSAGEM_META_INVALIDA = 'Meta inválida: informe um valor em reais, sem negativo'

export function podeDefinirMetas(papel: string): boolean {
  return PAPEIS_QUE_DEFINEM.includes(papel)
}

export function lerMes(ano: unknown, mes: unknown): { ok: true; ano: number; mes: number } | { ok: false; erro: string } {
  if (!Number.isInteger(ano) || (ano as number) < 2020 || (ano as number) > 2100) return { ok: false, erro: MENSAGEM_ANO_INVALIDO }
  if (!Number.isInteger(mes) || (mes as number) < 1 || (mes as number) > 12) return { ok: false, erro: MENSAGEM_MES_INVALIDO }
  return { ok: true, ano: ano as number, mes: mes as number }
}

/**
 * Vazio, nulo ou zero viram null (apagar). Arredonda para centavos antes de decidir: abaixo de meio centavo
 * vira zero e também apaga, em vez de chegar ao banco como 0 (que o check do numeric recusa).
 */
function lerValor(valor: unknown): { ok: true; valor: number | null } | { ok: false; erro: string } {
  if (valor === null || valor === undefined || valor === '') return { ok: true, valor: null }
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0 || valor > LIMITE_DA_META) {
    return { ok: false, erro: MENSAGEM_META_INVALIDA }
  }
  const centavos = Math.round(valor * 100) / 100
  return { ok: true, valor: centavos === 0 ? null : centavos }
}

/**
 * Lê o pedido do navegador campo a campo: só usuário, ano, mês e valor saem daqui. Grupo, autor e datas são
 * do servidor e nunca vêm deste objeto.
 */
export function lerPedidoDeMeta(entrada: unknown): LeituraDoPedido {
  if (typeof entrada !== 'object' || entrada === null) return { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO }
  const { usuarioId, ano, mes, valor } = entrada as Record<string, unknown>
  if (typeof usuarioId !== 'string' || !ehUuid(usuarioId)) return { ok: false, erro: MENSAGEM_VENDEDOR_NAO_ENCONTRADO }
  const mesLido = lerMes(ano, mes)
  if (!mesLido.ok) return mesLido
  const valorLido = lerValor(valor)
  if (!valorLido.ok) return valorLido
  return { ok: true, pedido: { usuarioId, ano: mesLido.ano, mes: mesLido.mes, valor: valorLido.valor } }
}

/** Uma linha por vendedor do grupo, com a meta do mês (ou null) e o já vendido (0 se não vendeu). */
export function montarLinhasDoMes(
  vendedores: VendedorDoGrupo[],
  metas: Map<string, number>,
  vendidos: Map<string, number>,
): LinhaDaMeta[] {
  return vendedores.map(v => ({
    usuarioId: v.id,
    nome: v.nome,
    meta: metas.get(v.id) ?? null,
    vendido: vendidos.get(v.id) ?? 0,
  }))
}

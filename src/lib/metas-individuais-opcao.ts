// Opção "metas individuais" do grupo (#441): leitura pura do pedido. Sem banco: a gravação fica em
// metas-individuais-opcao-banco.ts. Só o grupo e o desejo (ligada) passam; o resto do objeto é ignorado.
import { ehUuid } from './uuid'

export const ROTA_METAS_INDIVIDUAIS = '/admin/metas-individuais'
// Título único da tela da rota acima (menu e cabeçalho); a rota não muda. Decisão do Luis (#511).
export const TITULO_METAS_E_COMISSAO = 'Metas e comissão'
// Mesma frase para grupo inválido e inexistente: a resposta não diz o que existe.
export const MENSAGEM_GRUPO_NAO_ENCONTRADO = 'Grupo não encontrado'
export const MENSAGEM_PEDIDO_INVALIDO = 'Pedido inválido'

export type PedidoDeOpcao = { grupoId: string; ligada: boolean }
export type LeituraDoPedido = { ok: true; pedido: PedidoDeOpcao } | { ok: false; erro: string }

export function lerPedidoDeOpcao(entrada: unknown): LeituraDoPedido {
  if (typeof entrada !== 'object' || entrada === null) return { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO }
  const { grupoId, ligada } = entrada as Record<string, unknown>
  if (typeof grupoId !== 'string' || !ehUuid(grupoId)) return { ok: false, erro: MENSAGEM_GRUPO_NAO_ENCONTRADO }
  if (typeof ligada !== 'boolean') return { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO }
  return { ok: true, pedido: { grupoId, ligada } }
}

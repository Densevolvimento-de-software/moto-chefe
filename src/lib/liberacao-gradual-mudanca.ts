// Regra pura da gravação da Liberação gradual (#364, ADR-0022): lê o pedido só com os campos da tela e
// decide o que gravar a partir do estado de agora. Sem banco: a gravação fica em liberacao-gradual-gravacao.ts.
import { ehChaveDaLista, ehFormatoDeChave, type ChaveLiberacao, type EstadoLiberacao } from './liberacao-gradual-lista'
import type { LinhaLiberacao } from './liberacao-gradual-regra'
import { ehUuid } from './uuid'

export const ROTA_LIBERACAO_GRADUAL = '/admin/liberacao-gradual'
// Mesma frase para grupo inválido e inexistente: a resposta não diz o que existe.
export const MENSAGEM_FUNCAO_NAO_ENCONTRADA = 'Função não encontrada'
export const MENSAGEM_ESTADO_INVALIDO = 'Estado inválido'
export const MENSAGEM_GRUPO_NAO_ENCONTRADO = 'Grupo não encontrado'
export const MENSAGEM_PEDIDO_INVALIDO = 'Pedido inválido'
export const MENSAGEM_FUNCAO_NO_CODIGO = 'Esta função ainda está no código. Ela só pode ser excluída depois de sair dele.'
export const MENSAGEM_TODOS_JA_VEEM = 'Todos os grupos já veem esta função. Para escolher grupo a grupo, desligue primeiro.'

// 'escolhidos' nunca vem do navegador: só nasce quando se marca o primeiro grupo.
export type EstadoPedido = 'todos' | 'desligada'
export type PedidoDeEstado = { chave: ChaveLiberacao; estado: EstadoPedido }
export type PedidoDeGrupo = { chave: ChaveLiberacao; grupoId: string; ligado: boolean }
export type PedidoDeExclusao = { chave: string }
export type Leitura<T> = { ok: true; pedido: T } | { ok: false; erro: string }
export type Plano =
  | { tipo: 'recusa'; erro: string }
  | { tipo: 'nada' }
  | { tipo: 'estado'; de: EstadoLiberacao; para: EstadoPedido; gruposApagados: number }
  | { tipo: 'grupo'; de: EstadoLiberacao; ligado: boolean }

const falha = (erro: string): { ok: false; erro: string } => ({ ok: false, erro })

function comoObjeto(entrada: unknown): Record<string, unknown> | null {
  return typeof entrada === 'object' && entrada !== null && !Array.isArray(entrada) ? entrada as Record<string, unknown> : null
}

function lerChave(e: Record<string, unknown>): ChaveLiberacao | null {
  return typeof e.chave === 'string' && ehChaveDaLista(e.chave) ? e.chave : null
}

export function lerPedidoDeEstado(entrada: unknown): Leitura<PedidoDeEstado> {
  const e = comoObjeto(entrada)
  if (!e) return falha(MENSAGEM_PEDIDO_INVALIDO)
  const chave = lerChave(e)
  if (!chave) return falha(MENSAGEM_FUNCAO_NAO_ENCONTRADA)
  if (e.estado !== 'todos' && e.estado !== 'desligada') return falha(MENSAGEM_ESTADO_INVALIDO)
  return { ok: true, pedido: { chave, estado: e.estado } }
}

export function lerPedidoDeGrupo(entrada: unknown): Leitura<PedidoDeGrupo> {
  const e = comoObjeto(entrada)
  if (!e) return falha(MENSAGEM_PEDIDO_INVALIDO)
  const chave = lerChave(e)
  if (!chave) return falha(MENSAGEM_FUNCAO_NAO_ENCONTRADA)
  if (typeof e.grupoId !== 'string' || !ehUuid(e.grupoId)) return falha(MENSAGEM_GRUPO_NAO_ENCONTRADO)
  if (typeof e.ligado !== 'boolean') return falha(MENSAGEM_PEDIDO_INVALIDO)
  return { ok: true, pedido: { chave, grupoId: e.grupoId, ligado: e.ligado } }
}

// Excluir vale só para chave que a lista do código não tem mais: por isso o pedido leva a chave como texto, e só no
// formato das chaves (mesma frase de "não encontrada" para o que está fora dele).
export function lerPedidoDeExclusao(entrada: unknown): Leitura<PedidoDeExclusao> {
  const e = comoObjeto(entrada)
  if (!e) return falha(MENSAGEM_PEDIDO_INVALIDO)
  if (!ehFormatoDeChave(e.chave)) return falha(MENSAGEM_FUNCAO_NAO_ENCONTRADA)
  if (ehChaveDaLista(e.chave)) return falha(MENSAGEM_FUNCAO_NO_CODIGO)
  return { ok: true, pedido: { chave: e.chave } }
}

const estadoDe = (atual: LinhaLiberacao | undefined): EstadoLiberacao => atual?.estado ?? 'desligada'

// Ligar para todos e desligar apagam os grupos marcados (decisões do Luis de 01/12/2026, #364).
export function planejarEstado(atual: LinhaLiberacao | undefined, pedido: PedidoDeEstado): Plano {
  const de = estadoDe(atual)
  const gruposApagados = atual?.gruposEscolhidos.length ?? 0
  if (de === pedido.estado && gruposApagados === 0) return { tipo: 'nada' }
  return { tipo: 'estado', de, para: pedido.estado, gruposApagados }
}

// Marcar o 1º grupo numa função desligada liga só para ele; com "todos" não se escolhe grupo (desligue antes).
export function planejarGrupo(atual: LinhaLiberacao | undefined, pedido: PedidoDeGrupo): Plano {
  const de = estadoDe(atual)
  if (de === 'todos') return { tipo: 'recusa', erro: MENSAGEM_TODOS_JA_VEEM }
  const jaMarcado = atual?.gruposEscolhidos.includes(pedido.grupoId) ?? false
  if (jaMarcado === pedido.ligado) return { tipo: 'nada' }
  return { tipo: 'grupo', de, ligado: pedido.ligado }
}

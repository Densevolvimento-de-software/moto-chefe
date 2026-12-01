import { ehChaveDaLista, ehEstado, type ChaveLiberacao, type EstadoLiberacao } from './liberacao-gradual-lista'

export type LinhaLiberacao = { estado: EstadoLiberacao; gruposEscolhidos: readonly string[] }

// Sem linha vale desligada: a liberação nasce desligada em todo ambiente.
export function liberadaNoGrupo(linha: LinhaLiberacao | undefined, grupoId: string): boolean {
  if (!linha) return false
  if (linha.estado === 'todos') return true
  if (linha.estado === 'escolhidos') return linha.gruposEscolhidos.includes(grupoId)
  return false
}

// Só entra no mapa o que está na lista do código: chave órfã no banco não tem dono e é ignorada.
export function montarLinhas(
  estados: readonly { chave: string; estado: string }[],
  escolhidos: readonly { chave: string; grupoId: string }[],
): Map<ChaveLiberacao, LinhaLiberacao> {
  return new Map(
    estados
      .filter((e): e is { chave: ChaveLiberacao; estado: EstadoLiberacao } => ehChaveDaLista(e.chave) && ehEstado(e.estado))
      .map((e): [ChaveLiberacao, LinhaLiberacao] => [e.chave, {
        estado: e.estado,
        gruposEscolhidos: escolhidos.filter(x => x.chave === e.chave).map(x => x.grupoId),
      }]),
  )
}

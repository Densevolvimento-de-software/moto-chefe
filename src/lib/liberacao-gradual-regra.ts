import { ehChaveDaLista, ehEstado, type ChaveLiberacao, type EstadoLiberacao } from './liberacao-gradual-lista'

// Quanto tempo a leitura de cada servidor fica na memória: ligar ou desligar vale em até esse tempo (a tela cita o valor).
export const JANELA_LIBERACOES_MS = 30_000

export type LinhaLiberacao = { estado: EstadoLiberacao; gruposEscolhidos: readonly string[] }

// Sem linha vale desligada: a liberação nasce desligada em todo ambiente.
export function liberadaNoGrupo(linha: LinhaLiberacao | undefined, grupoId: string): boolean {
  if (!linha) return false
  if (linha.estado === 'todos') return true
  if (linha.estado === 'escolhidos') return linha.gruposEscolhidos.includes(grupoId)
  return false
}

export type LinhaDoBanco = { chave: string; estado: string; grupoId: string | null }

// Uma linha por chave de liberação; grupoId nulo (liberação sem grupos) não entra na lista.
// Só entra o que está na lista do código: chave órfã no banco não tem dono e é ignorada.
export function montarLinhas(linhas: readonly LinhaDoBanco[]): Map<ChaveLiberacao, LinhaLiberacao> {
  const validas = linhas.filter(
    (l): l is { chave: ChaveLiberacao; estado: EstadoLiberacao; grupoId: string | null } =>
      ehChaveDaLista(l.chave) && ehEstado(l.estado),
  )
  const chaves = [...new Set(validas.map(l => l.chave))]
  return new Map(chaves.map((chave): [ChaveLiberacao, LinhaLiberacao] => {
    const mesmaChave = validas.filter(l => l.chave === chave)
    return [chave, {
      estado: mesmaChave[0].estado,
      gruposEscolhidos: mesmaChave.flatMap(l => (l.grupoId ? [l.grupoId] : [])),
    }]
  }))
}

// Frase única de menu, página e ação quando a liberação está desligada para o grupo (#363).
export const MENSAGEM_LIBERACAO_DESLIGADA = 'Esta função não está disponível'

// Regra pura da tela Liberação gradual (#364): o que cada função mostra, como a lista filtra e o que a confirmação
// diz antes de gravar. A tela fala "função" e "grupos veem"; o estado interno "escolhidos" nunca aparece nela.
import type { ChaveLiberacao, EstadoLiberacao } from './liberacao-gradual-lista'
import { JANELA_LIBERACOES_MS, type LinhaLiberacao } from './liberacao-gradual-regra'
import type { EstadoPedido } from './liberacao-gradual-mudanca'
import { semAcento } from './usuarios-filtro'

export type EstadoNaTela = 'ninguem' | 'alguns' | 'todos'
export type FuncaoDaTela = { chave: ChaveLiberacao; nome: string; estado: EstadoLiberacao; gruposMarcados: number }
export type TipoDeConfirmacao = 'todos' | 'desligar'
export type FiltroDeFuncoes = { estado: EstadoNaTela | ''; busca: string }

export const NOME_DO_ESTADO: Record<EstadoNaTela, string> = { ninguem: 'Ninguém vê ainda', alguns: 'Alguns grupos veem', todos: 'Todos veem' }
export const ESTADO_DO_PEDIDO: Record<TipoDeConfirmacao, EstadoPedido> = { todos: 'todos', desligar: 'desligada' }

export const SEGUNDOS = JANELA_LIBERACOES_MS / 1000

// Uma função por item da lista do código; sem linha no banco vale desligada. Só grupo da lista da tela conta como marcado.
export function montarFuncoes(
  lista: readonly { chave: ChaveLiberacao; nome: string }[],
  linhas: ReadonlyMap<ChaveLiberacao, LinhaLiberacao>,
  idsDaLista: ReadonlySet<string>,
): FuncaoDaTela[] {
  return lista.map(({ chave, nome }) => {
    const linha = linhas.get(chave)
    return {
      chave, nome,
      estado: linha?.estado ?? 'desligada',
      gruposMarcados: linha ? linha.gruposEscolhidos.filter(id => idsDaLista.has(id)).length : 0,
    }
  })
}

export function estadoNaTela(f: FuncaoDaTela): EstadoNaTela {
  if (f.estado === 'todos') return 'todos'
  return f.estado === 'escolhidos' && f.gruposMarcados > 0 ? 'alguns' : 'ninguem'
}

export function situacao(f: FuncaoDaTela, totalDeGrupos: number): string {
  const estado = estadoNaTela(f)
  if (estado !== 'alguns') return NOME_DO_ESTADO[estado]
  return `${f.gruposMarcados} de ${totalDeGrupos} ${f.gruposMarcados === 1 ? 'grupos vê' : 'grupos veem'}`
}

export function filtrarFuncoes(funcoes: readonly FuncaoDaTela[], filtro: FiltroDeFuncoes): FuncaoDaTela[] {
  const busca = semAcento(filtro.busca.trim())
  return funcoes.filter(f => (!filtro.estado || estadoNaTela(f) === filtro.estado) && semAcento(f.nome).includes(busca))
}

export function textoDaConfirmacao(tipo: TipoDeConfirmacao, f: FuncaoDaTela, totalDeGrupos: number) {
  if (tipo === 'todos') {
    const quem = totalDeGrupos === 1 ? 'O grupo passa' : `Os ${totalDeGrupos} grupos passam`
    return {
      titulo: `Ligar ${f.nome} para todos?`,
      texto: `${quem} a ver a função em até ${SEGUNDOS} segundos. Grupo novo também vai ver.`,
      botao: 'Ligar para todos', enviando: 'Ligando',
    }
  }
  const depois = estadoNaTela(f) === 'alguns' ? 'Os grupos ligados hoje são desmarcados.' : 'Para voltar, é só ligar de novo.'
  return {
    titulo: `Desligar ${f.nome}?`,
    texto: `Ninguém mais vê a função, em até ${SEGUNDOS} segundos. ${depois}`,
    botao: 'Desligar', enviando: 'Desligando',
  }
}

// Falha ao gravar: diz o motivo quando o servidor deu um (frase fixa da action) e que nada mudou.
export function fraseDaFalha(motivo?: string): string {
  return motivo
    ? `Não deu para salvar: ${motivo.replace(/\.$/, '')}. Nada mudou. Tente de novo.`
    : 'Não deu para salvar. Nada mudou. Tente de novo.'
}

// Regra pura da tela Liberação gradual (#364): o que cada função mostra, como a lista filtra e o que a confirmação
// diz antes de gravar. A tela fala "função" e "grupos veem"; o estado interno "escolhidos" nunca aparece nela.
import type { ChaveLiberacao, EstadoLiberacao } from './liberacao-gradual-lista'
import { JANELA_LIBERACOES_MS, type LinhaLiberacao } from './liberacao-gradual-regra'
import type { EstadoPedido } from './liberacao-gradual-mudanca'
import { normalizar } from './pesquisa-telas'

export type EstadoNaTela = 'ninguem' | 'alguns' | 'todos'
// idsMarcados: só os grupos marcados que estão na lista da tela (ativos, de Conta ativa).
export type FuncaoDaTela = { chave: ChaveLiberacao; nome: string; estado: EstadoLiberacao; idsMarcados: readonly string[] }
export type GrupoDaTela = { id: string; nome: string; contaId: string; contaNome: string }
export type GruposDaConta = { contaId: string; contaNome: string; grupos: GrupoDaTela[] }
export type FiltroDeGrupos = { contaId: string; ve: '' | 'sim' | 'nao'; busca: string }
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
      idsMarcados: linha ? linha.gruposEscolhidos.filter(id => idsDaLista.has(id)) : [],
    }
  })
}

export function estadoNaTela(f: FuncaoDaTela): EstadoNaTela {
  if (f.estado === 'todos') return 'todos'
  return f.estado === 'escolhidos' && f.idsMarcados.length > 0 ? 'alguns' : 'ninguem'
}

export function situacao(f: FuncaoDaTela, totalDeGrupos: number): string {
  const estado = estadoNaTela(f)
  if (estado !== 'alguns') return NOME_DO_ESTADO[estado]
  return `${f.idsMarcados.length} de ${totalDeGrupos} ${f.idsMarcados.length === 1 ? 'grupos vê' : 'grupos veem'}`
}

export function filtrarFuncoes(funcoes: readonly FuncaoDaTela[], filtro: FiltroDeFuncoes): FuncaoDaTela[] {
  const busca = normalizar(filtro.busca)
  return funcoes.filter(f => (!filtro.estado || estadoNaTela(f) === filtro.estado) && normalizar(f.nome).includes(busca))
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

// ---- Grupos na folha ----
export const EFEITO_DO_GRUPO = `O grupo que você ligar passa a ver a função em até ${SEGUNDOS} segundos. Se desligar, ele deixa de ver.`

// Em "todos" todo grupo vê; em "escolhidos" só o marcado (a mesma regra de liberadaNoGrupo, sobre o que a tela já tem).
export const veGrupo = (f: FuncaoDaTela, grupoId: string): boolean =>
  f.estado === 'todos' || (f.estado === 'escolhidos' && f.idsMarcados.includes(grupoId))

// `emFoco`: grupos que acabaram de ser mexidos. Ficam na lista mesmo fora do "vê ou não vê" enquanto o "Salvo" deles está
// na tela; senão o grupo sumiria levando o "Salvo" junto. Conta e busca continuam valendo.
export function filtrarGrupos(grupos: readonly GrupoDaTela[], f: FuncaoDaTela, filtro: FiltroDeGrupos, emFoco: ReadonlySet<string> = new Set()): GrupoDaTela[] {
  const busca = normalizar(filtro.busca)
  return grupos.filter(g =>
    (!filtro.contaId || g.contaId === filtro.contaId)
    && (!filtro.ve || emFoco.has(g.id) || (filtro.ve === 'sim') === veGrupo(f, g.id))
    && (normalizar(g.nome).includes(busca) || normalizar(g.contaNome).includes(busca)))
}

export function agruparPorConta(grupos: readonly GrupoDaTela[]): GruposDaConta[] {
  return opcoesDeConta(grupos).map(c => ({ contaId: c.id, contaNome: c.nome, grupos: grupos.filter(g => g.contaId === c.id) }))
}

export function opcoesDeConta(grupos: readonly GrupoDaTela[]): { id: string; nome: string }[] {
  return [...new Map(grupos.map(g => [g.contaId, g.contaNome])).entries()].map(([id, nome]) => ({ id, nome }))
}

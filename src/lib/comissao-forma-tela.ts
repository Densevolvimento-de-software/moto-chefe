// Regras da tela de forma da comissão e do simulador (#511): textos e a opção de cada grupo. Pura: o mês atual vem de quem chama.
import { descreverForma, ehTrocaPendente, FORMAS_COMISSAO, situacaoDaForma, type FormaComissao, type LinhaDeForma } from '@/lib/comissao-forma'
import { rotuloMes } from '@/lib/folha-tela'
import type { GrupoNaTela } from '@/lib/metas-individuais-opcao-tela'
import type { GrupoComFormas } from '@/lib/metas-individuais-opcao-banco'

// `formaDeHoje` é o código da forma vigente: a escolha se compara com ela, como no servidor.
export type FormaNaTela = { atual: string; desde: string; pendente: string | null; escolhaInicial: FormaComissao; formaDeHoje: FormaComissao }
export type GrupoComOpcoes = GrupoNaTela & { forma: FormaNaTela; simuladorLigado: boolean }

// Só o que esta entrega: a forma fica guardada. O cálculo do painel e da Folha muda em entregas seguintes,
// então a descrição não promete base de cálculo que ainda não existe na tela de comissão.
const DESCRICAO_DA_FORMA: Record<FormaComissao, string> = {
  sem_forma: 'Nenhuma forma escolhida para o grupo.',
  forma_1: 'Base da comissão: valor cheio das motos.',
  forma_2: 'Base da comissão: valor líquido, descontadas as taxas de cartão.',
}

// A linha mostra a escolha local por cima da forma do servidor, até a página nova chegar. Escolher a forma de hoje
// não é troca pendente: a mesma regra do servidor (ehTrocaPendente) decide.
export function formaComEscolha(forma: FormaNaTela, escolhida: FormaComissao | undefined, mesDaVigencia: string): FormaNaTela {
  if (escolhida === undefined) return forma
  if (!ehTrocaPendente(forma.formaDeHoje, escolhida)) return { ...forma, pendente: null, escolhaInicial: forma.formaDeHoje }
  return { ...forma, pendente: textoDaTrocaPendente(escolhida, mesDaVigencia), escolhaInicial: escolhida }
}

export function textoDaTrocaPendente(forma: FormaComissao, mes: string): string {
  return `A partir de ${rotuloMes(mes)}: ${descreverForma(forma)}`
}

export function formaNaTela(linhas: readonly LinhaDeForma[], mes: string): FormaNaTela {
  const situacao = situacaoDaForma(linhas, mes)
  return {
    atual: descreverForma(situacao.atual.forma),
    desde: situacao.atual.desdeMes ? `Desde ${rotuloMes(situacao.atual.desdeMes)}` : 'Desde o início',
    pendente: situacao.proxima ? textoDaTrocaPendente(situacao.proxima.forma, situacao.proxima.mes) : null,
    // A escolha do diálogo começa pela forma que vale a partir do mês seguinte: a pendente, se houver, senão a atual.
    escolhaInicial: situacao.proxima?.forma ?? situacao.atual.forma,
    formaDeHoje: situacao.atual.forma,
  }
}

// Cada grupo leva a própria forma e o próprio simulador, que vêm na mesma linha da consulta: nada se junta por id.
export function opcoesDaTela(grupos: GrupoComFormas[], mes: string): GrupoComOpcoes[] {
  return grupos.map(({ linhas, ...grupo }) => ({ ...grupo, forma: formaNaTela(linhas, mes) }))
}

export function textoDaTrocaDeForma(nomeDoGrupo: string, vigencia: string) {
  return {
    titulo: `Trocar a forma da comissão de ${nomeDoGrupo}?`,
    aviso: `Vale a partir de ${rotuloMes(vigencia)}. Os meses passados não mudam.`,
    opcoes: FORMAS_COMISSAO.map(forma => ({ forma, rotulo: descreverForma(forma), descricao: DESCRICAO_DA_FORMA[forma] })),
    rotuloEnviar: 'Confirmar troca',
  }
}

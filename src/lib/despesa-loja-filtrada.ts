// O card "Despesas Operacionais" do /financeiro quando há UMA loja no filtro.
//
// A página lê as despesas do grupo inteiro, e o recorte `linhasDaLojaFiltrada` traz a
// despesa da loja filtrada mais o balde da estrutura da empresa (contabilidade,
// pró-labore, sistema). Somar os dois faz a loja filtrada carregar sozinha a
// estrutura do grupo inteiro: o card de uma loja chegou a mostrar três vezes o que a
// tabela de resultado por loja mostrava para ela no mesmo mês, e os cards das lojas,
// abertos um a um, somavam quase quatro vezes a despesa do mês.
//
// A conta certa já existia em calcularResultadoPorLoja: despesa própria mais a
// fatia da estrutura proporcional ao faturamento. Aqui só lemos a linha daquela
// loja, pra o card e a tabela saírem da MESMA fonte e não poderem divergir de novo.

import type { TotalDespesas } from './despesas-operacionais'
import type { ResumoResultado } from './resultado-por-loja'

/** Linha que representa a fatia da estrutura no detalhamento por categoria. */
export const CATEGORIA_RATEIO = 'Rateio da estrutura (geral)'

export type DespesaDaLoja = {
  /** própria + rateada — é o número do card. */
  total: number
  /** O que o Importar do Banco atribuiu a esta loja, mais o caixa dela. */
  propria: number
  /** A fatia da despesa sem loja que coube a esta loja. */
  rateada: number
  /** Categorias próprias + a linha do rateio, da maior pra menor. Soma `total`. */
  porCategoria: { categoria: string; total: number }[]
}

/**
 * O recorte que a loja filtrada enxerga: as linhas dela mais as sem loja (a despesa geral). O Financeiro lê as despesas do
 * grupo inteiro, porque o rateio é uma conta do grupo, e recorta aqui o que os cartões da loja mostram. `null` = sem filtro.
 */
export function linhasDaLojaFiltrada<T extends { lojaId: string | null }>(linhas: T[], lojaId: string | null): T[] {
  return lojaId === null ? linhas : linhas.filter(l => l.lojaId === lojaId || l.lojaId === null)
}

export function despesaDaLojaFiltrada(
  resumo: TotalDespesas,
  resultado: ResumoResultado,
  lojaId: string,
): DespesaDaLoja {
  const linha = resultado.lojas.find(l => l.lojaId === lojaId)

  // Loja fora da tabela de resultado (não é loja de venda, como o Galpão Matriz
  // em alguns recortes) não recebe rateio — mostrar a estrutura inteira nela
  // seria repetir exatamente o erro que esta função existe pra evitar.
  const propria = linha?.despesaPropria ?? resumo.porLoja.get(lojaId) ?? 0
  const rateada = linha?.despesaRateada ?? 0

  const porCategoria = [...(resumo.porCategoriaPorLoja.get(lojaId) ?? [])]
  if (rateada > 0) porCategoria.push({ categoria: CATEGORIA_RATEIO, total: rateada })
  porCategoria.sort((a, b) => b.total - a.total)

  return { total: propria + rateada, propria, rateada, porCategoria }
}

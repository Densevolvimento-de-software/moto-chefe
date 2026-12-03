// Simulador de ganhos do vendedor pela forma do grupo (#515). Pura: sem banco e sem data atual.
import { centavos } from './centavos'
import type { FormaComissao } from './comissao-forma'
import { calcularPremiacao, ordenarFaixas, type Faixa } from './premiacao'

export type BaseDoSimulador = { forma: FormaComissao; cheio: number; liquido: number }

// Forma 1 parte do cheio, a base do card Comissão; as outras, do líquido (como hoje).
export const valorInicialDoSimulador = ({ forma, cheio, liquido }: BaseDoSimulador): number =>
  forma === 'forma_1' ? cheio : liquido

// A OTE é paga sobre o líquido (ADR-0025): na forma 1, o valor simulado vira líquido pela proporção do mês.
// Sem cheio não há proporção: usa o valor como está.
export const fatorDaPremiacao = ({ forma, cheio, liquido }: BaseDoSimulador): number =>
  forma === 'forma_1' && cheio > 0 ? liquido / cheio : 1

// Sem forma, o percentual é o do cadastro (como hoje). Nas formas 1 e 2, a regra de moto própria; sem regra, null.
export const percentualDoSimulador = (forma: FormaComissao, regra: number | null, doCadastro: number): number | null =>
  forma === 'sem_forma' ? doCadastro : regra

export type ResultadoSimulacao = { comissao: number | null; premiacao: number; total: number }

// Sem regra (comissão null), o total é só a premiação: nunca R$ 0,00 como se fosse comissão.
export function simularGanhos(
  valor: number,
  p: { percentual: number | null; fator: number },
  faixas: Faixa[],
): ResultadoSimulacao {
  const premiacao = calcularPremiacao(centavos(valor * p.fator), faixas)
  const comissao = p.percentual === null ? null : centavos((valor * p.percentual) / 100)
  return { comissao, premiacao, total: centavos((comissao ?? 0) + premiacao) }
}

export type EntradaDoSimulador = {
  isVendedor: boolean
  ligado: boolean          // opção do grupo (grupos.simulador_comissao_ligado)
  forma: FormaComissao
  cheio: number
  liquido: number
  regra: number | null     // percentual de moto própria no mês (null = sem regra)
  doCadastro: number       // percentual do cadastro, usado sem forma
}
export type ParamsDoSimulador = { valorInicial: number; percentual: number | null; fatorPremiacao: number }

// Quem decide o simulador do painel: sem simulador (null) para quem não é vendedor ou com a opção desligada.
export function paramsDoSimulador(e: EntradaDoSimulador): ParamsDoSimulador | null {
  if (!e.isVendedor || !e.ligado) return null
  const base = { forma: e.forma, cheio: e.cheio, liquido: e.liquido }
  return {
    valorInicial: valorInicialDoSimulador(base),
    percentual: percentualDoSimulador(e.forma, e.regra, e.doCadastro),
    fatorPremiacao: fatorDaPremiacao(base),
  }
}

// Próxima faixa que o slider ainda não alcançou. O limite é do líquido (valor x fator), então em valor cheio é limite / fator.
// Sem fator (líquido zero), a faixa nunca é alcançada: sem aviso.
export function proximaFaixaDoSimulador(valor: number, faixas: Faixa[], fator: number): { faltam: number; premiacao: number } | null {
  if (fator <= 0) return null
  const f = ordenarFaixas(faixas).find(x => parseFloat(x.valorMinimoVendas) > valor * fator)
  if (!f) return null
  return { faltam: centavos(parseFloat(f.valorMinimoVendas) / fator - valor), premiacao: parseFloat(f.premiacao) }
}

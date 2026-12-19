// Saúde financeira do MOVA (#971): conta lojas e cobranças do mês. Puro (sem banco nem relógio): a leitura
// (`leitura.ts`) traz as linhas e a tela mostra o que sai daqui.
import { centavos } from '@/lib/centavos'
import { mesBrt } from '@/lib/data-venda'
import { competencia } from '@/lib/mensalidade/regras'

type SituacaoLoja = 'elegivel' | 'cd' | 'isenta' | 'sem_ficha' | 'sem_valor' | 'sem_primeiro_acesso' | 'outro'

/** Loja ativa de grupo ativo. `elegivel` vem do SQL de `lojaCobravel`: é o critério do cron, o resto só diz por que não. */
export type LojaLida = {
  id: string
  nome: string
  tipo: 'loja' | 'cd'
  isento: boolean
  teve_primeiro_acesso: boolean
  tem_ficha: boolean
  tem_valor: boolean
  elegivel: boolean
}

/** Mensalidade não cancelada do mês. `vencimento` é data pura 'AAAA-MM-DD'; os valores são o numeric do banco, em texto. */
export type CobrancaLida = {
  loja_id: string
  status: 'aberta' | 'paga'
  vencimento: string
  valor: string
  taxa_implantacao: string
  acrescimo: string
}

/** Adesão aberta ou paga (a cancelada não vem). `pago_em` é o instante do pagamento. */
export type AdesaoLida = { loja_id: string; status: 'aberta' | 'paga'; valor: string; pago_em: string | null }

export type LeituraSaudeFinanceira = { lojas: LojaLida[]; cobrancas: CobrancaLida[]; adesoes: AdesaoLida[] }

type EstadoCobranca = 'paga' | 'a_vencer' | 'vencida'

export type LinhaDaTabela = {
  lojaId: string
  nome: string
  mensalidade: EstadoCobranca | 'sem_cobranca'
  vencimento: string | null
  recorrente: number | null
  adesao: 'paga' | 'aberta' | 'sem_adesao'
  adesaoPagaEm: string | null
}

export type Resumo = {
  competencia: string
  lojas: {
    ativas: number; cds: number; isentas: number; elegiveis: number
    semFicha: number; semValor: number; semPrimeiroAcesso: number; outros: number; pendentes: number
  }
  mensalidades: { cobradas: number; pagas: number; abertas: number; aVencer: number; vencidas: number; elegiveisSemCobranca: number }
  recorrente: { cobrado: number; pago: number; aberto: number; aVencer: number; vencido: number }
  acrescimo: { cobrado: number; pago: number }
  implantacao: {
    embutida: number; embutidaPaga: number
    adesoesPagas: { qtd: number; valor: number }; adesoesAbertas: { qtd: number; valor: number }
  }
  tabela: LinhaDaTabela[]
}

/**
 * Por que a loja está onde está. Só `elegivel` decide; os outros motivos apenas nomeiam por que ela não cobra. Se o critério do
 * cron (`lojaCobravel`) ganhar uma condição que não está aqui, a loja cai em `outro` e a tela segue de pé, em vez de estourar.
 */
function situacaoDaLoja(l: LojaLida): SituacaoLoja {
  if (l.elegivel) return 'elegivel'
  if (l.tipo === 'cd') return 'cd'
  if (l.isento) return 'isenta'
  if (!l.tem_ficha) return 'sem_ficha'
  if (!l.tem_valor) return 'sem_valor'
  if (!l.teve_primeiro_acesso) return 'sem_primeiro_acesso'
  return 'outro'
}

const estadoDaCobranca = (c: CobrancaLida, hoje: string): EstadoCobranca =>
  c.status === 'paga' ? 'paga' : c.vencimento < hoje ? 'vencida' : 'a_vencer'

const recorrenteDe = (c: CobrancaLida) => centavos(Number(c.valor) - Number(c.taxa_implantacao))
const somar = (valores: number[]) => valores.reduce((total, v) => centavos(total + v), 0)

/**
 * Os totais contam todas as mensalidades não canceladas do mês, de loja elegível ou não; a tabela só as elegíveis.
 * `hoje` é o dia de Brasília ('AAAA-MM-DD'): dele saem a competência e o que já venceu.
 */
export function resumirSaudeFinanceira({ lojas, cobrancas, adesoes }: LeituraSaudeFinanceira, hoje: string): Resumo {
  const mes = competencia(hoje)
  const situacoes = lojas.map(loja => ({ loja, situacao: situacaoDaLoja(loja) }))
  const quantas = (s: SituacaoLoja) => situacoes.filter(x => x.situacao === s).length
  const doMes = cobrancas.map(c => ({ ...c, estado: estadoDaCobranca(c, hoje), recorrente: recorrenteDe(c) }))
  const por = (estado: EstadoCobranca) => doMes.filter(c => c.estado === estado)
  const adesoesPagas = adesoes.filter(a => a.status === 'paga' && a.pago_em !== null && mesBrt(new Date(a.pago_em)) === mes)
  const adesoesAbertas = adesoes.filter(a => a.status === 'aberta')
  const elegiveis = situacoes.filter(x => x.situacao === 'elegivel').map(x => x.loja)

  return {
    competencia: mes,
    lojas: {
      ativas: lojas.filter(l => l.tipo === 'loja').length,
      cds: quantas('cd'),
      isentas: quantas('isenta'),
      elegiveis: elegiveis.length,
      semFicha: quantas('sem_ficha'),
      semValor: quantas('sem_valor'),
      semPrimeiroAcesso: quantas('sem_primeiro_acesso'),
      outros: quantas('outro'),
      pendentes: quantas('sem_ficha') + quantas('sem_valor') + quantas('sem_primeiro_acesso') + quantas('outro'),
    },
    mensalidades: {
      cobradas: doMes.length,
      pagas: por('paga').length,
      abertas: por('a_vencer').length + por('vencida').length,
      aVencer: por('a_vencer').length,
      vencidas: por('vencida').length,
      elegiveisSemCobranca: elegiveis.filter(l => !cobrancas.some(c => c.loja_id === l.id)).length,
    },
    recorrente: {
      cobrado: somar(doMes.map(c => c.recorrente)),
      pago: somar(por('paga').map(c => c.recorrente)),
      aberto: somar([...por('a_vencer'), ...por('vencida')].map(c => c.recorrente)),
      aVencer: somar(por('a_vencer').map(c => c.recorrente)),
      vencido: somar(por('vencida').map(c => c.recorrente)),
    },
    acrescimo: {
      cobrado: somar(doMes.map(c => Number(c.acrescimo))),
      pago: somar(por('paga').map(c => Number(c.acrescimo))),
    },
    implantacao: {
      embutida: somar(doMes.map(c => Number(c.taxa_implantacao))),
      embutidaPaga: somar(por('paga').map(c => Number(c.taxa_implantacao))),
      adesoesPagas: { qtd: adesoesPagas.length, valor: somar(adesoesPagas.map(a => Number(a.valor))) },
      adesoesAbertas: { qtd: adesoesAbertas.length, valor: somar(adesoesAbertas.map(a => Number(a.valor))) },
    },
    tabela: elegiveis
      .map((l): LinhaDaTabela => {
        const c = doMes.find(x => x.loja_id === l.id)
        const a = adesoes.find(x => x.loja_id === l.id)
        return {
          lojaId: l.id,
          nome: l.nome,
          mensalidade: c?.estado ?? 'sem_cobranca',
          vencimento: c?.vencimento ?? null,
          recorrente: c?.recorrente ?? null,
          adesao: a?.status ?? 'sem_adesao',
          adesaoPagaEm: a?.status === 'paga' ? a.pago_em : null,
        }
      })
      .sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR')),
  }
}

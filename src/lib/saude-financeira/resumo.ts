// Saúde financeira do MOVA (#971): conta lojas e cobranças do mês. Puro (sem banco nem relógio): a leitura
// (`leitura.ts`) traz as linhas e a tela mostra o que sai daqui.
import { centavos } from '@/lib/centavos'
import type { FichaNaoCobrada } from '@/lib/mensalidade/ficha-sem-loja'
import { competencia, estaVencida } from '@/lib/mensalidade/regras'

type SituacaoLoja = 'elegivel' | 'cd' | 'isenta' | 'sem_ficha' | 'sem_valor' | 'sem_primeiro_acesso' | 'outro'

/**
 * Loja ativa de grupo ativo. `elegivel` vem do SQL de `lojaCobravel`: é o critério do cron, o resto só diz por que não.
 * `que_paga` é o mesmo critério sem exigir o valor mensal (`lojaQuePaga` + `grupoQuePaga`, o da adesão): CD, grupo isento e grupo sem o
 * 1º acesso não pagam. `valor_mensal` e `taxa_ficha` são o numeric da ficha em texto (nulos sem ficha ou sem o valor);
 * `primeira_competencia` ('AAAA-MM') é a da menor mensalidade não cancelada da loja, de qualquer mês (nulo: nunca entrou em cobrança);
 * `contrato_assinado`: a ficha tem contrato de adesão assinado.
 */
export type LojaLida = {
  id: string
  nome: string
  tipo: 'loja' | 'cd'
  isento: boolean
  teve_primeiro_acesso: boolean
  tem_ficha: boolean
  tem_valor: boolean
  elegivel: boolean
  que_paga: boolean
  valor_mensal: string | null
  taxa_ficha: string | null
  primeira_competencia: string | null
  contrato_assinado: boolean
}

/** Mensalidade não cancelada do mês. `vencimento` é data pura 'AAAA-MM-DD'; os valores são o numeric do banco, em texto. */
export type CobrancaLida = {
  loja_id: string
  status: 'aberta' | 'paga'
  vencimento: string
  valor: string
  taxa_implantacao: string
}

/**
 * Adesão aberta ou paga (a cancelada não vem), de qualquer loja, até de loja desativada ou de grupo inativo: o resumo só soma a
 * aberta das lojas que pagam. `pago_em` é o instante do pagamento.
 */
export type AdesaoLida = { loja_id: string; status: 'aberta' | 'paga'; valor: string; pago_em: string | null }

export type LeituraSaudeFinanceira = { lojas: LojaLida[]; cobrancas: CobrancaLida[]; adesoes: AdesaoLida[]; fichas: FichaNaoCobrada[] }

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

/**
 * A Visão geral: cada loja ativa de grupo ativo cai numa só destas classes, então as três somam as `unidades`.
 * Percentuais e acréscimo são `null` quando a divisão não existe (sem unidades, sem MRR nominal), nunca NaN.
 */
export type VisaoGeral = {
  unidades: number
  /** Elegível que já teve alguma mensalidade não cancelada (de qualquer mês). */
  comCobranca: number
  /** Grupo isento e CD. */
  isentas: number
  /** O resto: ainda sem a 1ª cobrança, sem ficha, sem valor na ficha ou sem o 1º acesso. */
  pendentes: number
  /** Pendentes que são elegíveis e só esperam a 1ª cobrança. */
  aguardandoCobranca: number
  pendentesSemValor: number
  pendentesComValor: number
  mrrNominal: number
  mrrAdicional: number
  mrrPotencial: number
  arrNominal: number
  arrPotencial: number
  adesoesPendentes: number
  potencialNoMes: number
  percentuais: { comCobranca: number | null; isentas: number | null; pendentes: number | null }
  monetizacao: number | null
  monetizacaoPotencial: number | null
  acrescimoPct: number | null
}

export type MotivoPendencia = 'sem_ficha' | 'sem_valor' | 'sem_primeiro_acesso' | 'outro' | 'contrato_nao_assinado' | 'adesao_aberta' | 'aguardando_cobranca'

/** Uma loja que ainda não rende o que a ficha promete (ou deve adesão aberta). `mensalidade` é nula nas lojas que já cobram. */
export type Pendencia = { lojaId: string; nome: string; adesao: number; mensalidade: number | null; motivo: MotivoPendencia }

/** Alerta comercial: só o tipo e de quem; o texto é da tela. */
type AlertaDeLoja = { tipo: 'cobranca_vencida' | 'primeira_cobranca_no_prazo' | 'adesao_pendente'; loja: string }
export type Alerta = AlertaDeLoja | { tipo: 'ficha_nao_cobrada'; ficha: string; grupo: string; loja: string | null }

export type Resumo = {
  competencia: string
  lojas: { ativas: number; cds: number; semFicha: number; semValor: number; semPrimeiroAcesso: number; outros: number }
  mensalidades: { cobradas: number; pagas: number; aVencer: number; vencidas: number; elegiveisSemCobranca: number }
  visaoGeral: VisaoGeral
  pendencias: { linhas: Pendencia[]; potencialInicial: number }
  alertas: Alerta[]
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
  c.status === 'paga' ? 'paga' : estaVencida(c.vencimento, hoje) ? 'vencida' : 'a_vencer'

const recorrenteDe = (c: CobrancaLida) => centavos(Number(c.valor) - Number(c.taxa_implantacao))
const somar = (valores: number[]) => valores.reduce((total, v) => centavos(total + v), 0)
const valorDe = (texto: string | null) => (texto === null ? 0 : Number(texto))
const arredondar = (v: number, casas: number) => Math.round(v * 10 ** casas) / 10 ** casas
const percentual = (parte: number, total: number) => (total === 0 ? null : arredondar((parte / total) * 100, 1))

type Classe = 'com_cobranca' | 'isenta' | 'pendente'
const jaCobrada = (l: LojaLida) => l.primeira_competencia !== null
const porNome = (a: { nome: string }, b: { nome: string }) => a.nome.localeCompare(b.nome, 'pt-BR')
const classeDaLoja = (l: LojaLida, situacao: SituacaoLoja): Classe =>
  situacao === 'isenta' || situacao === 'cd' ? 'isenta' : situacao === 'elegivel' && jaCobrada(l) ? 'com_cobranca' : 'pendente'

/** Por que a loja está na lista de pendências: o motivo da situação; a elegível ainda sem cobrança diz o que a segura. */
function motivoDaPendencia(l: LojaLida, situacao: SituacaoLoja, adesaoAberta: boolean): MotivoPendencia {
  switch (situacao) {
    case 'elegivel': return jaCobrada(l) || adesaoAberta ? 'adesao_aberta' : l.contrato_assinado ? 'aguardando_cobranca' : 'contrato_nao_assinado'
    case 'cd': case 'isenta': return 'outro' // não pagam: nunca chegam à lista
    default: return situacao
  }
}

/**
 * `hoje` é o dia de Brasília ('AAAA-MM-DD'): dele saem a competência e o que está vencido. Os totais de mensalidade contam todas as
 * não canceladas do mês, de loja elegível ou não; a tabela só as elegíveis. O MRR vem da ficha, não da cobrança do mês.
 */
export function resumirSaudeFinanceira({ lojas, cobrancas, adesoes, fichas }: LeituraSaudeFinanceira, hoje: string): Resumo {
  const mes = competencia(hoje)
  const situacoes = lojas.map(loja => ({ loja, situacao: situacaoDaLoja(loja) }))
  const quantas = (s: SituacaoLoja) => situacoes.filter(x => x.situacao === s).length
  const doMes = cobrancas.map(c => ({ ...c, estado: estadoDaCobranca(c, hoje), recorrente: recorrenteDe(c) }))
  const por = (estado: EstadoCobranca) => doMes.filter(c => c.estado === estado)
  const elegiveis = situacoes.filter(x => x.situacao === 'elegivel').map(x => x.loja)
  const daClasse = (classe: Classe) => situacoes.filter(x => classeDaLoja(x.loja, x.situacao) === classe).map(x => x.loja)

  const comCobranca = daClasse('com_cobranca')
  const isentas = daClasse('isenta')
  const pendentes = daClasse('pendente')
  const pendentesComValor = pendentes.filter(l => l.valor_mensal !== null)
  const unidades = lojas.length
  const mrrNominal = somar(comCobranca.map(l => valorDe(l.valor_mensal)))

  // Adesão aberta só conta de loja que paga, como o cron: a de CD, de grupo isento, de grupo sem o 1º acesso e a de loja fora da
  // leitura (desativada, grupo inativo) o cron não cobra, então não é receita a regularizar. A taxa da ficha ainda vai ser cobrada
  // só de quem não tem mensalidade (a taxa vem embutida na 1ª) nem adesão (aberta ou paga).
  const abertas = new Map(adesoes.filter(a => a.status === 'aberta').map(a => [a.loja_id, Number(a.valor)]))
  const comAdesao = new Set(adesoes.map(a => a.loja_id))
  const porLoja = situacoes.map(({ loja, situacao }) => ({
    loja, situacao, pendente: classeDaLoja(loja, situacao) === 'pendente', aberta: loja.que_paga ? abertas.get(loja.id) : undefined,
  }))
  // Pendente, ou já cobrada com adesão aberta: o que falta para a loja render o que a ficha promete. Os totais de R$ saem destas
  // linhas, então a tela de pendências e a Visão geral fecham por construção.
  const pendencias = porLoja.filter(x => x.pendente || x.aberta !== undefined).map(({ loja, situacao, pendente, aberta }): Pendencia => ({
    lojaId: loja.id,
    nome: loja.nome,
    adesao: aberta ?? (pendente && !jaCobrada(loja) && !comAdesao.has(loja.id) ? valorDe(loja.taxa_ficha) : 0),
    mensalidade: pendente && loja.valor_mensal !== null ? valorDe(loja.valor_mensal) : null,
    motivo: motivoDaPendencia(loja, situacao, aberta !== undefined),
  })).sort(porNome)
  const mrrAdicional = somar(pendencias.map(p => p.mensalidade ?? 0))
  const mrrPotencial = centavos(mrrNominal + mrrAdicional)
  const adesoesPendentes = somar(pendencias.map(p => p.adesao))

  const doLojaDe = new Map(doMes.map(c => [c.loja_id, c]))
  const alertasDeLoja = (tipo: AlertaDeLoja['tipo'], quais: (x: (typeof porLoja)[number]) => boolean): Alerta[] =>
    porLoja.filter(quais).map(x => x.loja).sort(porNome).map(l => ({ tipo, loja: l.nome }))
  const alertas: Alerta[] = [
    ...alertasDeLoja('cobranca_vencida', x => doLojaDe.get(x.loja.id)?.estado === 'vencida'),
    ...alertasDeLoja('primeira_cobranca_no_prazo', x => doLojaDe.get(x.loja.id)?.estado === 'a_vencer' && x.loja.primeira_competencia === mes),
    ...fichas.map((f): Alerta => ({ tipo: 'ficha_nao_cobrada', ficha: f.ficha, grupo: f.grupo, loja: f.loja })),
    ...alertasDeLoja('adesao_pendente', x => x.aberta !== undefined || (x.pendente && x.loja.tem_ficha && !x.loja.contrato_assinado)),
  ]

  return {
    competencia: mes,
    lojas: {
      ativas: lojas.filter(l => l.tipo === 'loja').length,
      cds: quantas('cd'),
      semFicha: quantas('sem_ficha'),
      semValor: quantas('sem_valor'),
      semPrimeiroAcesso: quantas('sem_primeiro_acesso'),
      outros: quantas('outro'),
    },
    mensalidades: {
      cobradas: doMes.length,
      pagas: por('paga').length,
      aVencer: por('a_vencer').length,
      vencidas: por('vencida').length,
      elegiveisSemCobranca: elegiveis.filter(l => !cobrancas.some(c => c.loja_id === l.id)).length,
    },
    visaoGeral: {
      unidades,
      comCobranca: comCobranca.length,
      isentas: isentas.length,
      pendentes: pendentes.length,
      aguardandoCobranca: pendentes.filter(l => l.elegivel).length,
      pendentesSemValor: pendentes.length - pendentesComValor.length,
      pendentesComValor: pendentesComValor.length,
      mrrNominal,
      mrrAdicional,
      mrrPotencial,
      arrNominal: centavos(mrrNominal * 12),
      arrPotencial: centavos(mrrPotencial * 12),
      adesoesPendentes,
      potencialNoMes: centavos(mrrPotencial + adesoesPendentes),
      percentuais: {
        comCobranca: percentual(comCobranca.length, unidades),
        isentas: percentual(isentas.length, unidades),
        pendentes: percentual(pendentes.length, unidades),
      },
      monetizacao: percentual(comCobranca.length, unidades),
      monetizacaoPotencial: percentual(comCobranca.length + pendentesComValor.length, unidades),
      acrescimoPct: mrrNominal === 0 ? null : arredondar((mrrAdicional / mrrNominal) * 100, 2),
    },
    pendencias: { linhas: pendencias, potencialInicial: centavos(mrrAdicional + adesoesPendentes) },
    alertas,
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
      .sort(porNome),
  }
}

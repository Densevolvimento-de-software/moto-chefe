import { ErroDaNg } from './erro-da-ng'

/**
 * Hoje os grupos usam a chave de uma mesma conta da Nota Gateway, que emite de
 * verdade para os nossos CNPJs. Fora do app publicado em produção (preview,
 * máquina de dev contra o staging), só homologação passa, mesmo que o banco
 * tenha uma configuração em Producao.
 */
export function ambienteLiberado(ambiente: 'Homologacao' | 'Producao', vercelEnv: string | undefined): boolean {
  return ambiente === 'Homologacao' || vercelEnv === 'production'
}

/** Começo da frase de quem recusa produção fora do deploy de produção; cada fluxo completa com o que o usuário faz. */
export const FORA_DA_PRODUCAO = 'Fora da produção, a Nota Gateway só roda em homologação'

/** Quem administra a NF vê onde trocar o ambiente; quem só opera a venda é mandado à administração. */
export function mensagemForaDaProducao(podeAdministrarNf: boolean): string {
  return podeAdministrarNf
    ? `${FORA_DA_PRODUCAO}: troque o ambiente do grupo em Admin → Notas fiscais`
    : `${FORA_DA_PRODUCAO}. Peça à administração.`
}

/** Sem o papel de quem chamou, a mensagem é a de administração: cartas e o Admin de Notas fiscais só a administração alcança. */
export class ForaDaProducao extends Error {
  constructor() {
    super(mensagemForaDaProducao(true))
  }
}

/** Texto do erro para a tela de quem chamou: a frase de ambiente e a forma do vendedor dependem do papel. */
export function mensagemDeErroDaNg(err: unknown, podeAdministrarNf: boolean): string {
  if (err instanceof ForaDaProducao) return mensagemForaDaProducao(podeAdministrarNf)
  if (err instanceof ErroDaNg && !podeAdministrarNf) return err.paraVendedor
  return (err as Error).message
}

const NOME_AMBIENTE = { Producao: 'produção', Homologacao: 'homologação' } as const

/** O ambiente gravado (texto) como a NG o entende: só Producao vale; o resto é homologação. */
export function ambienteDaNg(valor: string): 'Homologacao' | 'Producao' {
  return valor === 'Producao' ? 'Producao' : 'Homologacao'
}

/**
 * Chave e empresa da Nota Gateway vêm do ambiente configurado no grupo: mexer numa
 * nota de outro ambiente iria à conta errada. Devolve a orientação, ou null se bate.
 */
export function divergenciaDeAmbiente(notaAmbiente: string, grupoAmbiente: 'Homologacao' | 'Producao', acao: string): string | null {
  if (notaAmbiente === grupoAmbiente) return null
  const nota = NOME_AMBIENTE[notaAmbiente as keyof typeof NOME_AMBIENTE] ?? notaAmbiente
  return `Esta nota é de ${nota} e o grupo está em ${NOME_AMBIENTE[grupoAmbiente]}. Volte o ambiente em Admin, Notas fiscais, para ${acao}`
}

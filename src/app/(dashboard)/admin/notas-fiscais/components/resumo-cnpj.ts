// O que a lista de CNPJs de Notas fiscais escreve de cada linha, sem React: a tela e o teste leem daqui.
// Fica fora do leitor (`notas-fiscais-tela.ts`) porque o leitor importa o banco, que não pode ir ao navegador.
import { diffDias } from '@/lib/calendario'
import { dataPuraBr, diaBrt } from '@/lib/data-venda'
import { NOME_DO_AMBIENTE } from '@/lib/notagateway/ambiente'
import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import type { LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import type { SituacaoNaNg } from '@/lib/notagateway/situacao-na-ng'
import { emLista, palavraPara, plural } from '@/lib/texto'

export type Tom = 'verde' | 'ambar' | 'cinza'
export type Resumo = { tom: Tom; texto: string }

// `validoAte` chega como AAAA-MM-DD (o dia em Brasília): o mês é só o texto reordenado, sem `new Date`.
const mesEAno = (dia: string) => dataPuraBr(dia.slice(0, 7))

export function resumoDoA1(a1: LinhaCnpj['a1']): Resumo {
  if (!a1) return { tom: 'ambar', texto: 'Não cadastrado' }
  return a1.valido ? { tom: 'verde', texto: `Até ${mesEAno(a1.validoAte)}` } : { tom: 'ambar', texto: `Vencido em ${mesEAno(a1.validoAte)}` }
}

const DIAS_DE_AVISO = 30

/**
 * Aviso do painel para o A1 que vence em até 30 dias (`hoje` é o dia de Brasília, AAAA-MM-DD). Para todos os papéis do painel, então
 * não manda enviar: quem lê pode ser o sócio. A1 vencido não leva aviso: a linha do A1 já diz que venceu.
 */
export function avisoDeVencimento(a1: LinhaCnpj['a1'], hoje: string): string | null {
  if (!a1 || !a1.valido) return null
  const dias = diffDias(hoje, a1.validoAte)
  // Negativo: a página ficou aberta de um dia para o outro, com o `valido` lido antes de o A1 vencer.
  if (dias < 0 || dias > DIAS_DE_AVISO) return null
  return `${dias === 0 ? 'Vence hoje.' : `Vence em ${plural(dias, 'dia', 'dias')}.`} Sem certificado válido, a emissão e o Radar param.`
}

export function resumoDaNg(ng: LinhaCnpj['ng']): Resumo {
  if (!ng) return { tom: 'ambar', texto: 'Não configurada' }
  return { tom: ng.ambiente === 'Producao' ? 'verde' : 'cinza', texto: NOME_DO_AMBIENTE[ng.ambiente] }
}

export function resumoDaRegra({ regra, classificacaoIbsCbs }: Pick<LinhaCnpj, 'regra' | 'classificacaoIbsCbs'>): Resumo {
  if (!regra) return { tom: 'ambar', texto: 'Falta' }
  return classificacaoIbsCbs ? { tom: 'verde', texto: 'Cadastrada' } : { tom: 'ambar', texto: 'Incompleta' }
}

export const resumoDaLogo = (logoEnviadaEm: string | null): Resumo =>
  logoEnviadaEm ? { tom: 'verde', texto: diaBrt(logoEnviadaEm) } : { tom: 'cinza', texto: 'Nenhuma' }

/** Só o topo do painel conta a numeração (N12): as faltas da lista e da emissão são as de `faltasDe`, e a numeração não está entre elas. */
export const SEM_NUMERACAO = 'sem numeração'

/**
 * Falta numeração no ambiente da credencial. O admin_geral vê a numeração lida, com o que ele gravou depois; os outros papéis, o que o servidor
 * disse. Sem leitura boa (lendo, falhou, sem empresa), não se sabe, e não se saber não é falta.
 */
export function faltaNumeracaoDoPainel(situacao: SituacaoNaNg | null, ambiente: ConfigNotaGateway['ambiente'] | undefined, adminGeral: boolean): boolean {
  if (!situacao?.ok) return false
  if (adminGeral) return !!ambiente && !!situacao.numeracao && situacao.numeracao[ambiente].atual === null
  return situacao.faltaNumeracao
}

/** Pronto para emitir, ou quantos itens faltam. As faltas são as da emissão: a tela só conta. */
export function seloDaLinha(faltas: readonly string[]): { pronto: boolean; texto: string } {
  if (faltas.length === 0) return { pronto: true, texto: 'Pronto para emitir' }
  return { pronto: false, texto: `${palavraPara(faltas.length, 'Falta', 'Faltam')} ${plural(faltas.length, 'item', 'itens')}` }
}

// As faltas vêm escritas para a frase da recusa da emissão ("sem regra fiscal"); depois de "Falta:" o "sem" sobra.
export const textoDasFaltas = (faltas: readonly string[]) => emLista(faltas.map(f => f.replace(/^sem /, '')))

/**
 * A linha do painel que diz o que falta. Com a chave da tributação editável no grupo (#848), a regra fiscal que falta não impede quem edita: a
 * linha diz o que acontece sem ela. "Sem ela" só quando a regra é a única falta; com outra, "Sem a regra fiscal" deixa claro a qual se refere.
 * A regra que falta lê-se de `regra`, e não do texto da falta: este arquivo vai ao navegador e `grupo-emissor.ts` importa o banco.
 */
export function detalheDasFaltas(c: Pick<LinhaCnpj, 'regra' | 'tributacaoEditavel'>, faltas: readonly string[]): string {
  const base = `Falta: ${textoDasFaltas(faltas)}.`
  if (!c.tributacaoEditavel || c.regra) return base
  return `${base} Sem ${faltas.length === 1 ? 'ela' : 'a regra fiscal'}, a tributação é preenchida a cada nota e o vendedor não emite.`
}

export function resumoDoGrupo(cnpjs: readonly LinhaCnpj[]): string {
  if (cnpjs.length === 0) return 'Sem CNPJ cadastrado'
  const prontos = cnpjs.filter(c => c.faltas.length === 0).length
  return `${plural(cnpjs.length, 'CNPJ', 'CNPJs')} · ${prontos} de ${cnpjs.length} ${palavraPara(cnpjs.length, 'pronto', 'prontos')} para emitir`
}

export const lojasDoCnpj = (c: Pick<LinhaCnpj, 'lojas'>) => `Lojas: ${c.lojas.length ? emLista(c.lojas) : 'nenhuma'}`

/** Razão social sem espaço sobrando; vazia vira nulo para a tela não abrir uma linha em branco. */
export const razaoDoCnpj = (c: Pick<LinhaCnpj, 'razaoSocial'>) => c.razaoSocial?.trim() || null

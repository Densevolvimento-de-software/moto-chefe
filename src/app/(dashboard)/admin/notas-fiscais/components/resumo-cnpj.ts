// O que a lista de CNPJs de Notas fiscais escreve de cada linha, sem React: a tela e o teste leem daqui.
// Fica fora do leitor (`notas-fiscais-tela.ts`) porque o leitor importa o banco, que não pode ir ao navegador.
import { dataPuraBr, diaBrt } from '@/lib/data-venda'
import type { LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import { emLista, palavraPara, plural } from '@/lib/texto'

export type Tom = 'verde' | 'ambar' | 'cinza'
export type Resumo = { tom: Tom; texto: string }

// `validoAte` chega como AAAA-MM-DD (o dia em UTC, como a emissão lê): o mês é só o texto reordenado, sem `new Date`.
const mesEAno = (dia: string) => dataPuraBr(dia.slice(0, 7))

export function resumoDoA1(a1: LinhaCnpj['a1']): Resumo {
  if (!a1) return { tom: 'ambar', texto: 'Não cadastrado' }
  return a1.valido ? { tom: 'verde', texto: `Até ${mesEAno(a1.validoAte)}` } : { tom: 'ambar', texto: `Vencido em ${mesEAno(a1.validoAte)}` }
}

export function resumoDaNg(ng: LinhaCnpj['ng']): Resumo {
  if (!ng) return { tom: 'ambar', texto: 'Não configurada' }
  return ng.ambiente === 'Producao' ? { tom: 'verde', texto: 'Produção' } : { tom: 'cinza', texto: 'Homologação' }
}

export const resumoDaRegra = (regra: boolean): Resumo => (regra ? { tom: 'verde', texto: 'Cadastrada' } : { tom: 'ambar', texto: 'Falta' })

export const resumoDaLogo = (logoEnviadaEm: string | null): Resumo =>
  logoEnviadaEm ? { tom: 'verde', texto: diaBrt(logoEnviadaEm) } : { tom: 'cinza', texto: 'Nenhuma' }

/** Pronto para emitir, ou quantos itens faltam. As faltas são as da emissão: a tela só conta. */
export function seloDaLinha(faltas: readonly string[]): { pronto: boolean; texto: string } {
  if (faltas.length === 0) return { pronto: true, texto: 'Pronto para emitir' }
  return { pronto: false, texto: `${palavraPara(faltas.length, 'Falta', 'Faltam')} ${plural(faltas.length, 'item', 'itens')}` }
}

// As faltas vêm escritas para a frase da recusa da emissão ("sem regra fiscal"); depois de "Falta:" o "sem" sobra.
export const textoDasFaltas = (faltas: readonly string[]) => emLista(faltas.map(f => f.replace(/^sem /, '')))

export function resumoDoGrupo(cnpjs: readonly LinhaCnpj[]): string {
  if (cnpjs.length === 0) return 'Sem CNPJ cadastrado'
  const prontos = cnpjs.filter(c => c.faltas.length === 0).length
  return `${plural(cnpjs.length, 'CNPJ', 'CNPJs')} · ${prontos} de ${cnpjs.length} ${palavraPara(cnpjs.length, 'pronto', 'prontos')} para emitir`
}

export const lojasDoCnpj = (c: Pick<LinhaCnpj, 'lojas'>) => `Lojas: ${c.lojas.length ? emLista(c.lojas) : 'nenhuma'}`

/** Razão social sem espaço sobrando; vazia vira nulo para a tela não abrir uma linha em branco. */
export const razaoDoCnpj = (c: Pick<LinhaCnpj, 'razaoSocial'>) => c.razaoSocial?.trim() || null

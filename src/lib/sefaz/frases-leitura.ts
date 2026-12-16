// Frases da leitura da SEFAZ por CNPJ (#629). A ação (resposta do clique) e a tela (linha do CNPJ) usam estas funções, para dizerem a mesma coisa.
import { dataEHoraBrt } from '@/lib/data-venda'
import { formatarCpfCnpj } from '@/lib/documento'
import { grupoTemVariosCnpjs } from '@/lib/grupo-cnpj'
import { CSTAT_CONSUMO_INDEVIDO, cstatNormal } from './nsu'

export const FRASE_CNPJ_INATIVO = 'CNPJ inativo: a SEFAZ não é mais consultada.'

/**
 * CNPJ sem certificado A1. Com 1 CNPJ no grupo, a frase de sempre. Com 2 ou mais a frase é do CNPJ, e se outro CNPJ ATIVO do grupo
 * tem A1 ela avisa que o dele não serve: cada CNPJ lê as notas com o A1 gravado na linha dele (decisão D4 do Luis, 15/12). O A1 de
 * um CNPJ inativo não entra (como no protótipo): não ajuda quem lê. O outro citado é o de menor número, para a ação (lista sem
 * ordem) e a tela (lista ordenada) dizerem o mesmo.
 */
export function fraseSemCertificado(cnpjs: readonly { id: string; cnpj: string; ativo: boolean }[], idsComA1: ReadonlySet<string>, cnpjGrupoId: string): string {
  if (!grupoTemVariosCnpjs(cnpjs)) return 'Este grupo não tem certificado digital cadastrado. Envie em /admin/notas-fiscais, no painel do CNPJ.'
  const deste = formatarCpfCnpj(cnpjs.find(c => c.id === cnpjGrupoId)?.cnpj)
  const outro = cnpjs.filter(c => c.ativo && c.id !== cnpjGrupoId && idsComA1.has(c.id)).sort((a, b) => a.cnpj.localeCompare(b.cnpj))[0]
  if (!outro) return `O CNPJ ${deste} não tem certificado digital cadastrado. Envie em /admin/notas-fiscais, no painel do CNPJ.`
  return `O CNPJ ${deste} não tem certificado digital. O grupo tem o de ${formatarCpfCnpj(outro.cnpj)}, que não serve para ler as notas deste. Envie o certificado dele em /admin/notas-fiscais, no painel do CNPJ.`
}

/** `quando` nulo: não se sabe a hora da resposta. `desatualizada` é o sujeito da última frase: "A tela" na página de 1 CNPJ, "A lista deste CNPJ" na linha do CNPJ. */
export const fraseDoCstat = (cStat: number | null, quando: string | null, desatualizada: string) =>
  `A SEFAZ respondeu cStat ${cStat ?? '—'}${quando ? ` em ${quando}` : ''}, que não é um retorno normal (137/138) — a última leitura não trouxe nada. ${desatualizada} pode estar desatualizada até isso ser resolvido.`

export const fraseDoUltimoErro = (erro: string) => `Última sincronização falhou: ${erro}`

export type AvisoDaLeitura = { tipo: 'alerta' | 'erro'; texto: string }

/** Avisos da linha do CNPJ: o erro gravado e o cStat que não é 137/138. Sem cStat (linha criada só pela janela) não há o que avisar. */
export function avisosDaLeitura(estado: { ultimoCstat: number | null; ultimoErro: string | null; atualizadoEm: Date } | null): AvisoDaLeitura[] {
  if (!estado) return []
  const avisos: AvisoDaLeitura[] = []
  if (estado.ultimoErro) avisos.push({ tipo: 'alerta', texto: fraseDoUltimoErro(estado.ultimoErro) })
  const { ultimoCstat } = estado
  if (ultimoCstat !== null && !cstatNormal(ultimoCstat)) {
    avisos.push({
      tipo: 'erro',
      texto: ultimoCstat === CSTAT_CONSUMO_INDEVIDO
        ? 'A SEFAZ recusou a última leitura deste CNPJ por consumo indevido (656). A lista dele pode estar desatualizada.'
        // A falha de rede grava a hora dela e deixa o cStat da resposta anterior: com erro, `atualizadoEm` não data a resposta.
        : fraseDoCstat(ultimoCstat, estado.ultimoErro ? null : dataEHoraBrt(estado.atualizadoEm), 'A lista deste CNPJ'),
    })
  }
  return avisos
}

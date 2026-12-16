// O que o MOVA sabe da numeração da NF-e do CNPJ (#628, PR11): o painel o põe ao lado do que a Nota Gateway tem, e a gravação confere por ele o maior
// número usado e as notas em envio antes de mexer na NG. Só lê o banco.
import { and, eq, inArray, sql, type AnyColumn } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { grupos, nfeBlingArquivo, notasFiscaisDevolucao, notasFiscaisSaida, notasFiscaisSaidaInutilizacoes } from '@/lib/db/schema'
import { semZerosAEsquerda } from '@/lib/texto'
import { ehFinal, emCancelamento, MINUTOS_PARA_DESCARTAR } from './status'
import type { ConfigNotaGateway } from './client'
import { sugestaoDaNumeracao, type Numeracao, type NumeracaoNoPainel, type UltimaDoBling } from './numeracao'

type Leitor = Pick<typeof db, 'select'>
type Ambiente = ConfigNotaGateway['ambiente']

/** Série igual à pedida: "001" e "1" são a mesma, como a SEFAZ compara. O último zero fica ("000" é "0"), como em `semZerosAEsquerda`. */
export const serieIgual = (coluna: AnyColumn, serie: string) => sql`regexp_replace(${coluna}, '^0+(?=.)', '') = ${semZerosAEsquerda(serie)}`

/** O maior número da coluna de texto; o que não é número de até 9 dígitos (o limite da NF-e) fica de fora, sem quebrar o cast. */
const maiorNumero = (numero: AnyColumn) => sql<number | null>`max(CASE WHEN ${numero} ~ '^[0-9]{1,9}$' THEN ${numero}::int END)`

/**
 * Maior número já usado pelo MOVA no CNPJ, no ambiente e na série: vendas e devoluções em qualquer situação (até a recusada gasta o número)
 * e faixas inutilizadas pendentes ou autorizadas. A negada não ocupa número. Erro do banco LANÇA: a trava da gravação não pode ler
 * a falha como "nenhuma nota" (a leitura do painel, `numeracaoDosAmbientes`, a engole de propósito).
 */
export async function ultimaDoMova(exec: Leitor, cnpjGrupoId: string, ambiente: Ambiente, serie: string): Promise<number | null> {
  const [vendas, devolucoes, faixas] = await Promise.all([
    exec.select({ maior: maiorNumero(notasFiscaisSaida.numero) }).from(notasFiscaisSaida).where(and(
      eq(notasFiscaisSaida.cnpjGrupoId, cnpjGrupoId), eq(notasFiscaisSaida.ambiente, ambiente), serieIgual(notasFiscaisSaida.serie, serie))),
    exec.select({ maior: maiorNumero(notasFiscaisDevolucao.numero) }).from(notasFiscaisDevolucao).where(and(
      eq(notasFiscaisDevolucao.cnpjGrupoId, cnpjGrupoId), eq(notasFiscaisDevolucao.ambiente, ambiente), serieIgual(notasFiscaisDevolucao.serie, serie))),
    exec.select({ maior: sql<number | null>`max(${notasFiscaisSaidaInutilizacoes.numeroFinal})` }).from(notasFiscaisSaidaInutilizacoes).where(and(
      eq(notasFiscaisSaidaInutilizacoes.cnpjGrupoId, cnpjGrupoId), eq(notasFiscaisSaidaInutilizacoes.ambiente, ambiente),
      serieIgual(notasFiscaisSaidaInutilizacoes.serie, serie), inArray(notasFiscaisSaidaInutilizacoes.situacao, ['pendente', 'autorizada']))),
  ])
  const maiores = [vendas, devolucoes, faixas].map(([linha]) => linha?.maior).filter((n): n is number => typeof n === 'number')
  return maiores.length ? Math.max(...maiores) : null
}

/**
 * O maior número por série das NF-e de saída guardadas do Bling para o CNPJ, com a data dele. O último número usado lá pode ser maior:
 * o acervo não tem nota de entrada própria (devolução) nem o que saiu depois da carga. Ele não tem CNPJ nem Conta: o CNPJ sai da chave
 * (posições 7 a 20; modelo 21 e 22; série 23 a 25; número 26 a 34, MOC 7.0 Visão Geral, tabela 2-1) e a Conta, do grupo da linha.
 * Qualquer situação conta: a rejeitada também pode ter gasto o número. Sem chave de 44 números, não dá para saber de quem é, e a linha
 * fica de fora; a de outro modelo (65, NFC-e) também, porque a numeração dela é outra.
 */
async function ultimasDoBling(exec: Leitor, contaId: string, cnpj: string): Promise<UltimaDoBling[]> {
  const t = nfeBlingArquivo
  const serie = sql<string>`substring(${t.chave} from 23 for 3)`
  const numero = sql<number>`substring(${t.chave} from 26 for 9)::int`
  const linhas = await exec.select({
    serie,
    numero: sql<number>`max(${numero})`,
    data: sql<string | null>`(array_agg(to_char(${t.dataEmissao}, 'YYYY-MM-DD') order by ${numero} desc))[1]`,
  }).from(t).innerJoin(grupos, eq(grupos.id, t.grupoId)).where(and(
    eq(grupos.contaId, contaId), sql`${t.chave} ~ '^[0-9]{44}$'`, sql`substring(${t.chave} from 7 for 14) = ${cnpj}`,
    sql`substring(${t.chave} from 21 for 2) = '55'`,
  )).groupBy(serie).orderBy(serie)
  return linhas.map(l => ({ serie: semZerosAEsquerda(l.serie), numero: l.numero, data: l.data }))
}

/**
 * Venda ou devolução do CNPJ, em qualquer ambiente, ainda em envio (nem final nem em cancelamento) e mexida nos últimos
 * `MINUTOS_PARA_DESCARTAR` minutos. Os 15 min são o limite escolhido aqui, contado do `atualizado_em`, que o reenvio e cada consulta renovam:
 * a tela só deixa descartar a tentativa parada em `Enviando`, e na venda conta de `criado_em`. Uma nota em `Processando` sem mexida há mais
 * que isso passa por esta conferência. A NG pode gastar o número dela a qualquer momento, e o POST do cadastro sobrescreve o contador. A
 * linha "Enviando" é gravada antes de a nota sair, e a emissão não muda por causa desta consulta. Não fecha a corrida (ver "O que sobra da
 * corrida" em `docs/fiscal/ng-incluir-alterar-empresa.md`). Erro do banco lança.
 */
export async function temNotaEmEnvio(exec: Leitor, cnpjGrupoId: string): Promise<boolean> {
  const recente = (t: typeof notasFiscaisSaida | typeof notasFiscaisDevolucao) =>
    exec.select({ status: t.status }).from(t).where(and(eq(t.cnpjGrupoId, cnpjGrupoId), sql`${t.atualizadoEm} > now() - make_interval(mins => ${MINUTOS_PARA_DESCARTAR}::int)`))
  const [vendas, devolucoes] = await Promise.all([recente(notasFiscaisSaida), recente(notasFiscaisDevolucao)])
  return [...vendas, ...devolucoes].some(n => !ehFinal(n.status) && !emCancelamento(n.status))
}

/** Erro do banco aqui não derruba a leitura da NG nem vira "a NG não respondeu": o dado some e o log leva só o nome (a mensagem pode ter valores). */
async function ouVazio<T>(o: string, vazio: T, ler: () => Promise<T>): Promise<T> {
  try {
    return await ler()
  } catch (e) {
    console.error(`[numeracao] ${o} falhou:`, e instanceof Error ? e.name : 'erro desconhecido')
    return vazio
  }
}

/**
 * Numeração dos dois ambientes do CNPJ: a da NG, a última do MOVA na série dela e, em produção, as do Bling. `contaId` é a do grupo do CNPJ,
 * nunca a de quem pergunta. Sem série na NG não há onde procurar a última do MOVA.
 */
export async function numeracaoDosAmbientes(
  exec: Leitor, alvo: { contaId: string; cnpjGrupoId: string; cnpj: string }, naNg: Record<Ambiente, Numeracao | null>,
): Promise<Record<Ambiente, NumeracaoNoPainel>> {
  const doAmbiente = async (ambiente: Ambiente): Promise<NumeracaoNoPainel> => {
    const atual = naNg[ambiente]
    const [doMova, doBling] = await Promise.all([
      atual ? ouVazio(`última do MOVA (${ambiente})`, null, () => ultimaDoMova(exec, alvo.cnpjGrupoId, ambiente, atual.serie)) : null,
      ambiente === 'Producao' ? ouVazio('últimas do Bling', [], () => ultimasDoBling(exec, alvo.contaId, alvo.cnpj)) : [],
    ])
    return { atual, ultimaDoMova: doMova, ultimasDoBling: doBling, sugestao: sugestaoDaNumeracao(ambiente, atual) }
  }
  const [Producao, Homologacao] = await Promise.all([doAmbiente('Producao'), doAmbiente('Homologacao')])
  return { Producao, Homologacao }
}

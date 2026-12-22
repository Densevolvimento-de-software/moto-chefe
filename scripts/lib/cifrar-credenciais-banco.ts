/**
 * Leitura e gravação do scripts/cifrar-credenciais.ts (#1041). O que decidir (situação do valor, plano, recusa) é do
 * cifrar-credenciais.ts; aqui só se lê as colunas e se grava o plano. Tabela e coluna vêm da lista fixa, nunca de entrada de fora.
 */
import type postgres from 'postgres'
import { exigirChaveMestra } from '../../src/lib/cripto'
import {
  COLUNAS_CREDENCIAL, colunasParaReverter, contarColuna, motivoDeRecusa, planejarAplicar, planejarReverter,
  type ColunaCredencial, type LinhaDaColuna, type Passo, type StatusDaColuna,
} from './cifrar-credenciais'

/** Conexão ou transação: o `begin` do postgres entrega a segunda, que não é um `Sql`. */
type Banco = postgres.Sql | postgres.TransactionSql
export type Modo = 'aplicar' | 'reverter'
export type ResultadoDaColuna = { coluna: ColunaCredencial; gravados: number; mudaram: number }

const lerColuna = (sql: Banco, c: ColunaCredencial) =>
  sql<LinhaDaColuna[]>`select ${sql(c.chave)}::text as id, ${sql(c.coluna)} as valor from ${sql(c.tabela)}`

/** Só conta; o valor lido não sai daqui. Sem chave mestra falha antes de ler, para não chamar de "não abre" o que só está sem chave. */
export async function statusDoBanco(sql: postgres.Sql, colunas: readonly ColunaCredencial[] = COLUNAS_CREDENCIAL): Promise<StatusDaColuna[]> {
  exigirChaveMestra()
  const status: StatusDaColuna[] = []
  for (const coluna of colunas) status.push({ coluna, contagem: contarColuna(await lerColuna(sql, coluna)) })
  return status
}

/**
 * Um update por linha, com o valor antigo no where: linha trocada na tela depois da leitura não é pisada, e vira `mudaram`.
 */
export async function gravarPassos(sql: Banco, c: ColunaCredencial, passos: Passo[]): Promise<{ gravados: number; mudaram: number }> {
  let gravados = 0
  for (const p of passos) {
    const r = await sql`
      update ${sql(c.tabela)} set ${sql(c.coluna)} = ${p.novo}
       where ${sql(c.chave)} = ${p.id} and ${sql(c.coluna)} = ${p.antigo}`
    if (r.count) gravados++
  }
  return { gravados, mudaram: passos.length - gravados }
}

/**
 * Lê tudo, confere e só então grava, numa transação: chave errada (pacote que não abre) recusa sem gravar nada, e uma falha
 * no meio desfaz as colunas já gravadas. O `--reverter` só vê as colunas dele: o resto não é lido nem entra na recusa.
 */
export async function converter(
  sql: postgres.Sql, modo: Modo, colunas: readonly ColunaCredencial[] = COLUNAS_CREDENCIAL,
): Promise<ResultadoDaColuna[]> {
  exigirChaveMestra()
  const alvo = modo === 'reverter' ? colunasParaReverter(colunas) : colunas
  return sql.begin(async tx => {
    const lidas: { coluna: ColunaCredencial; linhas: LinhaDaColuna[] }[] = []
    for (const coluna of alvo) lidas.push({ coluna, linhas: await lerColuna(tx, coluna) })
    const recusa = motivoDeRecusa(lidas.map(l => ({ coluna: l.coluna, contagem: contarColuna(l.linhas) })))
    if (recusa) throw new Error(recusa)

    const resultados: ResultadoDaColuna[] = []
    for (const { coluna, linhas } of lidas) {
      const passos = modo === 'aplicar' ? planejarAplicar(coluna, linhas) : planejarReverter(coluna, linhas)
      resultados.push({ coluna, ...(await gravarPassos(tx, coluna, passos)) })
    }
    return resultados
  })
}

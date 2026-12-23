// Ferramentas dos testes de banco que lançam numa loja e conferem onde gravou (CD #631, tela aberta em outra loja #1080). Não
// importa `@/lib/db`: a URL do banco só vale depois do `before` de cada teste, por isso o `execRows` vem de quem chama.
import { randomUUID } from 'node:crypto'
import { sql, type SQL } from 'drizzle-orm'
import type { ResultadoAction } from '@/lib/resultado-action'

/** Marca única do que um teste grava. Maiúscula e sem hífen: serve de texto livre e de chassi. */
export const marcaDeTeste = (prefixo: string) => `${prefixo}${randomUUID().replaceAll('-', '').toUpperCase()}`

/** Leitor das lojas das linhas gravadas com a marca, uma entrada por linha (`null`: linha sem loja, como a despesa "Geral"). */
export const leitorDeLojasGravadas = (execRows: (q: SQL) => Promise<{ loja_id: string | null }[]>) =>
  async (tabela: string, coluna: string, marca: string): Promise<(string | null)[]> =>
    (await execRows(sql`select loja_id from ${sql.raw(tabela)} where ${sql.raw(coluna)} = ${marca}`)).map(r => r.loja_id)

/** A resposta como a tela a recebe: a recusa devolvida, a mensagem do erro lançado ou, se gravou, só `ok` (o id gerado muda a cada chamada). */
export const respostaDaAction = (p: Promise<ResultadoAction<unknown>>) =>
  p.then(r => (r.ok ? { ok: true } : r), (e: unknown) => ({ lancou: (e as Error).message }))

/** Sinal de R$ 100 em PIX de uma demanda; `marca` é o nome do cliente do recibo. */
export const sinalDeDemanda = (marca: string) => ({
  clienteNome: marca, clienteCpf: '52998224725', clienteCelular: '35999990631', clienteEmail: '', clienteCep: '', clienteLogradouro: '',
  clienteNumero: '', clienteComplemento: '', clienteBairro: '', clienteCidade: '', clienteEstado: '', valorSinal: 100, pagamentos: [{ tipo: 'pix', valor: 100 }],
})

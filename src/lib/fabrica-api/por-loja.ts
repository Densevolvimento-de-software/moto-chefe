/**
 * Lê a API da fábrica de várias lojas, uma de cada vez. Quem chama (cron, ação) decide quais lojas; aqui o
 * grupo de cada linha continua saindo de lojas.grupo_id dentro de sincronizarLojaFabricaApi.
 * Sequencial de propósito, como paraCadaLojaNaFabrica: erro de uma loja não interrompe as outras.
 */
import { and, asc, eq, inArray } from 'drizzle-orm'
import { db } from '../db'
import { lojas } from '../db/schema'
import { lerChave } from './chave'
import { criarClienteFabricaApi } from './cliente'
import { sincronizarLojaFabricaApi } from './sincronizar-loja'

export type ResultadoFabricaApiLoja = {
  lojaId: string
  loja: string
  status: 'ok' | 'erro' | 'sem_chave'
  erro?: string
  documentos: number
}

// Texto fixo: o erro de decifrar não pode levar o pacote da chave para a tela nem para o log.
const ERRO_LER_LOJA = 'Erro ao ler a fábrica nesta loja'
const ERRO_CHAVE_ILEGIVEL = 'Chave da API ilegível; cadastre de novo'

export async function sincronizarLojasFabricaApi(
  lojaIds: string[],
  criarCliente: typeof criarClienteFabricaApi = criarClienteFabricaApi,
): Promise<ResultadoFabricaApiLoja[]> {
  if (lojaIds.length === 0) return []
  const alvo = await db
    .select({ id: lojas.id, nome: lojas.nome, chave: lojas.fabricaApiChave })
    .from(lojas)
    .where(and(inArray(lojas.id, lojaIds), eq(lojas.ativa, true)))
    .orderBy(asc(lojas.nome))

  const resultado: ResultadoFabricaApiLoja[] = []
  for (const l of alvo) {
    const base = { lojaId: l.id, loja: l.nome }
    if (!l.chave) {
      resultado.push({ ...base, status: 'sem_chave', documentos: 0 })
      continue
    }
    let chave: string | null
    try {
      chave = lerChave(l.chave)
    } catch {
      resultado.push({ ...base, status: 'erro', erro: ERRO_CHAVE_ILEGIVEL, documentos: 0 })
      continue
    }
    if (!chave) {
      resultado.push({ ...base, status: 'sem_chave', documentos: 0 })
      continue
    }
    try {
      const r = await sincronizarLojaFabricaApi(db, l.id, criarCliente(chave))
      if (r.status === 'erro') console.error(`fábrica API: falha ao ler ${l.nome}:`, r.erro)
      resultado.push({ ...base, status: r.status, ...(r.erro ? { erro: r.erro } : {}), documentos: r.documentos })
    } catch {
      // Uma loja que lança (banco, cliente) não pode parar as outras; texto fixo, nunca a mensagem do erro.
      console.error(`fábrica API: falha ao ler ${l.nome}`)
      resultado.push({ ...base, status: 'erro', erro: ERRO_LER_LOJA, documentos: 0 })
    }
  }
  return resultado
}

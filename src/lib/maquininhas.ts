/**
 * Maquininhas de cartão do CNPJ da loja (#460, #633): opção de cliente é dado do CNPJ, lida por aqui
 * e conferida no servidor. A loja só vê e só aceita as do CNPJ dela, mesmo com 2 CNPJs no grupo.
 */
import { and, asc, eq, sql } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { maquininhas } from '@/lib/db/schema'
import { RecusaUsuario } from '@/lib/resultado-action'

type Executor = Pick<typeof db, 'select'>

export type Maquininha = { operadora: string; nome: string }

// A coluna fica fora da subconsulta, então casa com maquininhas e não com lojas.cnpj_grupo_id.
// Loja sem CNPJ (CD) dá nulo na subconsulta e não casa nenhuma maquininha.
const doCnpjDaLoja = (lojaId: string) =>
  sql`${maquininhas.cnpjGrupoId} = (select l.cnpj_grupo_id from lojas l where l.id = ${lojaId})`

export async function maquininhasDaLoja(exec: Executor, lojaId: string): Promise<Maquininha[]> {
  return exec.select({ operadora: maquininhas.operadora, nome: maquininhas.nome }).from(maquininhas)
    .where(and(doCnpjDaLoja(lojaId), eq(maquininhas.ativo, true)))
    .orderBy(asc(maquininhas.nome))
}

export async function maquininhasDoGrupo(exec: Executor, grupoId: string): Promise<Maquininha[]> {
  return exec.select({ operadora: maquininhas.operadora, nome: maquininhas.nome }).from(maquininhas)
    .where(and(eq(maquininhas.grupoId, grupoId), eq(maquininhas.ativo, true)))
    .orderBy(asc(maquininhas.nome))
}

/** Maquininha com o id e o CNPJ dela, para o relatório gravar a linha no CNPJ da maquininha (#633). */
export type MaquininhaDoGrupo = Maquininha & { id: string; cnpjGrupoId: string | null }

export async function maquininhasDoGrupoComCnpj(exec: Executor, grupoId: string): Promise<MaquininhaDoGrupo[]> {
  return exec.select({ id: maquininhas.id, operadora: maquininhas.operadora, nome: maquininhas.nome, cnpjGrupoId: maquininhas.cnpjGrupoId })
    .from(maquininhas)
    .where(and(eq(maquininhas.grupoId, grupoId), eq(maquininhas.ativo, true)))
    .orderBy(asc(maquininhas.nome))
}

/**
 * Recusa pagamento com maquininha que não é do CNPJ da loja. A mesma frase para a de outro
 * CNPJ e para a inexistente. `jaGravadas`: operadoras que o registro já tinha, aceitas na
 * edição para a venda antiga continuar editável.
 */
export async function conferirMaquininhas(
  exec: Executor, lojaId: string, pagamentos: { operadora?: string | null }[], jaGravadas: string[] = [],
): Promise<void> {
  const pedidas = [...new Set(pagamentos.map(p => p.operadora).filter((o): o is string => !!o))]
    .filter(o => !jaGravadas.includes(o))
  if (pedidas.length === 0) return
  const doCnpj = new Set((await maquininhasDaLoja(exec, lojaId)).map(m => m.operadora))
  if (pedidas.some(o => !doCnpj.has(o))) throw new RecusaUsuario('Maquininha não encontrada')
}

/** Operadoras gravadas num jsonb `pagamentos` (para a exceção da edição). */
export function operadorasGravadas(pagamentos: unknown): string[] {
  if (!Array.isArray(pagamentos)) return []
  return pagamentos.map(p => (p as { operadora?: unknown })?.operadora).filter((o): o is string => typeof o === 'string' && !!o)
}

// Leitura da tela Liberação gradual (#364). Lê o estado de agora, direto do banco: a memória de 30 s é do servidor
// que decide para as lojas, e a tela do admin não pode mostrar o estado de antes. Quem chama confere o papel.
import { and, eq, isNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { contas, grupos } from '@/lib/db/schema'
import { lerLinhas } from '@/lib/liberacao-gradual'
import { LIBERACOES_GRADUAIS } from '@/lib/liberacao-gradual-lista'
import { montarFuncoes, type FuncaoDaTela } from '@/lib/liberacao-gradual-tela'

// A lista de grupos da tela: ativos e de Conta ativa (a mesma regra de "marcar" em liberacao-gradual-gravacao.ts).
async function idsDosGruposDaLista(): Promise<string[]> {
  const linhas = await db.select({ id: grupos.id }).from(grupos)
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .where(and(eq(grupos.ativo, true), isNull(contas.desativadaEm)))
  return linhas.map(l => l.id)
}

export async function lerTelaDaLiberacao(): Promise<{ funcoes: FuncaoDaTela[]; totalDeGrupos: number }> {
  const [linhas, ids] = await Promise.all([lerLinhas(db), idsDosGruposDaLista()])
  return { funcoes: montarFuncoes(LIBERACOES_GRADUAIS, linhas, new Set(ids)), totalDeGrupos: ids.length }
}

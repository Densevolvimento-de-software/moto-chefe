// Os grupos da tela Liberação gradual (#364): ativos e de Conta ativa, de todas as Contas. É o único lugar que diz
// o que é "grupo da lista" (o predicado está em grupo-ativo.ts): a lista da tela e a regra de marcar na gravação usam o mesmo.
import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { contas, grupos } from '@/lib/db/schema'
import type { GrupoDaTela } from '@/lib/liberacao-gradual-tela'
import { grupoAtivoDeContaAtiva } from '@/lib/grupo-ativo'

type Leitor = Pick<typeof db, 'select'>

export async function listarGruposDaLista(leitor: Leitor = db): Promise<GrupoDaTela[]> {
  return leitor.select({ id: grupos.id, nome: grupos.nome, contaId: contas.id, contaNome: contas.nome }).from(grupos)
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .where(grupoAtivoDeContaAtiva())
    .orderBy(asc(contas.nome), asc(grupos.nome))
}

// Marcar exige grupo da lista: fora dela a frase é "não encontrado", igual à de id inexistente. Desmarcar exige só que
// o grupo exista, para quem ficou inativo depois de marcado poder sair.
export async function nomeDoGrupo(leitor: Leitor, grupoId: string, { soDaLista }: { soDaLista: boolean }): Promise<string | null> {
  const [g] = await leitor.select({ nome: grupos.nome }).from(grupos)
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .where(and(eq(grupos.id, grupoId), soDaLista ? grupoAtivoDeContaAtiva() : undefined))
    .limit(1)
  return g?.nome ?? null
}

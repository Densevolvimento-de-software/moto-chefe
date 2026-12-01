// Leitura da tela Liberação gradual (#364). Lê o estado de agora, direto do banco: a memória de 30 s é do servidor
// que decide para as lojas, e a tela do admin não pode mostrar o estado de antes. Quem chama confere o papel.
import { db } from '@/lib/db'
import { lerLinhas } from '@/lib/liberacao-gradual'
import { listarGruposDaLista } from '@/lib/liberacao-gradual-grupos'
import { LIBERACOES_GRADUAIS } from '@/lib/liberacao-gradual-lista'
import { montarFuncoes, type FuncaoDaTela, type GrupoDaTela } from '@/lib/liberacao-gradual-tela'

export async function lerTelaDaLiberacao(): Promise<{ funcoes: FuncaoDaTela[]; grupos: GrupoDaTela[] }> {
  const [linhas, grupos] = await Promise.all([lerLinhas(db), listarGruposDaLista()])
  return { funcoes: montarFuncoes(LIBERACOES_GRADUAIS, linhas, new Set(grupos.map(g => g.id))), grupos }
}

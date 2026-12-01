// Leitura da tela Liberação gradual (#364). Lê o estado de agora, direto do banco: a memória de 30 s é do servidor
// que decide para as lojas, e a tela do admin não pode mostrar o estado de antes. Quem chama confere o papel.
import { db } from '@/lib/db'
import { liberacoesGradual } from '@/lib/db/schema'
import { lerLinhas } from '@/lib/liberacao-gradual'
import { listarGruposDaLista } from '@/lib/liberacao-gradual-grupos'
import { LIBERACOES_GRADUAIS } from '@/lib/liberacao-gradual-lista'
import { montarFuncoes, separarSobras, type FuncaoDaTela, type GrupoDaTela, type SobraDaTela } from '@/lib/liberacao-gradual-tela'

export async function lerTelaDaLiberacao(): Promise<{ funcoes: FuncaoDaTela[]; grupos: GrupoDaTela[]; sobras: SobraDaTela[] }> {
  const [linhas, grupos, doBanco] = await Promise.all([
    lerLinhas(db), listarGruposDaLista(), db.select({ chave: liberacoesGradual.chave, desde: liberacoesGradual.desde }).from(liberacoesGradual),
  ])
  const desdePorChave = new Map(doBanco.map(l => [l.chave, l.desde]))
  return {
    funcoes: montarFuncoes(LIBERACOES_GRADUAIS, linhas, new Set(grupos.map(g => g.id)), desdePorChave, new Date()),
    grupos,
    sobras: separarSobras(doBanco.map(l => l.chave), LIBERACOES_GRADUAIS),
  }
}

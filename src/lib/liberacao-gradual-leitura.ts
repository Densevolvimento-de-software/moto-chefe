// Leitura da tela Liberação gradual (#364). Lê o estado de agora, direto do banco: a memória de 30 s é do servidor
// que decide para as lojas, e a tela do admin não pode mostrar o estado de antes. Quem chama confere o papel.
import { db } from '@/lib/db'
import { lerLinhasDoBanco } from '@/lib/liberacao-gradual'
import { listarGruposDaLista } from '@/lib/liberacao-gradual-grupos'
import { LIBERACOES_GRADUAIS } from '@/lib/liberacao-gradual-lista'
import { montarLinhas } from '@/lib/liberacao-gradual-regra'
import { montarFuncoes, separarSobras, type FuncaoDaTela, type GrupoDaTela, type SobraDaTela } from '@/lib/liberacao-gradual-tela'

export async function lerTelaDaLiberacao(): Promise<{ funcoes: FuncaoDaTela[]; grupos: GrupoDaTela[]; sobras: SobraDaTela[] }> {
  const [doBanco, grupos] = await Promise.all([lerLinhasDoBanco(db), listarGruposDaLista()])
  const desdePorChave = new Map(doBanco.map(l => [l.chave, l.desde]))
  return {
    funcoes: montarFuncoes(LIBERACOES_GRADUAIS, montarLinhas(doBanco), new Set(grupos.map(g => g.id)), desdePorChave, new Date()),
    grupos,
    sobras: separarSobras([...desdePorChave.keys()], LIBERACOES_GRADUAIS),
  }
}

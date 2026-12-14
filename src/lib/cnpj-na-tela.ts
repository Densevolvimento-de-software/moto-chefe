/**
 * CNPJs do grupo como as telas de conciliação e de maquininhas os mostram (#633): o número com máscara e as lojas
 * ativas que o usam. O servidor monta o rótulo e as telas só o exibem.
 */
import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, lojas } from '@/lib/db/schema'
import { cnpjsDoGrupo } from '@/lib/grupo'
import { formatarCpfCnpj } from '@/lib/documento'
import { grupoTemVariosCnpjs } from '@/lib/grupo-cnpj'

type Leitor = Pick<typeof db, 'select'>

/** `lojas`: nomes separados por vírgula, vazio se o CNPJ não tem loja ativa; `rotulo`: "CNPJ (lojas)", sem parênteses vazios. */
export type CnpjDaTela = { id: string; cnpj: string; lojas: string; rotulo: string }

/**
 * Os CNPJs do grupo, ou `null` com um só: grupo de 1 CNPJ não mostra CNPJ em tela nenhuma. A lista e a regra dos 2 ou mais
 * são as do servidor (`cnpjsDoGrupo`, `grupoTemVariosCnpjs`), com a Conta na consulta.
 */
export async function cnpjsDaTelaDoGrupo(grupo: { id: string; contaId: string }, exec: Leitor = db): Promise<CnpjDaTela[] | null> {
  const cnpjs = await cnpjsDoGrupo(grupo.contaId, grupo.id, exec)
  if (!grupoTemVariosCnpjs(cnpjs)) return null
  const lojasAtivas = await exec.select({ nome: lojas.nome, cnpjGrupoId: lojas.cnpjGrupoId }).from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(and(eq(lojas.grupoId, grupo.id), eq(grupos.contaId, grupo.contaId), eq(lojas.ativa, true)))
    .orderBy(asc(lojas.nome))
  // cnpjsDoGrupo não tem ORDER BY: sem ordenar, a ordem das telas muda entre uma carga e outra.
  return [...cnpjs].sort((a, b) => a.cnpj.localeCompare(b.cnpj)).map(c => {
    const nomes = lojasAtivas.filter(l => l.cnpjGrupoId === c.id).map(l => l.nome).join(', ')
    const cnpj = formatarCpfCnpj(c.cnpj)
    return { id: c.id, cnpj, lojas: nomes, rotulo: nomes ? `${cnpj} (${nomes})` : cnpj }
  })
}

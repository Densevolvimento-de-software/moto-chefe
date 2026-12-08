export type Objeto = { name: string; id: string | null; created_at: string | null }

/** O bucket entra por parâmetro: o Storage não existe no Postgres do CI. `listar` lança erro se a listagem falhar. */
export type Armazem = {
  listar(pasta: string, offset: number, limite: number): Promise<Objeto[]>
  remover(caminhos: string[]): Promise<void>
}

export const PAGINA = 100

/** Lista tudo antes de qualquer remoção: apagar no meio da paginação desloca o offset. */
export async function listarTudo(a: Pick<Armazem, 'listar'>, pasta: string): Promise<Objeto[]> {
  const todos: Objeto[] = []
  for (let offset = 0; ; offset += PAGINA) {
    const pagina = await a.listar(pasta, offset, PAGINA)
    todos.push(...pagina)
    if (pagina.length < PAGINA) return todos
  }
}

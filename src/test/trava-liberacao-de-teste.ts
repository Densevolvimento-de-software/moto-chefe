// As linhas da Liberação gradual são compartilhadas por todos os arquivos do test:db que as gravam (a tela e o
// mecanismo leem a tabela inteira), e eles rodam em paralelo no mesmo banco. Quem grava segura esta trava (de sessão, numa
// conexão só) do `before` ao `after`, e os arquivos esperam a vez em vez de apagar a linha uns dos outros.
const NUMERO_DA_TRAVA = 3640361

let segurando = false
/** Este processo de teste segura a trava? O helper de gravação (`semear-liberacao.ts`) exige que sim. */
export const travaSegura = () => segurando

type Conexao = { query(q: string): Promise<unknown>; release(): void }
type Pool = { connect(): Promise<Conexao> }

/** Chame depois de importar `@/lib/db` (é ele que cria o pool). Devolve a função que solta a trava. */
export async function travarChaveDeTeste(): Promise<() => Promise<void>> {
  const pool = (globalThis as { __pgPool?: Pool }).__pgPool
  if (!pool) throw new Error('importe @/lib/db antes de travar a chave de teste')
  const conexao = await pool.connect()
  await conexao.query(`select pg_advisory_lock(${NUMERO_DA_TRAVA})`)
  segurando = true
  return async () => {
    segurando = false
    await conexao.query(`select pg_advisory_unlock(${NUMERO_DA_TRAVA})`)
    conexao.release()
  }
}

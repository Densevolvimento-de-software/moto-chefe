// A única chave da lista do código ('liberacao_de_teste') é compartilhada por todos os arquivos do test:db que
// gravam liberação, e eles rodam em paralelo no mesmo banco. Quem grava segura esta trava (de sessão, numa
// conexão só) do `before` ao `after`, e os arquivos esperam a vez em vez de apagar a linha uns dos outros.
const NUMERO_DA_TRAVA = 3640361

type Conexao = { query(q: string): Promise<unknown>; release(): void }
type Pool = { connect(): Promise<Conexao> }

/** Chame depois de importar `@/lib/db` (é ele que cria o pool). Devolve a função que solta a trava. */
export async function travarChaveDeTeste(): Promise<() => Promise<void>> {
  const pool = (globalThis as { __pgPool?: Pool }).__pgPool
  if (!pool) throw new Error('importe @/lib/db antes de travar a chave de teste')
  const conexao = await pool.connect()
  await conexao.query(`select pg_advisory_lock(${NUMERO_DA_TRAVA})`)
  return async () => {
    await conexao.query(`select pg_advisory_unlock(${NUMERO_DA_TRAVA})`)
    conexao.release()
  }
}

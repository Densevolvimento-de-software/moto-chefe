import { sql, type SQL } from 'drizzle-orm'

// Usuário que os testes de Server Action devolvem no mock de getUsuarioLogado.
export type Sessao = {
  id: string
  nome?: string
  papel: string
  lojaId: string | null
  contaId: string | null
  gruposAcesso: string[]
  gruposAprovacao: string[]
}

/** Quem trabalha na loja da base, sem grupos marcados; `extra` muda o que o teste precisa. */
export const sessaoDe = (b: { lojaId: string; contaId: string }, papel: string, id: string, extra: Partial<Sessao> = {}): Sessao =>
  ({ id, nome: `${papel} de teste`, papel, lojaId: b.lojaId, contaId: b.contaId, gruposAcesso: [], gruposAprovacao: [], ...extra })

export type LinhaDoUsuario = {
  id: string; papel: string; lojaId: string | null; contaId: string | null; gruposAcesso: string[]; emiteNfSaida: boolean
}

/** Lê no banco as colunas que os testes de conclusão e de emissão usam. Não reproduz getUsuarioLogado. */
export async function lerLinhaDoUsuario(execRows: (q: SQL) => Promise<LinhaDoUsuario[]>, id: string): Promise<LinhaDoUsuario> {
  const [u] = await execRows(sql`select id, papel, loja_id as "lojaId", conta_id as "contaId", coalesce(grupos_acesso, '{}') as "gruposAcesso", emite_nf_saida as "emiteNfSaida" from usuarios where id = ${id}`)
  if (!u) throw new Error(`Usuário ${id} não existe no banco de teste`)
  return u
}

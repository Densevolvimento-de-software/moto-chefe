import { sql } from 'drizzle-orm'

// Nome cru de loja e de grupo, lido do banco: a impressão e o cabeçalho comparam com o que a página escreve.
// O import do banco fica dentro da função: o módulo lê DATABASE_URL, que o arquivo de teste define antes de chamar.
export async function nomeDaLoja(lojaId: string): Promise<string> {
  const { execRows } = await import('@/lib/db')
  return (await execRows(sql`select nome from lojas where id = ${lojaId}`))[0].nome
}

export async function nomeDoGrupo(grupoId: string): Promise<string> {
  const { execRows } = await import('@/lib/db')
  return (await execRows(sql`select nome from grupos where id = ${grupoId}`))[0].nome
}

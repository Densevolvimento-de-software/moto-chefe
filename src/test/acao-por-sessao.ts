import { mock } from 'node:test'

/**
 * Fronteira de fora do Next para teste de banco de Server Action: a sessão de quem chama (`entrar`), cookies
 * vazios e `revalidatePath` sem efeito. Escopo, empresa e gravação rodam de verdade. Chame no topo do arquivo,
 * antes de importar a ação; `restaurar` no `after`.
 */
export function acaoPorSessao() {
  let sessao: Record<string, unknown> = {}
  const mocks = [
    mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
    mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
    mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  ]
  return {
    entrar(usuario: Record<string, unknown>) { sessao = usuario },
    restaurar() { for (const m of mocks) m.restore() },
  }
}

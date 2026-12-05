/**
 * Roda o teste como deploy de produção (o gate do client recusa produção fora dele) e devolve
 * o VERCEL_ENV de antes, mesmo se o teste falhar.
 */
export async function comDeployDeProducao<T>(teste: () => Promise<T>): Promise<T> {
  const antes = process.env.VERCEL_ENV
  process.env.VERCEL_ENV = 'production'
  try {
    return await teste()
  } finally {
    if (antes === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = antes
  }
}

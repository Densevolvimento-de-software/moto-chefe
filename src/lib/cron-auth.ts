import { bearerConfere, iguaisEmTempoConstante } from '@/lib/tempo-constante'

/**
 * Confere o CRON_SECRET das rotas de cron. O cron da Vercel manda
 * `Authorization: Bearer <segredo>`; a chamada manual, `x-cron-secret`.
 * Sem o segredo no servidor, nada passa.
 */
export function cronAutorizado(req: Request): boolean {
  const segredo = process.env.CRON_SECRET
  if (!segredo) return false
  const manual = req.headers.get('x-cron-secret')
  return bearerConfere(req.headers.get('authorization'), segredo) || (manual !== null && iguaisEmTempoConstante(manual, segredo))
}

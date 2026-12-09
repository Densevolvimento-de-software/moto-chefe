/**
 * Trava dos passos da réplica no staging (docs/infra/staging-replica-inventario.md, §5): sai com erro
 * se DATABASE_URL e NEXT_PUBLIC_SUPABASE_URL não forem o mova-staging. Uso:
 *   npx dotenv-cli -e .env.local -- node --import tsx scripts/conferir-alvo.ts
 */
import { descreverAlvo, motivoRecusaForaDoStaging, rotuloAlvo } from './lib/alvo-banco'

const url = process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL não definida.')
  process.exit(1)
}
console.log(rotuloAlvo(descreverAlvo(url)))
const recusa = motivoRecusaForaDoStaging(url, process.env.NEXT_PUBLIC_SUPABASE_URL)
if (recusa) {
  console.error(`Recusado: ${recusa}`)
  process.exit(1)
}
console.log('OK: mova-staging.')

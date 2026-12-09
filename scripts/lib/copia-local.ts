/**
 * Trava do `--alvo copia-local` do anonimizar-replica.ts. A cópia local tem a marca
 * public._copia_local_prod (criada pelo prod-local/copiar-prod.py depois do restore). A produção
 * não tem, então um túnel para ela, mesmo em 127.0.0.1:54322 com usuário sem ref, não passa.
 */
import type { AlvoBanco } from './alvo-banco'

const HOST_COPIA_LOCAL = '127.0.0.1:54322'
export const TABELA_MARCA_COPIA_LOCAL = 'public._copia_local_prod'

/**
 * Antes de conectar, `temMarca` fica de fora: só host e ref. Depois, com a marca lida no banco,
 * a regra completa.
 */
export function motivoRecusaCopiaLocal(alvo: AlvoBanco, temMarca?: boolean): string | null {
  if (alvo.host !== HOST_COPIA_LOCAL) return `o host não é o da cópia local (${HOST_COPIA_LOCAL}).`
  if (alvo.ref !== null) return 'a URL tem ref de projeto Supabase: não é a cópia local.'
  if (temMarca === false) return `o banco não tem ${TABELA_MARCA_COPIA_LOCAL}: não foi criado pelo copiar-prod.py.`
  return null
}

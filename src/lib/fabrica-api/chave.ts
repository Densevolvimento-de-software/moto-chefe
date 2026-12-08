import { cifrar, decifrar } from '@/lib/cripto'

// Chave da API da Motochefe, uma por loja, em `lojas.fabrica_api_chave`. Grava cifrada com
// cripto.ts, como a senha do portal (fabrica-senha.ts): quem lê o banco não lê a chave.

const RE_CHAVE = /^mcb_live_[A-Za-z0-9]{40}$/

export function normalizarChave(bruta: string): string {
  return bruta.trim()
}

export function chaveValida(chave: string): boolean {
  return RE_CHAVE.test(chave)
}

export function cifrarChave(chave: string): string {
  return cifrar(chave)
}

/** Chave em claro para chamar a API; nula quando a loja ainda não tem chave. */
export function lerChave(pacote: string | null): string | null {
  if (!pacote) return null
  return decifrar(pacote).toString('utf8')
}

/** Só o final aparece na tela, para o usuário reconhecer qual chave está salva. */
export function finalDaChave(chave: string): string {
  return chave.slice(-4)
}

import { cifrar, lerSegredo } from '@/lib/cripto'

// Senha do portal da fábrica em `lojas.fabrica_senha` (#292). Grava cifrada com
// cripto.ts, como o certificado A1: quem lê o banco não entra no portal da loja.

export function cifrarSenhaFabrica(senha: string): string {
  return cifrar(senha)
}

/**
 * Senha pronta para o login no portal. Aceita ainda a senha em texto puro: as
 * gravadas antes da #292 seguem assim até o scripts/cifrar-senhas-fabrica.ts rodar
 * no banco, e o deploy pode chegar antes dele.
 */
export function lerSenhaFabrica(valor: string | null): string | null {
  return lerSegredo(valor)
}

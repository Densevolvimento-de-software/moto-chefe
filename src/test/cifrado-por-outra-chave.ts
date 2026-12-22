import { cifrar } from '../lib/cripto'

const OUTRA_CHAVE = 'b'.repeat(64)

/** Cifra como se outra instalação (outra CERT_MASTER_KEY) tivesse gravado: com a chave certa de volta, o pacote não abre. */
export function cifradoPorOutraChave(valor: string): string {
  const minha = process.env.CERT_MASTER_KEY
  process.env.CERT_MASTER_KEY = OUTRA_CHAVE
  try {
    return cifrar(valor)
  } finally {
    if (minha === undefined) delete process.env.CERT_MASTER_KEY
    else process.env.CERT_MASTER_KEY = minha
  }
}

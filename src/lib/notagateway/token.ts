import { RecusaUsuario } from '@/lib/resultado-action'
import { normalizarToken } from '@/lib/token-colado'

export const FRASE_SERVIDOR_INCOMPLETO = 'Não deu para falar com a Nota Gateway agora: a configuração do servidor está incompleta. Avise a equipe do MOVA.'

/** Lida na chamada, nunca no import: build e testes não podem depender da variável. */
export function tokenDaNotaGateway(): string {
  const token = normalizarToken(process.env.NOTAGATEWAY_TOKEN)
  if (!token) throw new RecusaUsuario(FRASE_SERVIDOR_INCOMPLETO)
  return token
}

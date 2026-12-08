import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { ordensServico } from '@/lib/db/schema'
import { podeAgirNaLoja, podeLerNaLoja, type Acesso } from '@/lib/acesso-registro'
import { lojaNoEscopo } from '@/lib/conta'

type Executor = Pick<typeof db, 'select'>

/**
 * OS em que o usuário pode agir (ou, com acesso 'ler', ver: detalhe da OS), ou null. A Conta entra no where;
 * a regra de loja vem depois. OS de outra Conta (ou de loja que ele não opera)
 * volta null, igual a OS inexistente: quem chama responde "OS não encontrada" nos dois casos,
 * para a frase não revelar que ela existe em outra Conta (#404).
 */
export async function osDoUsuario(
  usuario: Parameters<typeof podeAgirNaLoja>[0],
  osId: string,
  exec: Executor = db,
  acesso: Acesso = 'agir',
) {
  const daConta = lojaNoEscopo(usuario, ordensServico.lojaId)
  if (daConta === null) return null
  const [os] = await exec
    .select({ lojaId: ordensServico.lojaId, status: ordensServico.status })
    .from(ordensServico)
    .where(and(eq(ordensServico.id, osId), daConta))
    .limit(1)
  const pode = acesso === 'ler' ? podeLerNaLoja : podeAgirNaLoja
  if (!os || !(await pode(usuario, os.lojaId, exec))) return null
  return os
}

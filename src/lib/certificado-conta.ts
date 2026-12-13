import { db } from '@/lib/db'
import { cnpjsDaConta } from '@/lib/grupo'
import { certificateMatchesGroup } from '@/lib/certificado-grupo'
import { somenteDigitos } from '@/lib/grupo-cnpj'

type Executor = Pick<typeof db, 'select'>

export async function certificateIsAllowedForCnpj(
  certificateCnpj: string,
  cnpjAlvo: string,
  contaId: string,
  exec: Executor = db,
): Promise<boolean> {
  const contaCnpjs = (await cnpjsDaConta(contaId, exec)).map(c => c.cnpj)
  // Sem esta guarda, um alvo de outra Conta com a raiz de um CNPJ desta Conta passaria.
  if (!contaCnpjs.some(cnpj => somenteDigitos(cnpj) === somenteDigitos(cnpjAlvo))) return false
  return certificateMatchesGroup(certificateCnpj, cnpjAlvo, contaCnpjs)
}

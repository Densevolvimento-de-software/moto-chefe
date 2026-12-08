import { cnpjTem14Digitos, somenteDigitos } from '@/lib/grupo-cnpj'

export function certificateMatchesGroup(certificateCnpj: string, groupCnpj: string, accountGroupCnpjs: readonly string[]): boolean {
  const certificado = somenteDigitos(certificateCnpj)
  const grupo = somenteDigitos(groupCnpj)
  if (!cnpjTem14Digitos(certificateCnpj) || !cnpjTem14Digitos(groupCnpj)) return false
  const titularNaConta = accountGroupCnpjs.some(cnpj => somenteDigitos(cnpj) === certificado)
  return titularNaConta && certificado.slice(0, 8) === grupo.slice(0, 8)
}

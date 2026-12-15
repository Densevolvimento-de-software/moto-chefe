// O que a tela Notas Recebidas lê da leitura da SEFAZ por CNPJ (#629): quem tem certificado A1 e o estado de cada CNPJ.
import { db } from '@/lib/db'
import { certificadosDigitais, nfeDfeSync } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'

/** Ids dos CNPJs do grupo que têm A1. Só a coluna do CNPJ: o arquivo e a senha do certificado ficam no servidor da leitura. */
export async function cnpjsComCertificado(grupoId: string): Promise<Set<string>> {
  const linhas = await db.select({ cnpjGrupoId: certificadosDigitais.cnpjGrupoId }).from(certificadosDigitais).where(eq(certificadosDigitais.grupoId, grupoId))
  return new Set(linhas.map(l => l.cnpjGrupoId))
}

// O que a tela Notas Recebidas lê da leitura da SEFAZ por CNPJ (#629): quem tem certificado A1 e o estado de cada CNPJ.
import { db } from '@/lib/db'
import { certificadosDigitais, nfeDfeSync } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'

export type EstadoDaLeitura = { proximaConsultaEm: Date | null; ultimoCstat: number | null; ultimoErro: string | null; atualizadoEm: Date }
const COLUNAS_DO_ESTADO = {
  proximaConsultaEm: nfeDfeSync.proximaConsultaEm,
  ultimoCstat: nfeDfeSync.ultimoCstat,
  ultimoErro: nfeDfeSync.ultimoErro,
  atualizadoEm: nfeDfeSync.atualizadoEm,
}

/** Ids dos CNPJs do grupo que têm A1. Só a coluna do CNPJ: o arquivo e a senha do certificado ficam no servidor da leitura. */
export async function cnpjsComCertificado(grupoId: string): Promise<Set<string>> {
  const linhas = await db.select({ cnpjGrupoId: certificadosDigitais.cnpjGrupoId }).from(certificadosDigitais).where(eq(certificadosDigitais.grupoId, grupoId))
  return new Set(linhas.map(l => l.cnpjGrupoId))
}

/**
 * Grupo de 1 CNPJ: a linha de estado do grupo. Colunas explícitas e sem `cnpj_grupo_id`: o staging (o banco do preview) só recebe a
 * 0258 quando a feature chega na dev.
 */
export async function estadoDoGrupo(grupoId: string): Promise<EstadoDaLeitura | null> {
  const [estado] = await db.select(COLUNAS_DO_ESTADO).from(nfeDfeSync).where(eq(nfeDfeSync.grupoId, grupoId)).limit(1)
  return estado ?? null
}

/** Grupo de 2 ou mais CNPJs: o estado de cada um, pelo id do CNPJ, e quem tem A1. Só aqui a coluna da 0258 entra na consulta. */
export async function leituraPorCnpj(grupoId: string) {
  const [linhas, comA1] = await Promise.all([
    db.select({ cnpjGrupoId: nfeDfeSync.cnpjGrupoId, ...COLUNAS_DO_ESTADO }).from(nfeDfeSync).where(eq(nfeDfeSync.grupoId, grupoId)),
    cnpjsComCertificado(grupoId),
  ])
  return { estados: new Map(linhas.map(({ cnpjGrupoId, ...estado }): [string, EstadoDaLeitura] => [cnpjGrupoId, estado])), comA1 }
}

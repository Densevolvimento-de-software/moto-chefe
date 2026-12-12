import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cnpjsGrupo } from '@/lib/db/schema'
import { complementoDeConfiguracao } from '@/lib/nf-saida-vendedor'
import { configNotaGatewayDoCnpj, type ConfigNotaGateway } from './client'
import { configDaNotaPorCnpj } from './emissor-da-nota'
import type { CnpjEmissor } from './frase-emissao'
import { podeConfigurarFiscal } from '@/app/(dashboard)/vendas/papeis-nf-saida'

// Arquivo à parte: o teste de emissor-da-nota.ts não pode importar o client, que puxa @/lib/db ao ser carregado.

/** Número e razão do CNPJ da nota. O id tem de sair de NF lida com o filtro da Conta, como em `configNotaGatewayDoCnpj`. */
async function cnpjDaNota(cnpjGrupoId: string): Promise<CnpjEmissor | null> {
  const [r] = await db.select({ cnpj: cnpjsGrupo.cnpj, razaoSocial: cnpjsGrupo.razaoSocial })
    .from(cnpjsGrupo).where(eq(cnpjsGrupo.id, cnpjGrupoId)).limit(1)
  return r ?? null
}

/** Config do CNPJ da nota, com a frase de configuração que o papel de quem pede pode resolver. */
export function configDaNotaDoPapel(cnpjGrupoId: string | null, papel: string): Promise<ConfigNotaGateway> {
  return configDaNotaPorCnpj(cnpjGrupoId, configNotaGatewayDoCnpj, complementoDeConfiguracao(podeConfigurarFiscal(papel)), cnpjDaNota)
}

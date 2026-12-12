import { complementoDeConfiguracao } from '@/lib/nf-saida-vendedor'
import { configNotaGatewayDoCnpj, type ConfigNotaGateway } from './client'
import { configDaNotaPorCnpj } from './emissor-da-nota'
import { podeConfigurarFiscal } from '@/app/(dashboard)/vendas/papeis-nf-saida'

// Arquivo à parte: o teste de emissor-da-nota.ts não pode importar o client, que puxa @/lib/db ao ser carregado.

/** Config do CNPJ da nota, com a frase de configuração que o papel de quem pede pode resolver. */
export function configDaNotaDoPapel(cnpjGrupoId: string | null, papel: string): Promise<ConfigNotaGateway> {
  return configDaNotaPorCnpj(cnpjGrupoId, configNotaGatewayDoCnpj, complementoDeConfiguracao(podeConfigurarFiscal(papel)))
}

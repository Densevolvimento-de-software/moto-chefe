import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import { RecusaUsuario } from '@/lib/resultado-action'

type ConfigDoCnpj = (cnpjGrupoId: string) => Promise<ConfigNotaGateway | null>

/** Sem CNPJ gravado não há empresa na NG para consultar ou cancelar a nota; a config do grupo não serve de reserva. */
export const SEM_CNPJ_GRAVADO = 'Esta nota está sem o CNPJ gravado. Avise a equipe do MOVA.'

async function configDoCnpjDaNota(cnpjGrupoId: string | null, configDoCnpj: ConfigDoCnpj, recusaSemConfig: string): Promise<ConfigNotaGateway> {
  if (!cnpjGrupoId) throw new RecusaUsuario(SEM_CNPJ_GRAVADO)
  const cfg = await configDoCnpj(cnpjGrupoId)
  if (!cfg) throw new RecusaUsuario(recusaSemConfig)
  return cfg
}

/**
 * Config do CNPJ em que a nota foi gravada (#628). Nota já gravada se lê por ela, e não pela config do grupo:
 * a config do grupo pode ser de outro CNPJ.
 */
export function configDaNotaPorCnpj(cnpjGrupoId: string | null, configDoCnpj: ConfigDoCnpj, complemento: string): Promise<ConfigNotaGateway> {
  return configDoCnpjDaNota(cnpjGrupoId, configDoCnpj, `Emissão pelo MOVA não configurada para este grupo. ${complemento}`)
}

/**
 * Nota já existente se consulta na empresa NG do CNPJ dela: a chave da Conta pode ter
 * mudado o emissor depois (#552). Sem essa configuração não dá para saber se ela vale,
 * e emitir outra seria a segunda NF da venda.
 */
export async function configDaNotaExistente(
  cnpjGrupoIdDaNota: string | null,
  emissor: { cnpjGrupoId: string; cfg: ConfigNotaGateway },
  configDoCnpj: ConfigDoCnpj,
  complemento: string,
): Promise<ConfigNotaGateway> {
  if (cnpjGrupoIdDaNota === emissor.cnpjGrupoId) return emissor.cfg
  return configDoCnpjDaNota(cnpjGrupoIdDaNota, configDoCnpj, `Esta venda tem uma NF anterior por outro CNPJ da Conta, sem emissão configurada para consultá-la. ${complemento}`)
}

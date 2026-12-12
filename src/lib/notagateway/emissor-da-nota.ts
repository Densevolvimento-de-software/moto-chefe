import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import { RecusaUsuario } from '@/lib/resultado-action'

/**
 * Nota já existente se consulta na empresa NG do CNPJ dela: a chave da Conta pode ter
 * mudado o emissor depois (#552). Sem essa configuração não dá para saber se ela vale,
 * e emitir outra seria a segunda NF da venda.
 */
export async function configDaNotaExistente(
  cnpjGrupoIdDaNota: string | null,
  emissor: { cnpjGrupoId: string; cfg: ConfigNotaGateway },
  configDoCnpj: (cnpjGrupoId: string) => Promise<ConfigNotaGateway | null>,
  complemento: string,
): Promise<ConfigNotaGateway> {
  if (cnpjGrupoIdDaNota === emissor.cnpjGrupoId) return emissor.cfg
  const cfg = cnpjGrupoIdDaNota ? await configDoCnpj(cnpjGrupoIdDaNota) : null
  if (!cfg) throw new RecusaUsuario(`Esta venda tem uma NF anterior por outro CNPJ da Conta, sem emissão configurada para consultá-la. ${complemento}`)
  return cfg
}

// A URL do mcp.ai do grupo antes de ir ao banco (#634, PR3a-2 C): o Editar grupo e a página do Open Finance cifram pela mesma regra.
import { cifrar } from '@/lib/cripto'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ehUrlHttps } from '@/lib/url-mcp'

/**
 * A URL carrega o segredo de acesso dentro dela, por isso nunca é gravada em claro (mesmo cofre do certificado A1). Sem https a
 * credencial viajaria aberta: recusa com a frase do Editar grupo, a que os testes dele já fixam.
 */
export function cifrarUrlMcp(url: string): string {
  if (!ehUrlHttps(url)) throw new RecusaUsuario('A chave do mcp.ai precisa ser a URL do endpoint, começando com https://')
  return cifrar(url)
}

/**
 * `undefined` = não mexer na coluna; `null` = apagar; string = novo valor cifrado. Campo em branco é "não mexi",
 * porque o valor nunca volta para a tela.
 */
export function cifrarChaveMcp(dados: { mcpaiRemover?: boolean; mcpaiEndpointUrl?: string }): string | null | undefined {
  if (dados.mcpaiRemover) return null
  const url = dados.mcpaiEndpointUrl?.trim()
  return url ? cifrarUrlMcp(url) : undefined
}

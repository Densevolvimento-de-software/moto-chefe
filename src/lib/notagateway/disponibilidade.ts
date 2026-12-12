import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import { RecusaUsuario } from '@/lib/resultado-action'

export type DisponibilidadeNf = {
  disponivel: boolean
  ambiente: 'Homologacao' | 'Producao' | null
  /** Por que a emissão pelo MOVA não aparece, quando é um problema a corrigir (#578). */
  aviso: string | null
}

export const SEM_EMISSAO: DisponibilidadeNf = { disponivel: false, ambiente: null, aviso: null }

const AVISO_SEM_CONFIG = 'Emissão pelo MOVA não configurada neste grupo. Peça à administração.'

/**
 * Grupo sem configuração não emite pelo MOVA: some calado, exceto para o vendedor, que ouve que
 * falta pedir à administração (sem o aviso ele não tem o que fazer na tela). Grupo de outro CNPJ
 * (#552) continua com a opção, e a prévia diz o que falta. Credencial que não se lê é problema a
 * corrigir: vira aviso e bloqueia. Sem a variável do token, o aviso é a frase do servidor
 * (`RecusaUsuario`); de qualquer outro erro, o texto não vai à tela, porque pode trazer trecho da
 * credencial.
 */
export async function disponibilidadeDoGrupo(
  nomeGrupo: string,
  lerConfig: () => Promise<ConfigNotaGateway | null>,
  /** Só quem configura a nota fiscal tem o item no menu; os outros pedem a quem tem. */
  podeConfigurar: boolean,
  /** Vendedor com permissão: é quem ouve o aviso de que falta configurar. */
  ehVendedor: boolean,
  /** Grupo de entrada de outro CNPJ (#552): a opção aparece mesmo sem configuração. */
  outroCnpj: boolean,
): Promise<DisponibilidadeNf> {
  let cfg: ConfigNotaGateway | null
  try {
    cfg = await lerConfig()
  } catch (e) {
    // Variável do token ausente é do servidor: salvar de novo na tela não resolve.
    if (e instanceof RecusaUsuario) return { ...SEM_EMISSAO, aviso: e.message }
    const passo = podeConfigurar ? 'Salve de novo em Configuração → Notas Fiscais.' : 'Peça a um administrador para salvar de novo em Configuração → Notas Fiscais.'
    return { ...SEM_EMISSAO, aviso: `Credencial da Nota Gateway de ${nomeGrupo} com problema. ${passo}` }
  }
  if (cfg) return { disponivel: true, ambiente: cfg.ambiente, aviso: null }
  return { disponivel: outroCnpj, ambiente: null, aviso: ehVendedor ? AVISO_SEM_CONFIG : null }
}

import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import { cnpjComRazao, fraseNaoPronto, type CnpjEmissor } from '@/lib/notagateway/frase-emissao'
import { RecusaUsuario } from '@/lib/resultado-action'

/** O que a configuração da Nota Gateway diz sobre o CNPJ que emite. */
export type DisponibilidadeDaEmissao = {
  disponivel: boolean
  ambiente: 'Homologacao' | 'Producao' | null
  /** Por que a emissão pelo MOVA não aparece, quando é um problema a corrigir (#578). */
  aviso: string | null
}

/**
 * O que a janela da NF de saída precisa saber ao abrir. `tributacaoEditavel` (#842) é a chave do grupo que emite: a forma da
 * janela (painel ou diálogo) segue a mesma chave que decide a conferência em abas. Quem lê a chave é a action, não a configuração.
 */
export type DisponibilidadeNf = DisponibilidadeDaEmissao & { tributacaoEditavel: boolean }

const SEM_EMISSAO_DA_CONFIG: DisponibilidadeDaEmissao = { disponivel: false, ambiente: null, aviso: null }
export const SEM_EMISSAO: DisponibilidadeNf = { ...SEM_EMISSAO_DA_CONFIG, tributacaoEditavel: false }

/**
 * CNPJ que emite sem configuração não emite pelo MOVA: some calado, exceto para o vendedor, que ouve o que falta
 * no CNPJ que emite (a mesma frase da prévia). Grupo de outro CNPJ (#552) continua com a opção. Falha ao
 * ler a configuração ou as faltas bloqueia com aviso, mas a tela não a conserta: a frase é a mesma para
 * qualquer papel. Sem a variável do token, o aviso é a frase do servidor (`RecusaUsuario`); de qualquer
 * outro erro, o texto não vai à tela, porque pode trazer trecho da credencial.
 */
export async function disponibilidadeDoGrupo(
  emissor: CnpjEmissor,
  lerConfig: () => Promise<ConfigNotaGateway | null>,
  /** Só roda sem configuração e para o vendedor: é quem ouve as faltas. */
  lerFaltas: () => Promise<string[]>,
  /** Vendedor com permissão: é quem ouve o aviso de que falta configurar. */
  ehVendedor: boolean,
  /** Grupo de entrada de outro CNPJ (#552): a opção aparece mesmo sem configuração. */
  outroCnpj: boolean,
): Promise<DisponibilidadeDaEmissao> {
  let cfg: ConfigNotaGateway | null
  let faltas: string[] = []
  // O log diz qual leitura falhou, para o diagnóstico; o aviso é o mesmo para as duas, porque a tela não conserta nenhuma.
  let leitura = 'da configuração'
  try {
    cfg = await lerConfig()
    leitura = 'das faltas'
    if (!cfg && ehVendedor) faltas = await lerFaltas()
  } catch (e) {
    // Variável do token ausente é do servidor: salvar de novo na tela não resolve.
    if (e instanceof RecusaUsuario) return { ...SEM_EMISSAO_DA_CONFIG, aviso: e.message }
    console.error(`[disponibilidade-ng] Leitura ${leitura} falhou:`, e instanceof Error ? e.name : 'erro')
    return { ...SEM_EMISSAO_DA_CONFIG, aviso: `Não deu para ler a configuração da Nota Gateway de ${cnpjComRazao(emissor)} agora. Tente de novo em instantes. Se continuar, avise a equipe do MOVA.` }
  }
  if (cfg) return { disponivel: true, ambiente: cfg.ambiente, aviso: null }
  return { disponivel: outroCnpj, ambiente: null, aviso: ehVendedor && faltas.length ? fraseNaoPronto(emissor, faltas, false) : null }
}

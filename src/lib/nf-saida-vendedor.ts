// Permissão de NF de saída por vendedor (ADR-0024, #533). Regra pura, sem banco nem sessão: o que depende só do pedido e
// do papel do alvo. Alcance do sócio e liberação do grupo ficam na action de concessão.

import { MENSAGEM_PEDIDO_INVALIDO } from './liberacao-gradual-mudanca'

import type { CorrecaoNf } from './notagateway/correcao'

const MENSAGEM_NCM_CEST_DA_ADMINISTRACAO = 'NCM e CEST são corrigidos pela administração.'
const MENSAGEM_SO_IE_DO_COMPRADOR = 'Só a inscrição estadual do comprador muda aqui; o resto do cadastro é com a administração.'
// A confirmar com o Luis (#535): hoje o vendedor corrige só a IE do comprador.
const CAMPOS_DO_COMPRADOR_DO_VENDEDOR: readonly string[] = ['clienteIndicadorIe', 'clienteInscricaoEstadual']

const iguais = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '')

/** Recusa o que o vendedor muda no reenvio além da IE do comprador. Campo igual ao cadastro não conta. */
export function recusaCorrecaoDoVendedor(correcao: CorrecaoNf, atuais: Required<Pick<CorrecaoNf, 'comprador' | 'moto'>>): string | null {
  const moto = correcao.moto
  if (moto && !(iguais(moto.ncm, atuais.moto.ncm) && iguais(moto.cest, atuais.moto.cest))) return MENSAGEM_NCM_CEST_DA_ADMINISTRACAO
  const doCadastro = atuais.comprador as Record<string, unknown>
  const mudouOutroCampo = Object.entries(correcao.comprador ?? {}).some(([campo, valor]) =>
    !CAMPOS_DO_COMPRADOR_DO_VENDEDOR.includes(campo) && !iguais(valor, doCadastro[campo]))
  return mudouOutroCampo ? MENSAGEM_SO_IE_DO_COMPRADOR : null
}

const PAPEL_COM_PERMISSAO_NF_SAIDA = 'vendedor'
export const MENSAGEM_SO_VENDEDOR = 'Só vendedor recebe a permissão de NF de saída'

/** O pedido diz sim (true) ou não (false). Qualquer outro valor é pedido forjado ou defeito da tela. */
export function recusaDoPedidoNfSaida(ligado: unknown): string | null {
  return typeof ligado === 'boolean' ? null : MENSAGEM_PEDIDO_INVALIDO
}

/** Quem pode receber a permissão. A tela e o servidor perguntam aqui, para não decidir de jeitos diferentes. */
export function podeReceberPermissaoNfSaida(papel: string): boolean {
  return papel === PAPEL_COM_PERMISSAO_NF_SAIDA
}

/** Só o vendedor recebe a permissão. O papel vem do banco, nunca do pedido. */
export function recusaDoAlvoNfSaida(papel: string): string | null {
  return podeReceberPermissaoNfSaida(papel) ? null : MENSAGEM_SO_VENDEDOR
}

/** Por que o vendedor não emite nem vê a NF desta venda (#535). */
export type RecusaDaVendaNf = 'fora_da_loja' | 'sem_permissao' | 'liberacao_desligada'

/**
 * O vendedor emite e vê a NF só da venda da própria loja, com a permissão ligada e a função liberada na loja e no
 * grupo que emite (moto de outro CNPJ, #552). Venda de outra loja responde como inexistente: não revela que existe.
 */
export function recusaDaVendaParaVendedor(c: {
  papel: string; emiteNfSaida: boolean; lojaDoUsuario: string | null; lojaDaVenda: string
  liberadaNaLoja: boolean; liberadaNoEmissor: boolean
}): RecusaDaVendaNf | null {
  if (c.lojaDoUsuario !== c.lojaDaVenda) return 'fora_da_loja'
  if (!podeReceberPermissaoNfSaida(c.papel) || !c.emiteNfSaida) return 'sem_permissao'
  return c.liberadaNaLoja && c.liberadaNoEmissor ? null : 'liberacao_desligada'
}

/**
 * Ids das vendas da lista em que o vendedor vê o botão de NF (#535). A tela usa a mesma regra do
 * servidor, venda por venda: o grupo que emite entra na conta (moto de outro CNPJ, #552).
 */
export function vendasComNfDoVendedor(c: {
  papel: string; emiteNfSaida: boolean; lojaDoUsuario: string | null
  vendas: { id: string; lojaId: string; grupoEmissorId: string | null }[]
  liberadaNaLoja: (lojaId: string) => boolean; liberadaNoGrupo: (grupoId: string) => boolean
}): Set<string> {
  return new Set(c.vendas
    .filter(v => recusaDaVendaParaVendedor({
      papel: c.papel, emiteNfSaida: c.emiteNfSaida, lojaDoUsuario: c.lojaDoUsuario, lojaDaVenda: v.lojaId,
      liberadaNaLoja: c.liberadaNaLoja(v.lojaId),
      liberadaNoEmissor: v.grupoEmissorId !== null && c.liberadaNoGrupo(v.grupoEmissorId),
    }) === null)
    .map(v => v.id))
}

// Permissão de NF de saída por vendedor (ADR-0024, #533). Regra pura, sem banco nem sessão: o que depende só do pedido e
// do papel do alvo. Alcance do sócio e liberação do grupo ficam na action de concessão.

import { MENSAGEM_PEDIDO_INVALIDO } from './liberacao-gradual-mudanca'

import type { CorrecaoNf } from './notagateway/correcao'
import { transporteMudado, type DadosTransporte } from './notagateway/transporte'
import type { AnosDaNota } from './notagateway/veiculo'
import type { CompradorVenda } from './venda-comprador'

const MENSAGEM_NCM_CEST_DA_ADMINISTRACAO = 'NCM e CEST são corrigidos pela administração.'
const MENSAGEM_SO_IE_DO_COMPRADOR = 'Só a inscrição estadual do comprador muda aqui; o resto do cadastro é com a administração.'

/** O vendedor só vê a tributação da nota (#842): a edição forjada que muda a nota, válida ou não, é recusada no servidor. */
export const MENSAGEM_TRIBUTACAO_DA_ADMINISTRACAO = 'A tributação da nota é alterada pela administração.'

/** Venda que exige o ano da nota: quem não administra não o preenche, então o reenvio espera a administração (#535). */
export const MENSAGEM_ANO_DA_ADMINISTRACAO = 'Para o veículo, o ano da nota ou o DIFAL, peça à administração.'

/** Com recusa aberta (a última tentativa recusada), a venda que exige ano não sai pelo vendedor, mesmo com o ano da recusa: a tela também bloqueia. */
export const recusaDoAnoDoVendedor = (exigeAno: boolean): string | null => (exigeAno ? MENSAGEM_ANO_DA_ADMINISTRACAO : null)
// A confirmar com o Luis (#535): hoje o vendedor corrige só a IE do comprador.
const CAMPOS_DO_COMPRADOR_DO_VENDEDOR: readonly string[] = ['clienteIndicadorIe', 'clienteInscricaoEstadual']

/** O cadastro inteiro que a recusa compara: todo campo do comprador, para que nenhum pedido passe sem referência. */
export type CadastroDaVenda = { comprador: Partial<Record<keyof CompradorVenda, string | null>>; moto: { ncm: string; cest: string } }

/** Vazio e nulo contam como igual: o campo que alguém apagou de volta é o que o cadastro tem. */
export const iguais = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '')

/** Campo que não é IE e muda o cadastro, ou que o cadastro nem tem (campo sem referência não passa). */
const mudaAlemDaIe = (campos: object | null | undefined, doCadastro: Record<string, unknown>) =>
  Object.entries(campos ?? {}).some(([campo, valor]) =>
    !CAMPOS_DO_COMPRADOR_DO_VENDEDOR.includes(campo) && (!Object.hasOwn(doCadastro, campo) || !iguais(valor, doCadastro[campo])))

/**
 * Recusa o que o vendedor muda no reenvio além da IE do comprador: no comprador, no ieComprador (nota denegada)
 * e na moto. Vale para todo reenvio do vendedor. Campo igual ao cadastro não conta; vazio e nulo contam como igual.
 */
export function recusaCorrecaoDoVendedor(correcao: CorrecaoNf, atuais: CadastroDaVenda): string | null {
  const moto = correcao.moto
  if (moto && !(iguais(moto.ncm, atuais.moto.ncm) && iguais(moto.cest, atuais.moto.cest))) return MENSAGEM_NCM_CEST_DA_ADMINISTRACAO
  const doCadastro = atuais.comprador as Record<string, unknown>
  return [correcao.comprador, correcao.ieComprador].some(campos => mudaAlemDaIe(campos, doCadastro)) ? MENSAGEM_SO_IE_DO_COMPRADOR : null
}

const temValor = (v: unknown): boolean =>
  v != null && (typeof v === 'string' ? v.trim() !== '' : typeof v === 'object' ? Object.values(v).some(temValor) : true)

/** O que o vendedor mudou em relação ao que a tela mostrava: um sim ou não por campo. */
export type CamposMudados = { renave: boolean; transporte: boolean; observacao: boolean; difal: boolean; anoNota: boolean }

/**
 * O reenvio do vendedor não mexe em RENAVE, transporte, observação, DIFAL nem ano da nota: qualquer mudança recusa
 * com a frase da IE. Vale para o que sairia diferente na nota, então apagar a observação editada também conta.
 */
export function recusaCamposFiscaisDoVendedor(mudou: CamposMudados): string | null {
  return Object.values(mudou).some(Boolean) ? MENSAGEM_SO_IE_DO_COMPRADOR : null
}

/** O que a tela do vendedor já mostra antes de ele mexer, pelo mesmo caminho da prévia. */
export type BaseDaTela = { transporte: DadosTransporte; observacao: string | null; anoNota: AnosDaNota }

const anosIguais = (a: AnosDaNota | null | undefined, b: AnosDaNota) =>
  (a?.anoFabricacao ?? '') === b.anoFabricacao && (a?.anoModelo ?? '') === b.anoModelo

/** Vazio e nulo saem como o padrão da nota (observacaoDaNota), então entre eles não há mudança. */
const textoDaNota = (t: string | null | undefined) => (t ?? '').trim()

/**
 * Compara o que chegou com o que a tela mostrava. Observação e ano que vieram da nota anterior voltam pela
 * tela e não contam; RENAVE e DIFAL contam quando têm algum valor digitado.
 */
export function mudancasDaTela(
  enviados: { renave?: unknown; transporte?: DadosTransporte; observacao?: string | null; difal?: unknown; anoNota?: AnosDaNota | null },
  base: BaseDaTela,
): CamposMudados {
  return {
    renave: temValor(enviados.renave),
    transporte: transporteMudado(enviados.transporte, base.transporte) !== undefined,
    observacao: textoDaNota(enviados.observacao) !== textoDaNota(base.observacao),
    difal: temValor(enviados.difal),
    anoNota: !anosIguais(enviados.anoNota, base.anoNota),
  }
}

/** Quem não é administração não abre a tela de Notas fiscais: a mensagem de configuração aponta para o pedido à administração. */
export const complementoDeConfiguracao = (podeAdministrar: boolean) =>
  podeAdministrar ? 'Veja Admin → Notas fiscais' : 'Peça à administração'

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

/** Vendedor com a permissão ligada: a mesma regra para a lista, a tela do bloqueio e o servidor da NF. */
export function temPermissaoDeNfSaida(c: { papel: string; emiteNfSaida: boolean }): boolean {
  return podeReceberPermissaoNfSaida(c.papel) && c.emiteNfSaida
}

/** Só o vendedor recebe a permissão. O papel vem do banco, nunca do pedido. */
export function recusaDoAlvoNfSaida(papel: string): string | null {
  return podeReceberPermissaoNfSaida(papel) ? null : MENSAGEM_SO_VENDEDOR
}

/** Troca de loja ou de papel do cadastro: nesse caso a permissão de NF de saída cai (#534). */
export function trocouLojaOuPapel(
  antes: { papel: string; lojaId: string | null },
  depois: { papel: string; lojaId: string | null },
): boolean {
  return antes.papel !== depois.papel || antes.lojaId !== depois.lojaId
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
  if (!temPermissaoDeNfSaida(c)) return 'sem_permissao'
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

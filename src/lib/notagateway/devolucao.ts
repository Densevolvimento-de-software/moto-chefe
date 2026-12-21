/**
 * NF de devolução de venda: regras puras e payload. Sem I/O.
 *
 * O payload sai da inversão do payload gravado da NF de venda: chaves, valores e cliente vêm só dele.
 * Os campos fiscais ficam abertos para o admin (decisão de produto): aqui só se confere que estão
 * preenchidos de forma válida (CFOP de entrada com 4 números, números legíveis). Nenhum imposto é inventado.
 */

import { enviarPorEmailAoCliente, montarNfeVendaMoto, num, porAliquota, type ImpostosItem, type TributoPorAliquota } from './payload'
import { PARTILHA_DESTINO_DIFAL } from './difal'
import { classificacaoIbsCbsValida, FRASE_CLASSIFICACAO_IBSCBS_FORMATO, NOME_CLASSIFICACAO_IBSCBS } from './ibscbs'
import { parseNumeroBR } from '@/lib/numero-br'
import { ehObjeto } from '@/lib/objeto'
import { situacaoCancelamento, STATUS_MORTOS } from './status'
import { diaBrt } from '@/lib/data-venda'

export type CamposDifal = 'baseCalculoUFDestinoDifal' | 'aliquotaUFDestinoDifal' | 'valorUFDestinoDifal' | 'valorUFOrigemDifal'
  | 'aliquotaInterestadualDifal' | 'baseCalculoFundoCombatePobrezaDifal' | 'percentualFCPDifal' | 'valorFCPDifal'
/** Tudo texto, como nos inputs. Vazio = o campo não vai na nota. */
export type CamposFiscaisTela = {
  natureza: string; cfop: string
  cstIcms: string; aliquotaIcms: string; baseIcms: string
  cstPis: string; aliquotaPis: string; cstCofins: string; aliquotaCofins: string
  cstIpi: string; aliquotaIpi: string
  cstIbsCbs: string; classTribIbsCbs: string
  difal: Partial<Record<CamposDifal, string>>
  levarVeiculo: boolean
}
export type NfeVendaPayload = ReturnType<typeof montarNfeVendaMoto>
export type NotaOriginal = { numero: string; chave: string; dataAutorizacao: string; payload: NfeVendaPayload }

const NATUREZA_PADRAO = 'Devolução de venda'
export const LIMITE_MOTIVO = 500

export const CAMPOS_DIFAL: Record<CamposDifal, string> = {
  baseCalculoUFDestinoDifal: 'Base de cálculo do DIFAL (UF de destino)',
  aliquotaUFDestinoDifal: 'Alíquota do DIFAL (UF de destino)',
  valorUFDestinoDifal: 'Valor do DIFAL (UF de destino)',
  valorUFOrigemDifal: 'Valor do DIFAL (UF de origem)',
  aliquotaInterestadualDifal: 'Alíquota interestadual do DIFAL',
  baseCalculoFundoCombatePobrezaDifal: 'Base de cálculo do FCP',
  percentualFCPDifal: 'Percentual do FCP',
  valorFCPDifal: 'Valor do FCP',
}
const CHAVES_DIFAL = Object.keys(CAMPOS_DIFAL) as CamposDifal[]

type Resultado<T> = ({ ok: true } & T) | { ok: false; erro: string }

/** A NF já tem devolução viva: o servidor recusa a segunda e a tela reconhece a frase para soltar o bloqueio quando ela deixa de valer. */
export const JA_EXISTE_DEVOLUCAO = 'Já existe uma devolução desta nota'

/** A NF de venda saiu sem a classificação do IBS/CBS: a devolução parte dela e a tela não tem o campo para completar. */
export const VENDA_SEM_CLASSIFICACAO_IBSCBS = 'A NF de venda saiu sem a classificação tributária do IBS/CBS: a devolução pelo MOVA não sai. Fale com o suporte.'

/** Sem o payload da venda a devolução não se monta: a tela e o servidor mostram esta frase. */
export const SEM_DADOS_DA_VENDA = 'Esta NF não tem os dados da venda guardados (nota antiga ou importada): não dá para montar a devolução'

export function podeDevolver(
  nota: { status: string; ambiente: string; dataAutorizacao: string | null; chave: string | null; numero: string | null; temDadosDaVenda: boolean },
  agora: Date,
): { ok: true } | { ok: false; erro: string } {
  if (STATUS_MORTOS.includes(nota.status)) return { ok: false, erro: 'Esta NF foi cancelada ou recusada: não há o que devolver' }
  if (!nota.numero || !nota.chave) return { ok: false, erro: 'A NF ainda não tem número e chave de acesso: não dá para devolver' }
  if (!nota.dataAutorizacao || Number.isNaN(Date.parse(nota.dataAutorizacao))) {
    return { ok: false, erro: 'A NF não tem a data de autorização: não dá para devolver' }
  }
  const situacao = situacaoCancelamento(nota, agora)
  if (situacao === 'em_andamento') return { ok: false, erro: 'Esta NF está com cancelamento em andamento: aguarde o resultado' }
  if (situacao === 'indisponivel' || situacao === 'sem_data') return { ok: false, erro: 'Só se devolve NF autorizada' }
  // Dentro das 24h o caminho é cancelar; em homologação a nota nunca valeu na SEFAZ e a devolução serve de teste.
  if (situacao === 'disponivel' && nota.ambiente === 'Producao') {
    return { ok: false, erro: 'Dentro das 24h, cancele a NF em vez de devolver' }
  }
  if (!nota.temDadosDaVenda) return { ok: false, erro: SEM_DADOS_DA_VENDA }
  return { ok: true }
}

// Vírgula decimal: o parseNumeroBR lê '12.345' como milhar, então o que a tela já traz preenchido
// tem de voltar igual quando o admin não mexe.
const texto = (n: number | undefined): string => (n === undefined ? '' : String(n).replace('.', ','))

/** O que a venda levou, como ponto de partida da tela. O CFOP nunca vem: o admin escolhe o de entrada. */
export function camposIniciais(payload: NfeVendaPayload): CamposFiscaisTela {
  const imp = payload.itens[0].impostos
  const difal: CamposFiscaisTela['difal'] = {}
  for (const k of CHAVES_DIFAL) {
    const v = imp.icms[k]
    if (v !== undefined) difal[k] = texto(v)
  }
  return {
    natureza: NATUREZA_PADRAO,
    cfop: '',
    cstIcms: imp.icms.situacaoTributaria ?? '',
    aliquotaIcms: texto(imp.icms.aliquota),
    baseIcms: texto(imp.icms.baseCalculo),
    cstPis: imp.pis.situacaoTributaria,
    aliquotaPis: texto(imp.pis.porAliquota?.aliquota),
    cstCofins: imp.cofins.situacaoTributaria,
    aliquotaCofins: texto(imp.cofins.porAliquota?.aliquota),
    cstIpi: imp.ipi?.situacaoTributaria ?? '',
    aliquotaIpi: texto(imp.ipi?.porAliquota?.aliquota),
    cstIbsCbs: imp.ibsCbs?.situacaoTributaria ?? '',
    classTribIbsCbs: imp.ibsCbs?.classificacaoTributaria ?? '',
    difal,
    levarVeiculo: false,
  }
}

const temPropria = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)

/**
 * O payload gravado da NF de venda, se tem o que a devolução lê (item com impostos, cliente e pedido); senão null.
 * A coluna é jsonb: nota antiga ou importada pode ter `{}` ou outra forma, e a tela não pode quebrar nela.
 */
export function payloadDaVenda(payload: unknown): NfeVendaPayload | null {
  if (!ehObjeto(payload) || !Array.isArray(payload.itens) || !ehObjeto(payload.itens[0])) return null
  const item = payload.itens[0]
  const imp = item.impostos
  if (!ehObjeto(imp) || !ehObjeto(imp.icms) || !ehObjeto(imp.pis) || !ehObjeto(imp.cofins)) return null
  if (typeof imp.pis.situacaoTributaria !== 'string' || typeof imp.cofins.situacaoTributaria !== 'string') return null
  if (!ehObjeto(payload.cliente) || typeof payload.cliente.nome !== 'string' || !ehObjeto(payload.pedido)) return null
  if (typeof item.valorUnitario !== 'number' || typeof item.quantidade !== 'number') return null
  if (typeof item.descricao !== 'string' || typeof item.ncm !== 'string') return null
  if (payload.informacoesAdicionais != null && typeof payload.informacoesAdicionais !== 'string') return null
  return payload as unknown as NfeVendaPayload
}

/** Lê um campo de texto: ausente vale vazio; o que não é texto é erro (o tipo da Server Action não vale em runtime). */
function lerTexto(o: Record<string, unknown>, chave: string, rotulo: string): Resultado<{ valor: string }> {
  if (!temPropria(o, chave) || o[chave] === undefined) return { ok: true, valor: '' }
  const v = o[chave]
  if (typeof v !== 'string') return { ok: false, erro: `${rotulo}: valor inválido, preencha com texto` }
  return { ok: true, valor: v.trim() }
}

/** Número no padrão brasileiro ('12,5', '1.234,56') → texto com ponto ('12.5', '1234.56'). Vazio passa; negativo não. */
function normalizarNumero(v: string, rotulo: string): Resultado<{ valor: string }> {
  if (!v) return { ok: true, valor: '' }
  const n = parseNumeroBR(v)
  if (n === null || n < 0) return { ok: false, erro: `${rotulo}: use só números, como 12,5` }
  return { ok: true, valor: String(n) }
}

const CST = /^\d{2,3}$/

/** `campo` diz a qual campo da tela a frase se refere; só os erros que a tela mostra junto do campo trazem. */
export function validarCampos(entrada: unknown): { ok: true; campos: CamposFiscaisTela } | { ok: false; erro: string; campo?: 'cfop' } {
  if (!ehObjeto(entrada)) return { ok: false, erro: 'Dados fiscais inválidos' }

  const lido = (chave: string, rotulo: string, modo: 'texto' | 'numero' | 'cst' = 'texto'): Resultado<{ valor: string }> => {
    const t = lerTexto(entrada, chave, rotulo)
    if (!t.ok) return t
    if (modo === 'numero') return normalizarNumero(t.valor, rotulo)
    if (modo === 'cst' && t.valor && !CST.test(t.valor)) return { ok: false, erro: `${rotulo}: use 2 ou 3 números` }
    return t
  }

  const natureza = lido('natureza', 'Natureza da operação')
  if (!natureza.ok) return natureza

  const cfopBruto = lerTexto(entrada, 'cfop', 'CFOP da devolução')
  if (!cfopBruto.ok) return cfopBruto
  const cfop = cfopBruto.valor.replace(/[.\s]/g, '')
  if (!/^\d{4}$/.test(cfop)) return { ok: false, erro: 'Informe o CFOP da devolução, com 4 números', campo: 'cfop' }
  if (!'123'.includes(cfop[0])) return { ok: false, erro: 'O CFOP da devolução é de entrada: começa com 1, 2 ou 3', campo: 'cfop' }

  const cstIcms = lido('cstIcms', 'CST do ICMS', 'cst')
  const aliquotaIcms = lido('aliquotaIcms', 'Alíquota do ICMS', 'numero')
  const baseIcms = lido('baseIcms', 'Base de cálculo do ICMS', 'numero')
  const cstPis = lido('cstPis', 'CST do PIS', 'cst')
  const aliquotaPis = lido('aliquotaPis', 'Alíquota do PIS', 'numero')
  const cstCofins = lido('cstCofins', 'CST do COFINS', 'cst')
  const aliquotaCofins = lido('aliquotaCofins', 'Alíquota do COFINS', 'numero')
  const cstIpi = lido('cstIpi', 'CST do IPI', 'cst')
  const aliquotaIpi = lido('aliquotaIpi', 'Alíquota do IPI', 'numero')
  const cstIbsCbs = lido('cstIbsCbs', 'CST do IBS/CBS', 'cst')
  const classTribIbsCbs = lido('classTribIbsCbs', NOME_CLASSIFICACAO_IBSCBS)
  if (classTribIbsCbs.ok && !classificacaoIbsCbsValida(classTribIbsCbs.valor)) {
    return { ok: false, erro: classTribIbsCbs.valor ? FRASE_CLASSIFICACAO_IBSCBS_FORMATO : VENDA_SEM_CLASSIFICACAO_IBSCBS }
  }
  for (const r of [cstIcms, aliquotaIcms, baseIcms, cstPis, aliquotaPis, cstCofins, aliquotaCofins, cstIpi, aliquotaIpi, cstIbsCbs, classTribIbsCbs]) {
    if (!r.ok) return r
  }

  const difal: CamposFiscaisTela['difal'] = {}
  const difalBruto = temPropria(entrada, 'difal') ? entrada.difal : undefined
  if (difalBruto !== undefined) {
    if (!ehObjeto(difalBruto)) return { ok: false, erro: 'Dados do DIFAL inválidos' }
    for (const k of CHAVES_DIFAL) {
      const r = lerTexto(difalBruto, k, CAMPOS_DIFAL[k])
      if (!r.ok) return r
      const n = normalizarNumero(r.valor, CAMPOS_DIFAL[k])
      if (!n.ok) return n
      if (n.valor) difal[k] = n.valor
    }
  }

  let levarVeiculo = false
  if (temPropria(entrada, 'levarVeiculo') && entrada.levarVeiculo !== undefined) {
    if (typeof entrada.levarVeiculo !== 'boolean') return { ok: false, erro: 'Levar os dados do veículo: marque ou desmarque a opção' }
    levarVeiculo = entrada.levarVeiculo
  }

  // Cada campo é lido por nome: nada do objeto do navegador é espalhado no resultado.
  const v = (r: Resultado<{ valor: string }>) => (r.ok ? r.valor : '')
  return {
    ok: true,
    campos: {
      natureza: v(natureza), cfop,
      cstIcms: v(cstIcms), aliquotaIcms: v(aliquotaIcms), baseIcms: v(baseIcms),
      cstPis: v(cstPis), aliquotaPis: v(aliquotaPis), cstCofins: v(cstCofins), aliquotaCofins: v(aliquotaCofins),
      cstIpi: v(cstIpi), aliquotaIpi: v(aliquotaIpi),
      cstIbsCbs: v(cstIbsCbs), classTribIbsCbs: v(classTribIbsCbs),
      difal, levarVeiculo,
    },
  }
}

export function validarMotivo(entrada: unknown): { ok: true; motivo: string } | { ok: false; erro: string; campo: 'motivo' } {
  const motivo = typeof entrada === 'string' ? entrada.trim() : ''
  if (!motivo) return { ok: false, erro: 'Informe o motivo da devolução', campo: 'motivo' }
  if (motivo.length > LIMITE_MOTIVO) return { ok: false, erro: `O motivo da devolução aceita no máximo ${LIMITE_MOTIVO} caracteres`, campo: 'motivo' }
  return { ok: true, motivo }
}

export function idExternoDevolucao(vendaNumero: number, tentativa: number, ambiente: 'Homologacao' | 'Producao'): string {
  return `${ambiente === 'Homologacao' ? 'mova-homolog-dev' : 'mova-dev'}-${vendaNumero}-${tentativa}`
}

function tributo(cst: string, aliquota: string): TributoPorAliquota | undefined {
  if (!cst) return undefined
  return porAliquota(cst, aliquota)
}

/** Da primeira linha "Marca:" em diante: a ficha da moto, sem o termo de garantia que vem antes. */
function fichaDaMoto(observacao: string | null): string | null {
  if (!observacao) return null
  const linhas = observacao.split('\n')
  const i = linhas.findIndex(l => l.startsWith('Marca:'))
  return i < 0 ? null : linhas.slice(i).join('\n')
}

export function montarNfeDevolucao(d: {
  idExterno: string; ambiente: 'Homologacao' | 'Producao'; original: NotaOriginal; campos: CamposFiscaisTela; motivo: string
}): Record<string, unknown> {
  const { original, campos } = d
  const venda = structuredClone(original.payload)
  const itemVenda = venda.itens[0]

  const icms: ImpostosItem['icms'] = { origem: itemVenda.impostos.icms.origem } as ImpostosItem['icms']
  if (campos.cstIcms) icms.situacaoTributaria = campos.cstIcms
  const aliquotaIcms = num(campos.aliquotaIcms)
  if (aliquotaIcms !== undefined) icms.aliquota = aliquotaIcms
  const baseIcms = num(campos.baseIcms)
  if (baseIcms !== undefined) icms.baseCalculo = baseIcms
  for (const k of CHAVES_DIFAL) {
    const n = num(campos.difal[k] ?? '')
    if (n !== undefined) icms[k] = n
  }
  // Partilha fixa, não digitada: a NG pede com DIFAL, e a venda leva 100 (#706).
  if (CHAVES_DIFAL.some(k => icms[k] !== undefined)) icms.percentualPartilhaInterestadualDifal = PARTILHA_DESTINO_DIFAL

  const impostos: Partial<ImpostosItem> = { icms }
  const pis = tributo(campos.cstPis, campos.aliquotaPis)
  if (pis) impostos.pis = pis
  const cofins = tributo(campos.cstCofins, campos.aliquotaCofins)
  if (cofins) impostos.cofins = cofins
  const ipi = tributo(campos.cstIpi, campos.aliquotaIpi)
  if (ipi) impostos.ipi = ipi
  if (campos.classTribIbsCbs) {
    impostos.ibsCbs = {
      ...(campos.cstIbsCbs ? { situacaoTributaria: campos.cstIbsCbs } : {}),
      classificacaoTributaria: campos.classTribIbsCbs,
    }
  }

  const item: Record<string, unknown> = {
    cfop: campos.cfop,
    codigo: itemVenda.codigo,
    descricao: itemVenda.descricao,
    ncm: itemVenda.ncm,
    ...(itemVenda.cest ? { cest: itemVenda.cest } : {}),
    quantidade: itemVenda.quantidade,
    unidadeMedida: itemVenda.unidadeMedida,
    valorUnitario: itemVenda.valorUnitario,
    impostos,
  }
  if (campos.levarVeiculo && itemVenda.veiculoNovo) item.veiculoNovo = itemVenda.veiculoNovo

  const cabecalho = `DEVOLUÇÃO REFERENTE À NOTA FISCAL ${original.numero} DATADA DE ${diaBrt(original.dataAutorizacao)}\nMotivo: ${d.motivo}`
  const ficha = fichaDaMoto(venda.informacoesAdicionais)

  return {
    id: d.idExterno,
    ambienteEmissao: d.ambiente,
    naturezaOperacao: campos.natureza || NATUREZA_PADRAO,
    tipoOperacao: 'Entrada',
    finalidade: 'DevolucaoMercadoria',
    consumidorFinal: venda.consumidorFinal,
    enviarPorEmail: enviarPorEmailAoCliente(d.ambiente, venda.cliente.email),
    // "SemPagamento" e nfeReferenciada em lista vêm da base de conhecimento da NG, não da referência da API: ver docs/fiscal/ng-nf-devolucao.md.
    nfeReferenciada: [{ chaveAcesso: original.chave }],
    pedido: {
      presencaConsumidor: venda.pedido.presencaConsumidor,
      pagamento: { formas: [{ tipo: 'SemPagamento', valor: 0 }] },
    },
    cliente: venda.cliente,
    itens: [item],
    informacoesAdicionais: ficha ? `${cabecalho}\n\n${ficha}` : cabecalho,
  }
}

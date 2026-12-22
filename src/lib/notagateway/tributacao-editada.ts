import { normalizarCest, normalizarNcm } from '@/lib/nfe-fiscal'
import { parseNumeroBR } from '@/lib/numero-br'
import { ehObjeto } from '@/lib/objeto'
import { regimeDoCodigo, type RegimeDoIcms } from './avisos-cadastro'
import { percentual } from './difal'
import { classificacaoIbsCbsValida, FRASE_CLASSIFICACAO_IBSCBS_FORMATO, NOME_CLASSIFICACAO_IBSCBS } from './ibscbs'
import type { TributacaoNota } from './tributacao'

/**
 * Os campos da tributação que quem emite pode mudar só naquela nota (#842, #843, #844, #851, ADR-0031), em grupos: a tela mostra um grupo por aba.
 * Do IBS/CBS só o CST e a classificação: a alíquota não existe no MOVA, a Nota Gateway a calcula (D2 da #851). Puro: a tela confere com a mesma
 * função que o servidor, antes de enviar.
 */
export const CAMPOS_DO_PRODUTO = ['naturezaOperacao', 'cfop', 'ncm', 'cest', 'origem'] as const satisfies readonly (keyof TributacaoNota)[]
export const CAMPOS_DO_ICMS = ['cstIcms', 'aliquotaIcms'] as const satisfies readonly (keyof TributacaoNota)[]
export const CAMPOS_DO_PIS_COFINS = ['cstPis', 'aliquotaPis', 'cstCofins', 'aliquotaCofins'] as const satisfies readonly (keyof TributacaoNota)[]
export const CAMPOS_DO_IPI_IBPT = ['cstIpi', 'aliquotaIpi', 'ibptFederal', 'ibptEstadual'] as const satisfies readonly (keyof TributacaoNota)[]
export const CAMPOS_DO_IBS_CBS = ['cstIbsCbs', 'classTribIbsCbs'] as const satisfies readonly (keyof TributacaoNota)[]
export const CAMPOS_EDITAVEIS = [...CAMPOS_DO_PRODUTO, ...CAMPOS_DO_ICMS, ...CAMPOS_DO_PIS_COFINS, ...CAMPOS_DO_IPI_IBPT, ...CAMPOS_DO_IBS_CBS] as const
export type CampoEditavel = (typeof CAMPOS_EDITAVEIS)[number]
/**
 * Só o que mudou. Campo ausente = a nota leva o padrão; `cest: ''` = a nota sai sem CEST; `aliquotaIcms: ''` (e o mesmo nas outras alíquotas
 * e no IBPT) = sem alíquota; `cstIpi: ''` = "Sem IPI", a nota sai sem o bloco do IPI; `cstIbsCbs: ''` = a nota vai sem o CST do IBS/CBS.
 */
export type EdicaoTributacao = Partial<Record<CampoEditavel, string>>

/** O padrão da nota nos campos editáveis, em texto: o que a regra e a ficha dão, sem campo nulo. A tela compara o rascunho com ele. */
export type PadraoEditavel = Record<CampoEditavel, string>

export const ROTULO_DO_CAMPO: Record<CampoEditavel, string> = {
  naturezaOperacao: 'Natureza da operação', cfop: 'CFOP', ncm: 'NCM', cest: 'CEST', origem: 'Origem fiscal',
  cstIcms: 'Código do ICMS', aliquotaIcms: 'Alíquota do ICMS',
  cstPis: 'CST do PIS', aliquotaPis: 'Alíquota do PIS', cstCofins: 'CST da COFINS', aliquotaCofins: 'Alíquota da COFINS',
  cstIpi: 'CST do IPI', aliquotaIpi: 'Alíquota do IPI', ibptFederal: 'IBPT federal', ibptEstadual: 'IBPT estadual',
  cstIbsCbs: 'CST do IBS/CBS', classTribIbsCbs: NOME_CLASSIFICACAO_IBSCBS,
}

export type CodigoIcms = { codigo: string; nome: string; pedeAliquota: boolean }

/**
 * Os códigos de ICMS que a nota aceita (Q5 do grilling da #840): os 4 CST e os 5 CSOSN da venda de moto, com o significado da doc da NG
 * (https://docs.notagateway.com.br/v2/docs/cst-icms-e-csosn). Só o CST 00 pede alíquota; os outros não a usam, e a venda com DIFAL leva
 * alíquota em qualquer um (a interestadual é a do ICMS da nota). O regime do código sai do formato dele (`regimeDoCodigo`).
 */
export const CODIGOS_ICMS: readonly CodigoIcms[] = [
  { codigo: '00', nome: 'Tributada integralmente', pedeAliquota: true },
  { codigo: '40', nome: 'Isenta', pedeAliquota: false },
  { codigo: '41', nome: 'Não tributada', pedeAliquota: false },
  { codigo: '60', nome: 'ICMS cobrado anteriormente por substituição tributária', pedeAliquota: false },
  { codigo: '102', nome: 'Tributada pelo Simples Nacional sem permissão de crédito', pedeAliquota: false },
  { codigo: '103', nome: 'Isenção do ICMS no Simples Nacional para faixa de receita bruta', pedeAliquota: false },
  { codigo: '300', nome: 'Imune', pedeAliquota: false },
  { codigo: '400', nome: 'Não tributada pelo Simples Nacional', pedeAliquota: false },
  { codigo: '500', nome: 'ICMS cobrado anteriormente por substituição tributária (substituído) ou por antecipação', pedeAliquota: false },
]

/** O código está na lista da nota: a leitura do pedido e a conferência do ICMS perguntam a mesma coisa. */
export const ehCodigoIcms = (codigo: unknown): boolean => CODIGOS_ICMS.some(c => c.codigo === codigo)

/** Código da lista que pede alíquota. Código fora da lista (o da regra, quando não é um destes) não pede. */
export const codigoIcmsPedeAliquota = (codigo: string): boolean => CODIGOS_ICMS.find(c => c.codigo === codigo)?.pedeAliquota ?? false

/**
 * A nota usa alíquota do ICMS: o código pede (só o CST 00) ou a venda leva DIFAL (a interestadual é a do ICMS da nota). Quando não usa,
 * a tela esconde o campo e o servidor tira a alíquota da edição (`conferirIcms`).
 */
export const icmsUsaAliquota = (cst: string, exigeDifal: boolean): boolean => codigoIcmsPedeAliquota(cst) || exigeDifal

/** A lista para a tela: os códigos do regime da empresa na NG primeiro; sem regime conhecido, a ordem da lista. */
export function ordenarCodigosIcms(regime: RegimeDoIcms | null): readonly CodigoIcms[] {
  if (!regime) return CODIGOS_ICMS
  const doRegime = (c: CodigoIcms) => regimeDoCodigo(c.codigo) === regime
  return [...CODIGOS_ICMS.filter(doRegime), ...CODIGOS_ICMS.filter(c => !doRegime(c))]
}

/** O que o código diz da alíquota: `pede` (a tela avisa se faltar; o servidor recusa o código trocado sem ela), `nao` (a nota não leva) ou `opcional`. */
export type UsoDaAliquota = 'pede' | 'nao' | 'opcional'
export type CodigoDoTributo = { codigo: string; nome: string; aliquota: UsoDaAliquota }

/**
 * Os códigos de PIS e de COFINS que a nota de saída aceita (Q10 do grilling da #840), com o nome da doc da NG
 * (https://docs.notagateway.com.br/v2/docs/cst-pis-e-cofins). Entrada (50 a 75, 98) e o 03 (por unidade de medida, Q4) ficam fora.
 * A mesma lista vale para os dois tributos.
 */
export const CODIGOS_PIS_COFINS: readonly CodigoDoTributo[] = [
  { codigo: '01', nome: 'Operação tributável com alíquota básica', aliquota: 'pede' },
  { codigo: '02', nome: 'Operação tributável com alíquota diferenciada', aliquota: 'pede' },
  { codigo: '04', nome: 'Operação tributável monofásica, revenda a alíquota zero', aliquota: 'nao' },
  { codigo: '05', nome: 'Operação tributável por substituição tributária', aliquota: 'nao' },
  { codigo: '06', nome: 'Operação tributável a alíquota zero', aliquota: 'nao' },
  { codigo: '07', nome: 'Operação isenta da contribuição', aliquota: 'nao' },
  { codigo: '08', nome: 'Operação sem incidência da contribuição', aliquota: 'nao' },
  { codigo: '09', nome: 'Operação com suspensão da contribuição', aliquota: 'nao' },
  { codigo: '49', nome: 'Outras operações de saída', aliquota: 'opcional' },
  { codigo: '99', nome: 'Outras operações', aliquota: 'opcional' },
]

/**
 * Os códigos de IPI de saída que a nota aceita (Q10), com o nome da doc da NG (https://docs.notagateway.com.br/v2/docs/cst-ipi). O 52, o 54 e
 * o 55 ficam fora (pedem enquadramento próprio, rejeição 388). O vazio é "Sem IPI": a nota sai sem o bloco, como a doc diz do Simples Nacional.
 */
export const CODIGOS_IPI: readonly CodigoDoTributo[] = [
  { codigo: '', nome: 'Sem IPI', aliquota: 'nao' },
  { codigo: '50', nome: 'Saída tributada', aliquota: 'pede' },
  { codigo: '51', nome: 'Saída tributável com alíquota zero', aliquota: 'nao' },
  { codigo: '53', nome: 'Saída não tributada', aliquota: 'nao' },
  { codigo: '99', nome: 'Outras saídas', aliquota: 'opcional' },
]

/** Um mapa só de tributo para o campo do código, o da alíquota e a lista: a leitura, o alinhamento e o aviso leem daqui. */
export const TRIBUTOS_COM_CODIGO = {
  pis: { cst: 'cstPis', aliquota: 'aliquotaPis', codigos: CODIGOS_PIS_COFINS },
  cofins: { cst: 'cstCofins', aliquota: 'aliquotaCofins', codigos: CODIGOS_PIS_COFINS },
  ipi: { cst: 'cstIpi', aliquota: 'aliquotaIpi', codigos: CODIGOS_IPI },
} as const satisfies Record<string, { cst: CampoEditavel; aliquota: CampoEditavel; codigos: readonly CodigoDoTributo[] }>
export type TributoComCodigo = keyof typeof TRIBUTOS_COM_CODIGO
type CampoDoTributoComCodigo = (typeof TRIBUTOS_COM_CODIGO)[TributoComCodigo]['cst' | 'aliquota']
const TRIBUTOS = Object.keys(TRIBUTOS_COM_CODIGO) as TributoComCodigo[]
const tributoDoCst = (campo: string) => TRIBUTOS.find(t => TRIBUTOS_COM_CODIGO[t].cst === campo)

/** O que o código do tributo diz da alíquota. Código fora da lista (o da regra do CNPJ, quando não é um destes) a deixa livre. */
export const usoDaAliquota = (tributo: TributoComCodigo, cst: string): UsoDaAliquota =>
  TRIBUTOS_COM_CODIGO[tributo].codigos.find(c => c.codigo === cst)?.aliquota ?? 'opcional'

type ParDeCodigo = {
  cst: CampoEditavel
  aliquota: CampoEditavel
  /** Os códigos da lista, na ordem da tela (o regime da empresa na NG pode reordenar). */
  codigos: (regime: RegimeDoIcms | null) => readonly { codigo: string }[]
  /** A nota leva a alíquota com este código? Se não, a tela esconde o campo e o que sobrou digitado nele não vale. */
  usa: (codigo: string, ctx: { exigeDifal: boolean }) => boolean
}

/**
 * Os pares código e alíquota, uma entrada por campo de código: ICMS, PIS, COFINS e IPI. Quando o código muda, a alíquota do par vai no pedido
 * junto, mesmo igual ao padrão: a do padrão era do código antigo, e o servidor não pode confundi-la com uma escolha (`conferirTributosComCodigo`
 * recusa o código que pede alíquota trocado sem ela). A tela lê daqui a lista do código e quando esconder a alíquota, e o rascunho e a coluna
 * da NF montam a edição pela mesma regra (`edicaoParaGuardar`). Campo de código novo entra como uma entrada nova.
 */
export const PARES_DE_CODIGO: readonly ParDeCodigo[] = [
  { cst: 'cstIcms', aliquota: 'aliquotaIcms', codigos: ordenarCodigosIcms, usa: (cst, { exigeDifal }) => icmsUsaAliquota(cst, exigeDifal) },
  ...TRIBUTOS.map((tributo): ParDeCodigo => {
    const { cst, aliquota, codigos } = TRIBUTOS_COM_CODIGO[tributo]
    return { cst, aliquota, codigos: () => codigos, usa: codigo => usoDaAliquota(tributo, codigo) !== 'nao' }
  }),
]

/**
 * A alíquota que a tela põe ao trocar o código de PIS, COFINS ou IPI (`atual` é a que o campo mostra); `undefined` = deixa como está. O código
 * que cobra (PIS e COFINS 01 e 02, IPI 50) não herda o 0 de um que não cobrava, como o '0' fixo do IPI da regra (`tributacao.ts`): com ele a
 * nota sairia com alíquota zero e sem o aviso de alíquota vazia. O ICMS decide pela venda (DIFAL) e não passa por aqui.
 */
export function aliquotaAoTrocarCodigo(cst: CampoEditavel, codigo: string, atual: string): string | undefined {
  const tributo = tributoDoCst(cst)
  return tributo && usoDaAliquota(tributo, codigo) === 'pede' && atual !== '' && Number(atual) === 0 ? '' : undefined
}

/** Origem da mercadoria (tabela da NF-e): a ficha da moto e a edição da nota usam esta lista. */
export const ORIGENS: readonly (readonly [string, string])[] = [
  ['0', '0 — Nacional'],
  ['1', '1 — Estrangeira, importação direta'],
  ['2', '2 — Estrangeira, adquirida no mercado interno'],
  ['3', '3 — Nacional, conteúdo importado 40–70%'],
  ['4', '4 — Nacional, processo produtivo básico'],
  ['5', '5 — Nacional, conteúdo importado até 40%'],
  ['6', '6 — Estrangeira direta, sem similar'],
  ['7', '7 — Estrangeira interna, sem similar'],
  ['8', '8 — Nacional, conteúdo importado acima de 70%'],
]

export const ehOrigem = (v: unknown): boolean => ORIGENS.some(([valor]) => valor === v)

/** O percentual no formato de digitar, como `lerPercentual` o normaliza, com vírgula: o banco guarda "0.6500" e "4.00", e a tela diz "0,65" e "4". Vazio segue vazio. */
export function percentualParaDigitar(valor: string): string {
  if (!valor.trim()) return ''
  const n = Number(valor)
  return (Number.isFinite(n) ? String(n) : valor).replace('.', ',')
}

/**
 * O valor como a tela o mostra: a origem e os códigos com o nome ("Sem IPI" para o IPI vazio), o percentual normalizado com o % e o campo
 * vazio dito por extenso (`null` também é vazio). O cartão, a recusa e o log da NF usam esta; o log chama com o nome gravado, por isso
 * `campo` é texto.
 */
export function valorParaTela(campo: string, valor: string | null): string {
  if (campo === 'origem') return ORIGENS.find(([v]) => v === valor)?.[1] ?? valor ?? 'vazio'
  if (campo === 'cstIcms') {
    const codigo = CODIGOS_ICMS.find(c => c.codigo === valor)
    return codigo ? `${codigo.codigo} · ${codigo.nome}` : (valor || 'vazio')
  }
  const tributo = tributoDoCst(campo)
  if (tributo) {
    const codigo = TRIBUTOS_COM_CODIGO[tributo].codigos.find(c => c.codigo === (valor ?? ''))
    return codigo ? (codigo.codigo ? `${codigo.codigo} · ${codigo.nome}` : codigo.nome) : (valor || 'vazio')
  }
  if (ehPercentual(campo as CampoEditavel)) {
    if (!valor) return campo.startsWith('ibpt') ? 'sem percentual' : 'sem alíquota'
    return `${percentualParaDigitar(valor)}%`
  }
  return valor || 'vazio'
}

/** Uma linha do registro do envio: o nome do campo (a tela do log o traduz), o padrão da regra ou da ficha e o valor que a nota levou. */
export type AlteracaoDaNota = { campo: string; de: string | null; para: string }

type Leitura = { ok: true; edicao: EdicaoTributacao } | { ok: false; erro: string; campo?: CampoEditavel }
type Campo = { ok: true; valor: string } | { ok: false; erro: string }

// Decimal com ponto, sem milhar nem expoente: a forma em que `lerPercentual` devolve o valor e em que a tela o envia ao servidor.
const DECIMAL_COM_PONTO = /^\d+(\.\d+)?$/

/**
 * Lê um percentual digitado, com vírgula ou ponto: vazio passa como vazio (sem percentual), de 0 a 100 volta em texto com ponto
 * ("12,5" vira "12.5"), o resto recusa. `nome` abre a frase de recusa. A tela e o servidor leem pela mesma função.
 * O servidor lê de novo o que a tela devolveu daqui, então o texto devolvido tem que dar o mesmo valor ao ser relido. O
 * `parseNumeroBR` leria "1.234" como milhar (1234) e recusaria; num percentual de 0 a 100 não cabe milhar, então o ponto sozinho é
 * decimal e este texto não passa por ele. Valor que só se escreve com expoente ("1e-7") também ficaria sem releitura: recusa.
 */
export function lerPercentual(texto: string, nome = 'O percentual'): Campo {
  const t = texto.trim()
  if (!t) return { ok: true, valor: '' }
  const n = DECIMAL_COM_PONTO.test(t) ? Number(t) : parseNumeroBR(t)
  const valor = percentual(n) ? String(n) : null
  return valor !== null && DECIMAL_COM_PONTO.test(valor) ? { ok: true, valor } : { ok: false, erro: `${nome} precisa ser um número de 0 a 100` }
}

/** CST de PIS, COFINS ou IPI: só um código da lista do tributo. O vazio é "Sem IPI" no IPI; no PIS e na COFINS a nota exige o CST. */
const lerCodigo = (tributo: TributoComCodigo) => (texto: string): Campo => {
  const { cst, codigos } = TRIBUTOS_COM_CODIGO[tributo]
  if (codigos.some(c => c.codigo === texto)) return { ok: true, valor: texto }
  return { ok: false, erro: texto ? `${ROTULO_DO_CAMPO[cst]} fora da lista` : `Informe o ${ROTULO_DO_CAMPO[cst]}` }
}

/** Tamanho máximo do `natOp` (B04) no XML da NF-e: 1 a 60 caracteres (MOC 7.0). */
const LIMITE_NATUREZA_OPERACAO = 60

// 3 números, como no único exemplo da doc da NG com CST ("011"); a doc não enuncia o formato. Vazio passa: a nota vai sem CST, que a NG não exige (docs/fiscal/ng-ibscbs.md).
const CST_IBS_CBS = /^\d{3}$/
const FRASE_CST_IBS_CBS = `${ROTULO_DO_CAMPO.cstIbsCbs}: use 3 números ou deixe em branco`
const FRASE_CLASSIFICACAO_IBS_CBS_VAZIA = 'Informe a classificação tributária do IBS/CBS'

const CONFERIR: Record<CampoEditavel, (texto: string) => Campo> = {
  naturezaOperacao: t => {
    if (!t) return { ok: false, erro: 'Informe a natureza da operação' }
    // O texto vai cru para a nota e para o registro do envio: sem o limite, aceitaria qualquer tamanho.
    if (t.length > LIMITE_NATUREZA_OPERACAO) return { ok: false, erro: `A natureza da operação aceita no máximo ${LIMITE_NATUREZA_OPERACAO} caracteres.` }
    return { ok: true, valor: t }
  },
  cfop: t => {
    const cfop = t.replace(/\D/g, '')
    if (cfop.length !== 4) return { ok: false, erro: 'CFOP precisa ter 4 números' }
    // Natureza de saída: 5 dentro do estado, 6 para outro. Nota de entrada (1 a 3) e exterior (7) não saem daqui.
    if (cfop[0] !== '5' && cfop[0] !== '6') return { ok: false, erro: 'O CFOP de venda começa com 5 ou 6' }
    return { ok: true, valor: cfop }
  },
  ncm: t => { const n = normalizarNcm(t); return n.ok ? { ok: true, valor: n.ncm } : { ok: false, erro: n.error } },
  cest: t => { const c = normalizarCest(t); return c.ok ? { ok: true, valor: c.cest ?? '' } : { ok: false, erro: c.error } },
  origem: t => (ehOrigem(t) ? { ok: true, valor: t } : { ok: false, erro: 'Origem fiscal inválida' }),
  cstIcms: t => (ehCodigoIcms(t) ? { ok: true, valor: t } : { ok: false, erro: 'Código do ICMS inválido: escolha um da lista' }),
  aliquotaIcms: t => lerPercentual(t, ROTULO_DO_CAMPO.aliquotaIcms),
  cstPis: lerCodigo('pis'),
  aliquotaPis: t => lerPercentual(t, ROTULO_DO_CAMPO.aliquotaPis),
  cstCofins: lerCodigo('cofins'),
  aliquotaCofins: t => lerPercentual(t, ROTULO_DO_CAMPO.aliquotaCofins),
  cstIpi: lerCodigo('ipi'),
  aliquotaIpi: t => lerPercentual(t, ROTULO_DO_CAMPO.aliquotaIpi),
  ibptFederal: t => lerPercentual(t, ROTULO_DO_CAMPO.ibptFederal),
  ibptEstadual: t => lerPercentual(t, ROTULO_DO_CAMPO.ibptEstadual),
  cstIbsCbs: t => (!t || CST_IBS_CBS.test(t) ? { ok: true, valor: t } : { ok: false, erro: FRASE_CST_IBS_CBS }),
  // Obrigatória (#907): vazia recusa. O formato é o do cadastro da regra, a mesma função.
  classTribIbsCbs: t => (classificacaoIbsCbsValida(t) ? { ok: true, valor: t } : { ok: false, erro: t ? FRASE_CLASSIFICACAO_IBSCBS_FORMATO : FRASE_CLASSIFICACAO_IBS_CBS_VAZIA }),
}

/**
 * Como `camposMudados` compara cada campo: o percentual pelo número ("4.00" e "4" são o mesmo valor, e vazio, sem percentual, não é 0),
 * o resto pelo texto. É `Record` para o TypeScript cobrar a classificação de todo campo novo: esquecer um percentual aqui faria
 * "0.6500" contra "0.65" virar mudança.
 */
const TIPO_DO_CAMPO: Record<CampoEditavel, 'texto' | 'percentual'> = {
  naturezaOperacao: 'texto', cfop: 'texto', ncm: 'texto', cest: 'texto', origem: 'texto', cstIcms: 'texto', aliquotaIcms: 'percentual',
  cstPis: 'texto', aliquotaPis: 'percentual', cstCofins: 'texto', aliquotaCofins: 'percentual',
  cstIpi: 'texto', aliquotaIpi: 'percentual', ibptFederal: 'percentual', ibptEstadual: 'percentual',
  cstIbsCbs: 'texto', classTribIbsCbs: 'texto',
}
export const ehPercentual = (campo: CampoEditavel) => TIPO_DO_CAMPO[campo] === 'percentual'

/**
 * Lê o que o navegador mandou: só os campos editáveis, por nome, e confere cada um. O resto do objeto nunca chega à nota (#891).
 * Sem edição (nulo ou ausente) devolve `{}`. Um campo inválido recusa o pedido todo.
 */
export function lerEdicao(entrada: unknown): Leitura {
  if (entrada == null) return { ok: true, edicao: {} }
  if (!ehObjeto(entrada)) return { ok: false, erro: 'Tributação da nota inválida' }
  const edicao: EdicaoTributacao = {}
  for (const campo of CAMPOS_EDITAVEIS) {
    if (!Object.hasOwn(entrada, campo) || entrada[campo] === undefined) continue
    const bruto = entrada[campo]
    if (typeof bruto !== 'string') return { ok: false, erro: `${ROTULO_DO_CAMPO[campo]}: valor inválido, preencha com texto`, campo }
    const lido = CONFERIR[campo](bruto.trim())
    if (!lido.ok) return { ok: false, erro: lido.erro, campo }
    edicao[campo] = lido.valor
  }
  return { ok: true, edicao }
}

/**
 * O que a nota de um CNPJ sem regra fiscal precisa ter preenchido para sair (#848). A regra em branco os deixa vazios, então só a edição os dá.
 * É a lista da regra fiscal (`obrigatorios`, `regra-fiscal.ts`) para um destino só, o da venda; lá ela mora no formulário, com os dois destinos.
 */
export const OBRIGATORIOS_SEM_REGRA = ['naturezaOperacao', 'cfop', 'cstIcms', 'cstPis', 'cstCofins', 'classTribIbsCbs'] as const satisfies readonly CampoEditavel[]

/**
 * Os obrigatórios que a nota ainda não tem, na ordem da lista: ausente, nulo ou só espaço. A tela passa o padrão com o rascunho por cima; o
 * servidor passa a própria edição, porque o padrão em branco é vazio nesses seis. A alíquota do ICMS no CST 00 e na venda com DIFAL é de `conferirIcms`.
 */
export const faltasDaNotaSemRegra = (nota: Partial<Record<CampoEditavel, string | null>>): CampoEditavel[] =>
  OBRIGATORIOS_SEM_REGRA.filter(campo => !nota[campo]?.trim())

/** O padrão da nota só com os campos editáveis. Montado pela lista, não campo a campo: campo novo na lista entra sem mexer na prévia. Nulo vira vazio. */
export function padraoEditavel(t: Pick<TributacaoNota, CampoEditavel>): PadraoEditavel {
  return Object.fromEntries(CAMPOS_EDITAVEIS.map(campo => [campo, t[campo] ?? ''])) as PadraoEditavel
}

/** A tributação da nota: o padrão da regra com os campos editados por cima. `edicao` vem de `lerEdicao`. */
export function aplicarEdicao(padrao: TributacaoNota, edicao: EdicaoTributacao): TributacaoNota {
  const nota = { ...padrao }
  for (const campo of CAMPOS_EDITAVEIS) {
    const valor = edicao[campo]
    if (valor !== undefined) nota[campo] = valor
  }
  return nota
}

/**
 * O que a edição muda em relação ao padrão. Campo igual ao padrão não conta (a recusa do vendedor e o cartão "de → para" leem daqui).
 * O padrão nulo vale vazio, e o percentual se compara pelo número ("4.00" é "4"), não pelo texto.
 */
export function camposMudados(
  padrao: Pick<TributacaoNota, CampoEditavel>, edicao: EdicaoTributacao,
): { campo: CampoEditavel; de: string; para: string }[] {
  return CAMPOS_EDITAVEIS.flatMap(campo => {
    const para = edicao[campo]
    const de = padrao[campo] ?? ''
    const igual = de === para || (ehPercentual(campo) && de !== '' && para !== '' && Number(de) === Number(para))
    return para !== undefined && !igual ? [{ campo, de, para }] : []
  })
}

/**
 * A edição que a NF guarda para a recusa reabrir (#846): o que mudou em relação ao padrão (`camposMudados`) mais a alíquota de cada código
 * trocado, mesmo igual ao padrão. É a regra que o rascunho da tela segue em `lerRascunho`: a alíquota do padrão era a do código antigo, e
 * sem a do par a edição guardada não se basta, porque `conferirTributosComCodigo` a recusa quando o servidor a reaplica no reenvio do vendedor.
 * `edicao` é a já conferida (`conferirEdicaoDaNota`): a alíquota do par sai só dela, um valor que já passou por `lerEdicao` e volta a passar na releitura.
 * O CST do IBS/CBS segue a classificação trocada: se ela vai guardada, o CST da edição vai junto, igual ao padrão ou não, porque sem ele
 * a releitura o esvaziaria (`conferirIbsCbs`). O CST vazio não vai: a releitura o deriva, e guardado ele reabriria na recusa como digitado,
 * com um "Voltar" que não desfaz nada. A alíquota vazia do código que não a usa também não vai, pelo mesmo motivo (`conferirIcms` e
 * `conferirTributosComCodigo` a derivam de novo); a alíquota digitada, a do par do código trocado e a vazia digitada num código que a pede vão.
 * A entrada é ESPARSA: campo presente é o que a pessoa pediu ou a conferência pôs, ausente é "não pedido". Nunca `{ ...padrao, ...lidos }`:
 * com o padrão misturado, "não digitado" e "digitado igual ao padrão" ficam indistinguíveis e o CST da regra iria sempre explícito.
 */
export function edicaoParaGuardar(
  padrao: Pick<TributacaoNota, CampoEditavel>, edicao: EdicaoTributacao, ctx: { exigeDifal: boolean },
): EdicaoTributacao {
  const guardada: EdicaoTributacao = Object.fromEntries(camposMudados(padrao, edicao).map(m => [m.campo, m.para]))
  if (guardada.classTribIbsCbs !== undefined) {
    if (edicao.cstIbsCbs) guardada.cstIbsCbs = edicao.cstIbsCbs
    else delete guardada.cstIbsCbs
  }
  for (const { cst, aliquota, usa } of PARES_DE_CODIGO) {
    if (guardada[cst] === undefined) continue
    const doPar = edicao[aliquota]
    // A alíquota vazia de um código que a nota não usa é derivada, como o CST vazio da classificação trocada: a releitura a põe de novo
    // (`conferirIcms`, `conferirTributosComCodigo`), e guardada ela reabriria na recusa como digitada. Com DIFAL o ICMS usa a alíquota em
    // qualquer código: o vazio é escolha, e a conferência o recusa. A alíquota vazia digitada num código que a pede também é escolha e fica.
    if (doPar === '' && !usa(guardada[cst], ctx)) delete guardada[aliquota]
    else if (guardada[aliquota] === undefined && doPar !== undefined) guardada[aliquota] = doPar
  }
  return guardada
}

/**
 * Cruza o código e a alíquota do ICMS, o que a leitura campo a campo (`lerEdicao`) não enxerga. Roda na tela e no servidor, com o
 * padrão já em texto (`padraoEditavel`) e `exigeDifal` da venda (`vendaExigeDifal`).
 * Sem edição de código nem de alíquota, a edição volta igual: a nota sai como a regra manda, inclusive CST 00 sem alíquota (só avisa).
 * Com edição: CST 00 e venda com DIFAL pedem alíquota (bloqueia); código que não pede alíquota, sem DIFAL, leva a alíquota vazia na
 * própria edição, para o cartão "de → para" e o log da nota a verem sem regra à parte.
 */
export function conferirIcms(
  padrao: Pick<PadraoEditavel, 'cstIcms' | 'aliquotaIcms'>, edicao: EdicaoTributacao, ctx: { exigeDifal: boolean },
): { ok: true; edicao: EdicaoTributacao } | { ok: false; erro: string; campo: 'aliquotaIcms' } {
  if (edicao.cstIcms === undefined && edicao.aliquotaIcms === undefined) return { ok: true, edicao }
  const cst = edicao.cstIcms ?? padrao.cstIcms
  const aliquota = edicao.aliquotaIcms ?? padrao.aliquotaIcms
  const usa = icmsUsaAliquota(cst, ctx.exigeDifal)
  if (!aliquota && usa) {
    const erro = codigoIcmsPedeAliquota(cst) ? `Informe a alíquota do ICMS: o CST ${cst} pede.` : 'Informe a alíquota do ICMS: a venda leva DIFAL.'
    return { ok: false, erro, campo: 'aliquotaIcms' }
  }
  if (!usa && ehCodigoIcms(cst)) return { ok: true, edicao: { ...edicao, aliquotaIcms: '' } }
  return { ok: true, edicao }
}

/** O rótulo do campo no meio da frase: "Alíquota do IPI" vira "alíquota do IPI". */
const rotuloEmFrase = (campo: CampoEditavel) => ROTULO_DO_CAMPO[campo].replace(/^A/, 'a')

/**
 * O mesmo que `conferirIcms` faz com o ICMS, para PIS, COFINS e IPI: o código que a nota leva (o editado, senão o do padrão) diz se há
 * alíquota. Se não há (07, "Sem IPI", 53...), a edição passa a levar a alíquota vazia, para o cartão "de → para", a recusa do vendedor e o
 * log da nota a verem sem regra à parte, e para a nota de PIS e COFINS não mandar `porAliquota` num código que não a usa (o IPI manda sempre, 0 quando vazia: `payload.ts`).
 * Código que pede alíquota (PIS e COFINS 01 e 02, IPI 50), trocado sem a alíquota no pedido, recusa: a do padrão era do código antigo (no IPI,
 * o '0' fixo da regra, `tributacao.ts`) e não pode passar por uma escolha. Alíquota vazia digitada é escolha: a nota sai e a tela avisa.
 * Só mexe no tributo que a edição tocou (código ou alíquota): sem edição ali, a nota sai como a regra manda, inclusive IPI 53 com alíquota 0.
 */
export function conferirTributosComCodigo(
  padrao: Pick<PadraoEditavel, CampoDoTributoComCodigo>, edicao: EdicaoTributacao,
): { ok: true; edicao: EdicaoTributacao } | { ok: false; erro: string; campo: CampoDoTributoComCodigo } {
  const conferida = { ...edicao }
  for (const tributo of TRIBUTOS) {
    const { cst, aliquota } = TRIBUTOS_COM_CODIGO[tributo]
    if (edicao[cst] === undefined && edicao[aliquota] === undefined) continue
    const codigo = edicao[cst] ?? padrao[cst]
    const uso = usoDaAliquota(tributo, codigo)
    if (uso === 'nao') conferida[aliquota] = ''
    else if (uso === 'pede' && codigo !== padrao[cst] && edicao[aliquota] === undefined) {
      return { ok: false, erro: `Informe a ${rotuloEmFrase(aliquota)}: o CST ${codigo} pede.`, campo: aliquota }
    }
  }
  return { ok: true, edicao: conferida }
}

/**
 * Quem troca só a classificação não leva junto o CST da regra, que foi posto para a classificação antiga (decisão do Luis na #851). A edição
 * passa a levar o CST vazio, e a nota vai só com a classificação; o CST não é obrigatório (`docs/fiscal/ng-ibscbs.md`). O CST que o pedido
 * trouxe, igual ou não ao do padrão, fica. Classificação igual à do padrão não é troca. Nunca recusa: cada campo já foi conferido em `lerEdicao`.
 */
export function conferirIbsCbs(
  padrao: Pick<PadraoEditavel, 'classTribIbsCbs'>, edicao: EdicaoTributacao,
): EdicaoTributacao {
  const trocou = edicao.classTribIbsCbs !== undefined && edicao.classTribIbsCbs !== padrao.classTribIbsCbs
  return trocou && edicao.cstIbsCbs === undefined ? { ...edicao, cstIbsCbs: '' } : edicao
}

/**
 * A edição que a nota leva, conferida na ordem que vale: o ICMS primeiro (`conferirIcms`), depois o código de PIS, COFINS e IPI
 * (`conferirTributosComCodigo`) e, no fim, o CST do IBS/CBS (`conferirIbsCbs`), cada um sobre a edição já conferida pelo anterior.
 * É a edição que vai para `aplicarEdicao` e para o registro do que mudou (#845).
 */
export function conferirEdicaoDaNota(
  padrao: PadraoEditavel, edicao: EdicaoTributacao, ctx: { exigeDifal: boolean },
): { ok: true; edicao: EdicaoTributacao } | { ok: false; erro: string; campo: CampoEditavel } {
  const icms = conferirIcms(padrao, edicao, ctx)
  if (!icms.ok) return icms
  const codigos = conferirTributosComCodigo(padrao, icms.edicao)
  return codigos.ok ? { ok: true, edicao: conferirIbsCbs(padrao, codigos.edicao) } : codigos
}

/**
 * CFOP que não combina com o destino da venda: só avisa, não bloqueia. `interestadual` vem da prévia, do mesmo cálculo da nota (`ehInterestadual`).
 * Na #850 (homologação) a NG só pôs `idDest` 2 com CFOP 6 e outra UF: CFOP 5 sai interna sem o DIFAL e CFOP 6 com o mesmo estado cai na 732.
 */
function avisosDoCfop(cfop: string, interestadual: boolean): string[] {
  if (cfop.startsWith('5') && interestadual) return ['CFOP 5 é de operação dentro do estado, mas o comprador é de outro estado. A nota sai como operação interna e o DIFAL não entra nela. Confira com o contador.']
  if (cfop.startsWith('6') && !interestadual) return ['CFOP 6 é de operação para outro estado, mas o comprador é do mesmo estado. A SEFAZ recusa a nota.']
  return []
}

// Textos provisórios até a #850 (Q9: avisa, não bloqueia).
const FRASE_CST_NO_SIMPLES = 'A Nota Gateway diz que a empresa é do Simples Nacional, mas o código do ICMS desta nota é CST (2 dígitos), e não CSOSN. A SEFAZ pode recusar a nota. Confira com o contador.'
const FRASE_CSOSN_FORA_DO_SIMPLES = 'A Nota Gateway diz que a empresa não é do Simples Nacional, mas o código do ICMS desta nota é CSOSN (3 dígitos), e não CST. A SEFAZ pode recusar a nota. Confira com o contador.'
const FRASE_ACIMA_DE_4 = 'ICMS acima de 4% em venda para outro estado de mercadoria importada (origem 1, 2, 3 ou 8): a SEFAZ pode recusar a nota (rejeição 663). Não vale no faturamento direto de veículo novo. Confira com o contador.'
const FRASE_CST_00_SEM_ALIQUOTA = 'A regra usa CST 00 sem alíquota: a nota sai sem ICMS destacado, como hoje. Informe a alíquota se o contador pedir.'

/** MOC 7.0, Anexo I, p. 109, regra N16-04: operação interestadual de saída, origem 1, 2, 3 ou 8, CST 00, 10, 20, 70 ou 90, alíquota acima de 4. */
const ORIGENS_COM_TETO_DE_4 = ['1', '2', '3', '8']
const CST_COM_TETO_DE_4 = ['00', '10', '20', '70', '90']

export type ContextoDosAvisos = {
  /** A UF do comprador difere da do emitente (`ehInterestadual`), não o CFOP. */
  interestadual: boolean
  /** O regime da empresa na NG; `null` quando ela não disse: sem aviso de regime. */
  regime: RegimeDoIcms | null
  /** O código ou a alíquota do ICMS foi editado nesta nota. */
  icmsEditado: boolean
}

/**
 * Os avisos da tributação da nota, só da tela, que nenhum bloqueia, cada um no campo que o gerou: a tela o põe junto do campo e do "de → para"
 * dele no cartão. `t` é o que a nota vai levar (o padrão com a edição por cima). O servidor não confere regime nem teto de 4%: a nota sai
 * (Q5, Q9, ADR-0011). Campo novo com aviso entra aqui, e a tela o mostra sem mudança. A alíquota que faltou ao código que a pede (PIS, COFINS,
 * IPI) avisa no campo da alíquota do próprio tributo.
 */
export function avisosDaTributacao(
  t: Pick<TributacaoNota, 'cfop' | 'cstIcms' | 'aliquotaIcms' | 'origem' | CampoDoTributoComCodigo>, ctx: ContextoDosAvisos,
): Partial<Record<CampoEditavel, string[]>> {
  const regimeDoCst = regimeDoCodigo(t.cstIcms)
  const doCodigo = ctx.regime && regimeDoCst && regimeDoCst !== ctx.regime
    ? [ctx.regime === 'simples' ? FRASE_CST_NO_SIMPLES : FRASE_CSOSN_FORA_DO_SIMPLES]
    : []
  const aliquota = t.aliquotaIcms ? Number(t.aliquotaIcms) : null
  const daAliquota: string[] = []
  if (ctx.interestadual && ORIGENS_COM_TETO_DE_4.includes(t.origem) && CST_COM_TETO_DE_4.includes(t.cstIcms) && aliquota !== null && aliquota > 4) {
    daAliquota.push(FRASE_ACIMA_DE_4)
  }
  if (!ctx.icmsEditado && t.cstIcms === '00' && !t.aliquotaIcms) daAliquota.push(FRASE_CST_00_SEM_ALIQUOTA)
  const doTributo: Partial<Record<CampoEditavel, string[]>> = {}
  for (const tributo of TRIBUTOS) {
    const { cst, aliquota } = TRIBUTOS_COM_CODIGO[tributo]
    if (usoDaAliquota(tributo, t[cst] ?? '') === 'pede' && !t[aliquota]) doTributo[aliquota] = [`A nota sai sem a ${rotuloEmFrase(aliquota)}.`]
  }
  return { cfop: avisosDoCfop(t.cfop, ctx.interestadual), cstIcms: doCodigo, aliquotaIcms: daAliquota, ...doTributo }
}

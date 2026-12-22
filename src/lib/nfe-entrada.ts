// Extração de motos das NF-e de entrada (XML) para o módulo Entrada.
//
// As motos vêm no campo "Informações Complementares" (infAdic/infCpl) do XML,
// uma por ";", "#" ou "|" (este último, da NF 635), no formato:  MODELO [POTÊNCIA] [VARIANTE] CHASSI [MOTOR] [COR]
//
// A âncora é o CHASSI, achado pelo formato — não a posição nem a potência.
// A potência é opcional na nota (cada fornecedor escreve de um jeito: "1000W"
// solto, "X12-1000W" colado, ou nada) e de todo modo não interessa: ela vem do
// cadastro de Modelos (modelos.potencia_w). Ancorar nela fazia notas inteiras
// virarem zero moto, em silêncio.
//
// Variações reais tratadas: modelo com espaço ("GIGA C/ BAU", "JET C/ NFC"),
// moto sem número de motor ("SOMA 1000W <chassi> BRANCO"), variante da fábrica
// entre parênteses ("X12 1000W (RC) ..." e "X12 1000W(RC) ..."), cor com mais
// de uma palavra ou com parênteses ("CINZA(BRANCO)") ("AZUL TURQUESA"), lixo no fim (linha de ICMS, ";;;")
// e chassi/motor quebrados por espaços (ver lerChassiPartido), e duas motos no mesmo trecho
// entre "#" (NF 169, ver separarMotos).

export type MotoNfe = { modelo: string; chassi: string; motor: string; cor: string }

// Chassi: bloco alfanumérico longo com pelo menos um dígito. Não dá para exigir
// os 17 do VIN (o BIG TRI usa 12: XL2026042062) nem exigir letra (o JOY SUPER
// usa só dígitos: 172922506150880). Nome de modelo não chega a 10 caracteres
// grudados com dígito ("X12", "MC20"; "X12-1000W" tem hífen e 9).
const RE_CHASSI = /^(?=.*\d)[A-Z0-9]{10,}$/i
// Sem cor, o chassi é a única prova de que a linha é moto: exige cara de VIN.
// Chave de NF e número de pedido também têm dígito e tamanho de chassi.
const RE_CHASSI_VIN = /^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{17}$/i
const RE_SPLIT_CHASSIS_PREFIX = /^[A-Z]{3}\d{4}$/i
const RE_SPLIT_CHASSIS_SEQUENCE = /^\d{4}$/
const RE_YEAR_TOKEN = /^(?:19|20)\d{2}$/

// Número de motor: mesmo formato do chassi, mas aceita barra
// (HRD48/60V1000W202604120315, do BIG TRI) e aspas da medida da roda (o 24" de
// um motor de FAMILY). O que não casa é cor: nome de cor não tem dígito nem chega
// a 10 letras.
const RE_MOTOR = /^(?=.*\d)(?=.*[A-Z])[A-Z0-9/"-]{10,}$/i

// Marcador de variante da fábrica: "(RC)", "(RP)" — e "(RP" sem fechar, que
// aparece nas notas 40743 e 40957. Não é modelo, nem chassi, nem cor.
// Só o token que começa com "(": cor como "CINZA(BRANCO)" termina em ")" e é cor.
const RE_VARIANTE = /^\(/

// Potência solta no meio do texto ("1000W", "1000W(RC)"). Sai do nome do modelo:
// quem manda é o cadastro. Colada ("X12-1000W") fica, e o de-para resolve.
const RE_POTENCIA = /^\d+w($|\()/i

// Nota com rótulos ("Modelo: JET; Chassi: …; Motor: …; Cor: …"): ver lerMotosRotuladas.
const RE_ROTULO_CHASSI = /^chassi\s*:/i
const RE_ROTULO = /^(modelo|chassi|motor|cor)\s*:\s*(.*)$/i

export function normalizarModelo(s: string): string {
  return (s ?? '').toUpperCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Quebra o infCpl em motos. Puro — é o que os testes cobrem com notas reais.
 * O chassi é a âncora: antes dele vem o modelo, depois o motor (opcional) e a
 * cor. Linha sem chassi não é moto (ex.: a linha de ICMS no fim da nota).
 * `modelosConhecidos` (catálogo da Conta) ajuda quando dois modelos diferentes
 * estão no mesmo trecho sem "#" entre eles (NF 178).
 */
export function parseMotosInfCpl(infCpl: string, modelosConhecidos: string[] = []): MotoNfe[] {
  const partes = (infCpl ?? '').split(/[;#|]/).map(s => s.trim()).filter(Boolean)
  if (partes.some(p => RE_ROTULO_CHASSI.test(p))) return lerMotosRotuladas(partes)
  const conhecidos = new Set(modelosConhecidos.map(compactarModelo))
  return partes
    .flatMap(entrada => {
      const t = entrada.split(/\s+/).filter(x => !RE_VARIANTE.test(x))
      return separarMotos(t, conhecidos).map(lerMoto)
    })
    .filter((m): m is MotoNfe => m !== null)
}

type CamposRotulados = { modelo?: string; chassi?: string; motor?: string; cor?: string }

/**
 * Nota com rótulos. O rótulo diz o que é cada número, então não valem a regra de posição nem a de cara de
 * VIN: o número do motor com rótulo não vira moto. Um campo que já veio nesta moto abre outra; rótulos
 * que não são da moto (Categoria, Potência, Marca) são ignorados.
 */
function lerMotosRotuladas(partes: string[]): MotoNfe[] {
  const motos: CamposRotulados[] = []
  let atual: CamposRotulados = {}
  for (const parte of partes) {
    const m = RE_ROTULO.exec(parte)
    if (!m) continue
    const campo = m[1].toLowerCase() as keyof CamposRotulados
    if (atual[campo] !== undefined) {
      motos.push(atual)
      atual = {}
    }
    atual[campo] = m[2].trim()
  }
  if (Object.keys(atual).length) motos.push(atual)
  return motos.flatMap(({ modelo = '', chassi = '', motor = '', cor = '' }) =>
    modelo && chassi
      ? [{ modelo: modelo.replace(/\s+/g, ' '), chassi: chassi.replace(/\s+/g, ''), motor: motor.replace(/\s+/g, ''), cor }]
      : [])
}

// Sem espaços, para "JETMAX" e "JET MAX" caírem no mesmo modelo.
function compactarModelo(s: string): string {
  return normalizarModelo(s).replace(/ /g, '')
}

/** Uma moto a partir dos tokens de um trecho (ver parseMotosInfCpl). */
function lerMoto(t: string[]): MotoNfe | null {
  const iChassi = t.findIndex(x => RE_CHASSI.test(x))
  if (iChassi < 0) return lerChassiPartido(t)
  if (iChassi < 1) return null // sem modelo antes do chassi
  const chassi = t[iChassi]

  // Potência solta não faz parte do nome do modelo — vem do cadastro.
  const modelo = t.slice(0, iChassi).filter(x => !RE_POTENCIA.test(x)).join(' ')
  if (!modelo) return null

  // Motor é opcional (a SOMA não tem): só conta se o token seguinte tiver
  // cara de código. Tudo o que sobra é cor — inclusive "AZUL TURQUESA".
  const motor = temMotorDepois(t, iChassi) ? t[iChassi + 1] : ''
  // Cor pode vir vazia (fornecedor que não escreve cor); a loja preenche na tela.
  const cor = t.slice(iChassi + (motor ? 2 : 1)).join(' ')
  if (!cor && !RE_CHASSI_VIN.test(chassi)) return null

  return { modelo, chassi, motor, cor }
}

/**
 * Um trecho pode ter mais de uma moto (NF 169: "#BOB 1000W <chassi> BRANCO BOB 1000W <chassi> BRANCO #").
 * Cada chassi é uma moto, e a seguinte começa no modelo. O modelo da anterior, repetido
 * logo antes do chassi, é o que marca onde ela começa. Com modelos diferentes no mesmo
 * trecho, só o catálogo diz onde a próxima começa; sem ele, o trecho segue inteiro e a
 * prévia acusa a diferença na contagem.
 */
function separarMotos(t: string[], conhecidos: Set<string>): string[][] {
  const chassis = indicesDeChassi(t)
  if (chassis.length < 2 || chassis[0] < 1) return [t]
  const modelo = t.slice(0, chassis[0]).filter(x => !RE_POTENCIA.test(x))
  if (!modelo.length) return [t]

  const inicios = [0]
  for (let k = 1; k < chassis.length; k++) {
    const fimAnterior = chassis[k - 1] + (temMotorDepois(t, chassis[k - 1]) ? 2 : 1)
    const fim = RE_POTENCIA.test(t[chassis[k] - 1]) ? chassis[k] - 1 : chassis[k]
    const inicio = fim - modelo.length
    const repete = inicio >= fimAnterior &&
      modelo.every((x, j) => x.toUpperCase() === t[inicio + j].toUpperCase())
    const comeco = repete ? inicio : inicioDoModeloConhecido(t, fimAnterior, fim, conhecidos)
    if (comeco !== null) inicios.push(comeco)
  }
  return inicios.map((inicio, j) => t.slice(inicio, inicios[j + 1] ?? t.length))
}

/**
 * Onde começa o modelo que fecha `t[de..ate)` (o que vem antes da potência ou do chassi), se o
 * catálogo o conhece. O primeiro início que casa é o maior sufixo: "VERMELHO X12" → "X12".
 */
function inicioDoModeloConhecido(t: string[], de: number, ate: number, conhecidos: Set<string>): number | null {
  for (let ini = de; ini < ate; ini++) {
    if (conhecidos.has(compactarModelo(t.slice(ini, ate).join(' ')))) return ini
  }
  return null
}

/** Posição de cada chassi do trecho. O token logo depois de um chassi pode ser o motor, e não conta. */
function indicesDeChassi(t: string[]): number[] {
  const indices: number[] = []
  for (let i = 0; i < t.length; i++) {
    if (!RE_CHASSI.test(t[i])) continue
    indices.push(i)
    if (temMotorDepois(t, i)) i++
  }
  return indices
}

function temMotorDepois(t: string[], iChassi: number): boolean {
  return RE_MOTOR.test(t[iChassi + 1] ?? '')
}

/**
 * Chassi e motor quebrados por espaços. Só roda quando nenhum token sozinho
 * tem cara de chassi.
 *
 * A fábrica separa o chassi em 3 letras + 4 dígitos e um sequencial de 4 dígitos.
 * Anos entre 1900 e 2099 no segundo token são descartados para evitar falso chassi.
 */
function lerChassiPartido(tokens: string[]): MotoNfe | null {
  const chassisIndex = tokens.findIndex((token, index) => {
    const sequence = tokens[index + 1] ?? ''
    return index >= 1 &&
      RE_SPLIT_CHASSIS_PREFIX.test(token) &&
      RE_SPLIT_CHASSIS_SEQUENCE.test(sequence) &&
      !RE_YEAR_TOKEN.test(sequence)
  })
  if (chassisIndex < 0) return null

  const model = tokens.slice(0, chassisIndex).filter(token => !RE_POTENCIA.test(token)).join(' ')
  if (!model) return null

  const tailTokens = tokens.slice(chassisIndex + 2)
  let colorStartIndex = tailTokens.length
  while (colorStartIndex > 0 && !/\d/.test(tailTokens[colorStartIndex - 1])) colorStartIndex--
  const color = tailTokens.slice(colorStartIndex).join(' ')
  // Chassi partido (11 caracteres) não passa na regra do VIN: sem cor, fica de fora.
  if (!color) return null

  const joinedMotor = tailTokens.slice(0, colorStartIndex).join('')
  const motor = RE_MOTOR.test(joinedMotor) ? joinedMotor : ''
  return { modelo: model, chassi: tokens[chassisIndex] + tokens[chassisIndex + 1], motor, cor: color }
}

/** Nº da nota e o infCpl cru a partir do XML. Regex simples — os campos são planos. */
export function extrairDaNfe(xml: string): { nNF: string; infCpl: string; qtdProdutos: number } {
  const nNF = (xml.match(/<nNF>([^<]*)<\/nNF>/) || [])[1]?.trim() ?? ''
  const infCpl = (xml.match(/<infCpl>([^<]*)<\/infCpl>/) || [])[1] ?? ''
  // Soma das quantidades dos produtos — serve de conferência (deve bater com o nº de motos).
  const qtdProdutos = [...xml.matchAll(/<qCom>([^<]*)<\/qCom>/g)]
    .reduce((s, m) => s + Math.round(parseFloat(m[1]) || 0), 0)
  return { nNF, infCpl, qtdProdutos }
}

/**
 * De-para do nome do modelo da NF para o modelo cadastrado no MOVA.
 * 1) match exato (normalizado); 2) senão, o MAIOR modelo cadastrado que seja
 * prefixo do nome da NF — comparado SEM os espaços, porque a fábrica alterna
 * "JETMAX" e "JET MAX" para o mesmo modelo. A fronteira do prefixo tem de cair
 * no fim de uma palavra da NF, senão "JET" casaria dentro de "JETMAX"; e como
 * vence o maior, "JET MAX" fica em JETMAX em vez de cair no JET, que também
 * existe no cadastro. "GIGA C/ BAU" continua caindo em "GIGA".
 * Devolve o nome cadastrado (para casar no registrarEntradaLote) ou null.
 */
export function mapearModelo(nomeNf: string, modelosMova: string[]): string | null {
  const alvo = normalizarModelo(nomeNf)
  const mapa = new Map(modelosMova.map(m => [normalizarModelo(m), m]))
  if (mapa.has(alvo)) return mapa.get(alvo)!

  const tokens = alvo.split(' ')
  const compacto = tokens.join('')
  // Onde uma palavra da NF termina, contando o texto já sem espaços.
  const fronteiras = new Set<number>()
  let acc = 0
  for (const tk of tokens) { acc += tk.length; fronteiras.add(acc) }

  let melhor: string | null = null
  let melhorLen = 0
  for (const [norm, orig] of mapa) {
    const c = norm.replace(/ /g, '')
    if (c.length > melhorLen && fronteiras.has(c.length) && compacto.startsWith(c)) {
      melhor = orig
      melhorLen = c.length
    }
  }
  return melhor
}

/** Valor de uma tag plana (`<NCM>…</NCM>`), aparado. Entidades ficam como vieram. */
export const tagNfe = (xml: string, nome: string): string =>
  (xml.match(new RegExp(`<${nome}\\b[^>]*>([^<]*)</${nome}>`)) || [])[1]?.trim() ?? ''

/** Conteúdo de um grupo (`<ICMS>…</ICMS>`), incluindo as tags aninhadas. */
export const grupoNfe = (xml: string, nome: string): string =>
  (xml.match(new RegExp(`<${nome}\\b[^>]*>([\\s\\S]*?)</${nome}>`)) || [])[1] ?? ''

/** `<prod>` e `<imposto>` de cada item (`<det>`) da nota, na ordem. */
export function lerItensDaNfe(xml: string): { prod: string; imposto: string }[] {
  return [...(xml ?? '').matchAll(/<det\b[^>]*>([\s\S]*?)<\/det>/g)].map(m => ({
    prod: grupoNfe(m[1], 'prod'),
    imposto: grupoNfe(m[1], 'imposto'),
  }))
}

/** `orig` do ICMS do item, seja qual for a variante (ICMS00, ICMS60, ICMSSN102…). */
export const origemDoItem = (imposto: string): string => tagNfe(grupoNfe(imposto, 'ICMS'), 'orig')

/** NCM 8711 = motocicletas. Só ele: o 8714 é peça de moto. */
export const ehNcmDeMoto = (ncm: string): boolean => ncm.startsWith('8711')

// Lista fixa, não o grupo x.9xx inteiro: ali também há venda (x.922, entrega futura). Cresce aqui, num lugar só.
const CFOP_DE_REMESSA = /^[567]\.?(910|949)$/

/**
 * Remessa sem compra (#993): CFOP de saída 5/6/7 terminado em 910 (bonificação, doação ou brinde) ou 949 (outra saída, como a
 * garantia). Vazio, desconhecido ou fora da lista é compra: o custo da peça muda.
 */
export const ehCfopDeRemessa = (cfop: string): boolean => CFOP_DE_REMESSA.test(cfop.trim())

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/**
 * `&amp;` → `&` etc. Para exibir, e no infCpl do lote do onboarding (entrada-xml-lote.ts), onde o
 * `;` da entidade cortaria a moto. O nome fiscal (xProd) que vai para a NF fica como veio.
 */
export function decodificarEntidadesXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (inteira, e: string) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : inteira
    }
    return ENTIDADES[e.toLowerCase()] ?? inteira
  })
}

export type ItemPecaNfe = {
  codigo: string
  /**
   * `xProd` pelo mesmo leitor do `x_prod` das motos (aparado, entidades cruas):
   * é a chave do vínculo com o fornecedor (ADR-0008).
   */
  nomeXml: string
  /** `nomeXml` com as entidades decodificadas: sugestão de nome da peça nova. */
  nomeLegivel: string
  unidade: string
  quantidade: number
  /** Falso para decimal, zero ou qCom ausente. Estoque de peça é inteiro. */
  quantidadeInteira: boolean
  custoUnitario: number
  ncm: string
  /** `<CEST>` do item; vazio quando a nota não traz (Simples sem ST). */
  cest: string
  /** `orig` do ICMS do item (0 a 8); vazio quando a nota não traz. */
  origem: string
  /** `CFOP` do item; decide se a nota é de remessa (custo não muda). Vazio na planilha. */
  cfop: string
}

/** Linhas `<det>` da nota que entram no catálogo de peças (#341). */
export function extrairItensDePeca(xml: string): ItemPecaNfe[] {
  return lerItensDaNfe(xml)
    .filter(({ prod }) => !ehNcmDeMoto(tagNfe(prod, 'NCM')))
    .map(({ prod, imposto }) => {
      const quantidade = parseFloat(tagNfe(prod, 'qCom')) || 0
      const nomeXml = tagNfe(prod, 'xProd')
      return {
        codigo: tagNfe(prod, 'cProd'),
        nomeXml,
        nomeLegivel: decodificarEntidadesXml(nomeXml),
        unidade: tagNfe(prod, 'uCom'),
        quantidade,
        quantidadeInteira: Number.isInteger(quantidade) && quantidade > 0,
        custoUnitario: parseFloat(tagNfe(prod, 'vUnCom')) || 0,
        ncm: tagNfe(prod, 'NCM'),
        cest: tagNfe(prod, 'CEST'),
        origem: origemDoItem(imposto),
        cfop: tagNfe(prod, 'CFOP'),
      }
    })
}

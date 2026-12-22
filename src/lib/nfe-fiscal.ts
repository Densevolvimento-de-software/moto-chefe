/**
 * Ficha fiscal dos produtos de uma NF-e de ENTRADA.
 *
 * A tributação de cada produto não vive no MOVA — vive dentro do Bling, que
 * completa NCM, CEST, origem e CST a partir do `blingCodigo`. Para o MOVA
 * emitir nota própria ele precisa desses campos, e a fonte é o XML que já entra
 * pelo módulo Entrada: quem classificou o produto foi o fornecedor, na nota que
 * nos vendeu.
 *
 * A ficha é gravada POR MOTO (tabela `motos_fiscal`), não por modelo. O mesmo
 * modelo comercial vem de CNPJs diferentes com classificação diferente — o X12
 * entra pela LAIOUNS como CEST 2600101 / origem 1 / CST 10 e pela Q.P.A como
 * 2600100 / origem 4 / CST 60 — e a NF de saída espelha a de entrada daquela
 * moto. Ver `ligarFichasAosChassis` e a migração 0103.
 *
 * O que se copia e o que NÃO se copia da entrada:
 * - **Copia**: NCM, CEST, unidade, origem, a classificação IBS/CBS e o nome
 *   fiscal (`xProd`) literal — decisão do Cesar: a saída repete a entrada.
 * - **NÃO copia**: o CFOP. `5405` e `6403` são CFOP de entrada; a saída tem o
 *   seu, que ainda muda por UF do destinatário. Guardado só para conferência.
 * - **Não copia, mas guarda**: o CST do ICMS da entrada. Quando o fornecedor já
 *   recolheu o ST (CST 60) a saída sai CST 60 / CSOSN 500, mas quem decide isso
 *   é o contador, uma vez por grupo/UF, não este parser.
 *
 * O **valor** (`vUnCom`) só pré-preenche o preço de compra na tela (#513): a nota
 * da fábrica sai com valor diferente do que se paga a ela. Não vai para
 * `motos_fiscal`, e o que se grava é o que a pessoa confirmou.
 */

import { mapearModelo, tagNfe as tag, grupoNfe as grupo, lerItensDaNfe, ehNcmDeMoto, origemDoItem } from './nfe-entrada'

export type FichaFiscal = {
  /** `cProd` — código do produto na nota do fornecedor. É por ele que se acha o modelo. */
  codigo: string
  descricao: string
  ncm: string
  cest: string
  /** CFOP da ENTRADA. Não serve para emitir saída — ver nota acima. */
  cfopEntrada: string
  unidade: string
  /** `orig` do ICMS: 0 = nacional, 1 = importado direto, 4 = produzido conforme PPB… */
  origem: string
  /** CST do ICMS na entrada, ou o CSOSN quando o fornecedor é do Simples. */
  cstIcmsEntrada: string
  cstPis: string
  cstCofins: string
  /** `cClassTrib` do grupo IBSCBS — a classificação da reforma tributária. */
  classTribIbsCbs: string
  /** `tpPint` do `veicProd` (J18), quando a nota traz o veículo. A NF de saída do ciclomotor repete. */
  tpPint: string
  /**
   * `vUnCom` com 2 casas, ou '' sem ele. Só pré-preenche o preço de compra na tela (#513);
   * não vai para `motos_fiscal`.
   */
  valorUnitario: string
}

/** Um apelido de nota (`modelo_apelidos`) e o modelo do catálogo a que ele se refere. */
export type NomeDeModelo = { nome: string; canonico: string }

/**
 * Resolve um nome da nota (infCpl, cProd ou xProd) para o modelo do catálogo, já
 * traduzindo os apelidos cadastrados pela Conta. Tira o "MT-" que os
 * fornecedores prefixam no código do item, senão o mapearModelo nunca acha o modelo
 * (nem o apelido) dentro de "MT-PYC". Uma string em `nomesCatalogo` é um nome do
 * próprio catálogo; `{ nome, canonico }` é um apelido de `modelo_apelidos`.
 */
export function resolvedorDeModelo(nomesCatalogo: (string | NomeDeModelo)[]): (s: string) => string | null {
  const canonicoPorNome = new Map<string, string>()
  for (const n of nomesCatalogo) {
    if (typeof n === 'string') canonicoPorNome.set(n, n)
    else canonicoPorNome.set(n.nome, n.canonico)
  }
  const nomesPlanos = [...canonicoPorNome.keys()]
  return (s: string) => {
    if (!nomesPlanos.length) return null
    const achado = mapearModelo((s ?? '').replace(/^MT[\s-]*/i, ''), nomesPlanos)
    return achado ? canonicoPorNome.get(achado) ?? achado : null
  }
}

// No XML o ponto é sempre decimal ("1.500" é 1,50), ao contrário da planilha.
const valorDaNota = (v: string) => {
  const n = Number(v)
  return v && Number.isFinite(n) && n > 0 ? n.toFixed(2) : ''
}

/**
 * Lê a ficha fiscal de cada item (`<det>`) de uma NF-e.
 *
 * Item sem NCM é descartado: sem NCM a ficha não emite nota, e gravar meia ficha
 * no modelo esconderia o fato de que ele continua sem tributação.
 */
export function extrairFiscalDaNfe(xml: string): FichaFiscal[] {
  const fichas: FichaFiscal[] = []

  for (const { prod, imposto } of lerItensDaNfe(xml)) {

    const ncm = tag(prod, 'NCM')
    if (!ncm) continue

    // O ICMS vem embrulhado numa variante por situação tributária (ICMS00,
    // ICMS60, ICMSSN102…). Ler de dentro do <ICMS> pai vale para todas, e evita
    // pescar o CST do IPI, que é outro grupo e tem numeração própria.
    const icms = grupo(imposto, 'ICMS')

    fichas.push({
      codigo: tag(prod, 'cProd'),
      descricao: tag(prod, 'xProd'),
      ncm,
      cest: tag(prod, 'CEST'),
      cfopEntrada: tag(prod, 'CFOP'),
      unidade: tag(prod, 'uCom'),
      origem: origemDoItem(imposto),
      cstIcmsEntrada: tag(icms, 'CST') || tag(icms, 'CSOSN'),
      cstPis: tag(grupo(imposto, 'PIS'), 'CST'),
      cstCofins: tag(grupo(imposto, 'COFINS'), 'CST'),
      classTribIbsCbs: tag(grupo(imposto, 'IBSCBS'), 'cClassTrib'),
      tpPint: tag(grupo(prod, 'veicProd'), 'tpPint'),
      valorUnitario: valorDaNota(tag(prod, 'vUnCom')),
    })
  }

  return fichas
}

/**
 * Liga cada chassi da nota à ficha fiscal do item correspondente.
 *
 * Existe porque o mesmo modelo comercial vem de CNPJs diferentes com fichas
 * diferentes: o X12 entra pela LAIOUNS como CEST 2600101 / origem 1 / CST 10 e
 * pela Q.P.A como 2600100 / origem 4 / CST 60. Guardar uma ficha por modelo
 * escolheria uma das duas e emitiria a outra metade do estoque com origem e ST
 * errados. A ficha é da MOTO, e é aqui que ela encontra a sua.
 *
 * As duas pontas da nota falam nomes diferentes. O chassi sai do `infCpl`, onde
 * o modelo vem com a potência colada ("X12-1000W") ou abreviado ("BOB MC"); a
 * ficha sai do `<det>`, onde o código vem como "MT-X12-10" ou "X12 MOTO CHEFE".
 * Por isso o casamento tem duas escadas, da mais confiável para a menos:
 *
 * 1. **Pelo catálogo** — `mapearModelo` resolve os dois lados para o nome
 *    cadastrado no MOVA e eles casam se derem no mesmo modelo. É o caminho que
 *    liga "X12-1000W" a "X12 MOTO CHEFE", que nenhuma comparação de texto entre
 *    os dois acertaria.
 * 2. **Por prefixo compactado**, nos dois sentidos, sem a potência. Vence o
 *    casamento mais longo, senão JETMAX cairia em JET e X11 MINI em X11-12.
 *
 * Quando nada casa, o chassi fica de fora de propósito: ficha errada emite nota
 * errada, e sem ficha a tela de emissão ainda pede a conferência humana. A única
 * exceção é a nota de um item só, em que não há o que confundir — caso real da
 * LAIOUNS, que às vezes descreve o X12 como "MOTOCICLETA ELETRICA TIPO
 * MOTONETA", sem citar o modelo em lugar nenhum.
 */
export function ligarFichasAosChassis(
  motosDaNota: { modelo: string; chassi: string }[],
  fichas: FichaFiscal[],
  /**
   * Nomes que resolvem para um modelo do catálogo. Uma string é um nome do
   * próprio catálogo; `{ nome, canonico }` é um apelido de `modelo_apelidos`,
   * como "DRIFT" para DRIFT CAR. Sem esta lista, só a escada 2 funciona.
   */
  nomesCatalogo: (string | NomeDeModelo)[] = [],
): Map<string, FichaFiscal> {
  const mapa = new Map<string, FichaFiscal>()
  if (!motosDaNota.length || !fichas.length) return mapa

  // Compacta para comparar e tira a potência do fim: "X12-1000W" e "X12 MOTO
  // CHEFE" viram "X12" e "X12MOTOCHEFE"; "MT-X12-10" vira "X1210".
  const compactar = (s: string) =>
    (s ?? '')
      .toUpperCase()
      .replace(/^MT[\s-]*/, '')
      .replace(/[^A-Z0-9]/g, '')
      .replace(/\d+W$/, '')

  const doCatalogo = resolvedorDeModelo(nomesCatalogo)

  // Só veículo (ehNcmDeMoto). Serve para não eleger o guarda-sol da nota como
  // "item único" quando a moto não casa pelo nome.
  const deVeiculo = fichas.filter(f => ehNcmDeMoto(f.ncm))
  const fichaUnica = deVeiculo.length === 1 ? deVeiculo[0] : null

  // Pré-resolve o lado das fichas: o código manda, a descrição é o reforço.
  const resolvidas = fichas.map(f => ({
    ficha: f,
    catalogo: doCatalogo(f.codigo) ?? doCatalogo(f.descricao),
    textos: [f.codigo, f.descricao].map(compactar).filter(Boolean),
  }))

  for (const moto of motosDaNota) {
    const alvo = compactar(moto.modelo)
    const alvoCatalogo = doCatalogo(moto.modelo)
    if (!alvo && !alvoCatalogo) continue

    let melhor: FichaFiscal | null = null
    let melhorNota = 0

    for (const r of resolvidas) {
      // Escada 1: os dois lados apontam para o mesmo modelo cadastrado.
      if (alvoCatalogo && r.catalogo === alvoCatalogo) {
        const nota = 1000 + alvoCatalogo.length
        if (nota > melhorNota) { melhor = r.ficha; melhorNota = nota }
        continue
      }
      // Escada 2: prefixo nos dois sentidos, vence o mais longo.
      for (const t of r.textos) {
        if (!alvo) continue
        const casa = t.startsWith(alvo) || alvo.startsWith(t)
        const nota = Math.min(t.length, alvo.length)
        if (casa && nota > melhorNota) { melhor = r.ficha; melhorNota = nota }
      }
    }

    const escolhida = melhor ?? fichaUnica
    if (escolhida) mapa.set(moto.chassi.trim().toUpperCase(), escolhida)
  }

  return mapa
}

/** Cabeçalho da nota: de quem veio e qual é. Explica duas fichas do mesmo modelo. */
export type EmitenteNfe = { cnpj: string; nome: string; nfNumero: string; nfChave: string }

/** Ficha fiscal de uma moto da nota, com quem a emitiu: o que a entrada grava em motos_fiscal. */
export type FichaDaMoto = { chassi: string; emitente: EmitenteNfe; ficha: FichaFiscal }

export function extrairEmitenteDaNfe(xml: string): EmitenteNfe {
  const emit = grupo(xml ?? '', 'emit')
  return {
    cnpj: tag(emit, 'CNPJ'),
    nome: tag(emit, 'xNome'),
    nfNumero: tag(xml ?? '', 'nNF'),
    // O Id do infNFe é "NFe" + os 44 dígitos da chave de acesso.
    nfChave: ((xml ?? '').match(/<infNFe[^>]*\bId="NFe(\d{44})"/) || [])[1] ?? '',
  }
}

/** CNPJ de quem comprou (`<dest>`), só dígitos; '' se a nota foi para CPF ou não tem destinatário. */
export function extrairCnpjDoDestinatario(xml: string): string {
  return tag(grupo(xml ?? '', 'dest'), 'CNPJ')
}

/**
 * Acha a ficha do modelo dentro de uma nota, sem passar pelo chassi.
 *
 * Serve para o caso em que o fornecedor não lista todos os chassis no `infCpl`:
 * a NF 38507 da LAIOUNS vendeu 8 R10 (`qCom` 8 no item `MT-R-10`) e escreveu um
 * chassi só. As outras 7 motos existem no MOVA, apontam para essa nota em
 * `motos.nota_fiscal_entrada`, e a ficha delas é a mesma — só não dá para achá-la
 * pela ponte normal.
 *
 * Só devolve quando **exatamente um** item de veículo da nota é daquele modelo.
 * Com dois, a nota traz o mesmo modelo em classificações diferentes (acontece
 * quando parte do lote veio com ST já recolhida e parte não) e escolher seria
 * chutar qual metade é a moto.
 */
export function acharFichaDoModelo(
  modelo: string,
  fichas: FichaFiscal[],
  nomesCatalogo: (string | NomeDeModelo)[] = [],
): FichaFiscal | null {
  const resolver = resolvedorDeModelo(nomesCatalogo)
  const alvo = resolver(modelo)
  if (!alvo) return null

  const candidatas = fichas.filter(
    f => ehNcmDeMoto(f.ncm) && (resolver(f.codigo) ?? resolver(f.descricao)) === alvo,
  )
  return candidatas.length === 1 ? candidatas[0] : null
}

const FRASE_CEST = 'CEST precisa ter 7 dígitos (ou ficar vazio)'
const FRASE_CEST_SEM_NCM = 'CEST sem NCM: preencha o NCM ou deixe o CEST vazio'

/**
 * CEST digitado na emissão: 7 dígitos ou vazio. Vazio grava nulo; o payload
 * então não manda o campo, e a SEFAZ decide se o NCM/CST exige (rejeição 806).
 */
export function normalizarCest(bruto: string): { ok: true; cest: string | null } | { ok: false; error: string } {
  const cest = bruto.replace(/\D/g, '')
  if (cest && cest.length !== 7) return { ok: false, error: FRASE_CEST }
  return { ok: true, cest: cest || null }
}

/**
 * NCM: 8 dígitos, com ou sem máscara. Vazio também é recusado: quem aceita campo
 * vazio (cadastro da peça) confere isso antes de chamar.
 */
export function normalizarNcm(bruto: string): { ok: true; ncm: string } | { ok: false; error: string } {
  const ncm = bruto.replace(/\D/g, '')
  if (ncm.length !== 8) return { ok: false, error: 'NCM precisa ter 8 dígitos' }
  return { ok: true, ncm }
}

/** NCM e CEST do Editar da peça (#992). Campo omitido = manter o da peça; texto vazio = limpar. */
export type FiscalDigitado = { ncm?: string; cest?: string }

/**
 * Confere o que o Editar digitou, na tela e no servidor (#992). Só os campos presentes entram em `campos`; os omitidos
 * ficam como a peça os tem (`atual`), para quem mudou um só não desfazer o outro gravado por uma entrada no meio.
 * Vazio limpa o campo; preenchido tem que estar no formato da NF-e, e texto sem dígito no CEST não conta como vazio.
 * CEST sem NCM é recusado pelo valor que a peça terá depois de gravar (o novo, ou o que ela já tem).
 */
export function normalizarFiscalDoCadastro(digitado: FiscalDigitado, atual: { ncm: string | null; cest: string | null }):
  { ok: true; campos: { ncm?: string | null; cest?: string | null } } | { ok: false; error: string } {
  const campos: { ncm?: string | null; cest?: string | null } = {}
  if (digitado.ncm !== undefined) {
    if (digitado.ncm.trim()) {
      const n = normalizarNcm(digitado.ncm)
      if (!n.ok) return n
      campos.ncm = n.ncm
    } else {
      campos.ncm = null
    }
  }
  if (digitado.cest !== undefined) {
    const c = normalizarCest(digitado.cest)
    if (!c.ok) return c
    if (!c.cest && digitado.cest.trim()) return { ok: false, error: FRASE_CEST }
    campos.cest = c.cest
  }
  if (Object.keys(campos).length === 0) return { ok: true, campos }
  const ncmDepois = 'ncm' in campos ? campos.ncm : atual.ncm
  const cestDepois = 'cest' in campos ? campos.cest : atual.cest
  if (cestDepois && !ncmDepois) return { ok: false, error: FRASE_CEST_SEM_NCM }
  return { ok: true, campos }
}

/** Origem da mercadoria (`orig`): um dígito de 0 a 8. */
export function origemValida(origem: string): boolean {
  return /^[0-8]$/.test(origem)
}

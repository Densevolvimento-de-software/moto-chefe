// Desenha o PDF da carta de correção (#396) no layout do modelo do Luis: uma página A4, em quadros
// com o rótulo pequeno em cima e o valor embaixo. Só preto no branco, sem paleta.
// Recebe os dados prontos de carta-pdf-dados.ts; não decide nada de negócio.
import PDFDocument from 'pdfkit'
import bwipjs from 'bwip-js/node'
import type { CartaPdf, Parte } from './carta-pdf-dados'

const MARGEM = 28
const ALTURA_LINHA = 26
const ESPACO = 7
const FONTE = 'Helvetica'
const FONTE_NEGRITO = 'Helvetica-Bold'

type Doc = InstanceType<typeof PDFDocument>
type Quadro = { rotulo: string; valor: string; peso: number }

const TAMANHOS_DO_VALOR = [9, 8, 7, 6]
const RESPIRO = 12

/**
 * Dado fiscal não se corta: o valor reduz a fonte até caber numa linha e, no menor tamanho,
 * quebra linha e a fileira cresce.
 */
function ajustarValor(doc: Doc, valor: string, largura: number): { tamanho: number; altura: number } {
  const util = largura - RESPIRO
  const cabe = TAMANHOS_DO_VALOR.find(t => doc.font(FONTE).fontSize(t).widthOfString(valor) <= util)
  if (cabe) return { tamanho: cabe, altura: ALTURA_LINHA }
  const menor = TAMANHOS_DO_VALOR[TAMANHOS_DO_VALOR.length - 1]
  doc.font(FONTE).fontSize(menor)
  return { tamanho: menor, altura: Math.max(ALTURA_LINHA, 13 + doc.heightOfString(valor, { width: util }) + 4) }
}

/** Quadro com o rótulo miúdo em cima e o valor embaixo. */
function quadro(doc: Doc, x: number, y: number, largura: number, altura: number, rotulo: string, valor: string, tamanho: number) {
  doc.rect(x, y, largura, altura).stroke()
  doc.font(FONTE).fontSize(6).text(rotulo, x + 3, y + 3, { width: largura - 6, lineBreak: false })
  doc.font(FONTE).fontSize(tamanho).text(valor, x + 6, y + 13, { width: largura - RESPIRO })
}

/** Posição e largura de cada quadro, repartindo `largura` na proporção dos pesos. Puro. */
export function posicoes(pesos: number[], largura: number, inicio = 0): { x: number; largura: number }[] {
  const total = pesos.reduce((s, p) => s + p, 0)
  return pesos.map((peso, i) => ({
    x: inicio + (largura * pesos.slice(0, i).reduce((s, p) => s + p, 0)) / total,
    largura: (largura * peso) / total,
  }))
}

const larguraUtil = (doc: Doc) => doc.page.width - 2 * MARGEM

/** Uma fileira de quadros que juntos ocupam `largura` (a da página útil, por padrão); cresce se um valor pedir. */
function fileira(doc: Doc, y: number, quadros: Quadro[], largura = larguraUtil(doc)): number {
  const lugares = posicoes(quadros.map(q => q.peso), largura, MARGEM)
  const ajustes = quadros.map((q, i) => ajustarValor(doc, q.valor, lugares[i].largura))
  const altura = Math.max(...ajustes.map(a => a.altura))
  lugares.forEach((p, i) => quadro(doc, p.x, y, p.largura, altura, quadros[i].rotulo, quadros[i].valor, ajustes[i].tamanho))
  return y + altura
}

function titulo(doc: Doc, y: number, texto: string): number {
  doc.font(FONTE_NEGRITO).fontSize(10).text(texto, MARGEM, y, { lineBreak: false })
  return y + 14
}

/** Quadro de texto corrido, com a altura que o texto pede. */
function quadroDeTexto(doc: Doc, y: number, texto: string, tamanho: number): number {
  doc.font(FONTE).fontSize(tamanho)
  const altura = Math.max(36, doc.heightOfString(texto, { width: larguraUtil(doc) - 12 }) + 12)
  doc.rect(MARGEM, y, larguraUtil(doc), altura).stroke()
  doc.text(texto, MARGEM + 6, y + 6, { width: larguraUtil(doc) - 12 })
  return y + altura
}

function blocoDaParte(doc: Doc, y: number, p: Parte): number {
  const l1 = fileira(doc, y, [{ rotulo: 'NOME / RAZÃO SOCIAL', valor: p.nome, peso: 4 }, { rotulo: 'CNPJ / CPF', valor: p.documento, peso: 1.3 }])
  const l2 = fileira(doc, l1, [
    { rotulo: 'ENDEREÇO', valor: p.endereco, peso: 3 },
    { rotulo: 'BAIRRO / DISTRITO', valor: p.bairro, peso: 1.3 },
    { rotulo: 'CEP', valor: p.cep, peso: 0.9 },
  ])
  return fileira(doc, l2, [
    { rotulo: 'MUNICÍPIO', valor: p.municipio, peso: 3 },
    { rotulo: 'FONE / FAX', valor: p.fone, peso: 1.5 },
    { rotulo: 'UF', valor: p.uf, peso: 0.5 },
    { rotulo: 'INSCRIÇÃO ESTADUAL', valor: p.ie, peso: 1.3 },
  ])
}

function cabecalho(doc: Doc): number {
  doc.rect(MARGEM, MARGEM, larguraUtil(doc), 62).stroke()
  doc.font(FONTE_NEGRITO).fontSize(14).text('CARTA DE CORREÇÃO ELETRÔNICA', MARGEM, MARGEM + 9, { width: larguraUtil(doc), align: 'center' })
  doc.font(FONTE).fontSize(9)
    .text('Não possui valor fiscal. Simples representação do evento indicado abaixo.', MARGEM, MARGEM + 30, { width: larguraUtil(doc), align: 'center' })
    .text('CONSULTE A AUTENTICIDADE NO SITE DA SEFAZ AUTORIZADORA.', MARGEM, MARGEM + 43, { width: larguraUtil(doc), align: 'center' })
  return MARGEM + 62 + ESPACO
}

type GeradorDeBarras = (chave: string) => Promise<Buffer>

const barrasCode128: GeradorDeBarras = chave => bwipjs.toBuffer({ bcid: 'code128', text: chave, scale: 3, height: 12, includetext: false })

/** Code 128 da chave (44 dígitos, vira o conjunto C sozinho), à direita do bloco da nota. */
async function codigoDeBarras(doc: Doc, gerarBarras: GeradorDeBarras, chave: string, x: number, y: number, largura: number, altura: number) {
  // As barras são conveniência: a chave sai em texto no quadro ao lado, então a falha delas não derruba o PDF.
  const png = await gerarBarras(chave).catch((err: unknown) => {
    // Só o nome do erro: a mensagem pode trazer a chave, e sem registro uma regressão do bwip-js passaria calada.
    console.error('[carta-pdf] código de barras falhou:', err instanceof Error ? err.name : 'erro desconhecido')
    return null
  })
  if (!png) return
  doc.rect(x, y, largura, altura).stroke()
  // Estica até a moldura: o PNG sai com altura de poucos pontos e as barras são só listras.
  doc.image(png, x + 8, y + 6, { width: largura - 16, height: altura - 12 })
}

async function blocoDaNota(doc: Doc, gerarBarras: GeradorDeBarras, y: number, nota: CartaPdf['nota']): Promise<number> {
  const larguraBarras = 150
  const larguraQuadros = larguraUtil(doc) - larguraBarras
  const l1 = fileira(doc, y, [
    { rotulo: 'MODELO', valor: nota.modelo, peso: 1 },
    { rotulo: 'SÉRIE', valor: nota.serie, peso: 1 },
    { rotulo: 'NÚMERO', valor: nota.numero, peso: 1.6 },
    { rotulo: 'MÊS / ANO DA EMISSÃO', valor: nota.mesAno, peso: 1.8 },
  ], larguraQuadros)
  const fim = fileira(doc, l1, [{ rotulo: 'CHAVE DE ACESSO', valor: nota.chave, peso: 1 }], larguraQuadros)
  if (nota.chaveDigitos) await codigoDeBarras(doc, gerarBarras, nota.chaveDigitos, MARGEM + larguraQuadros, y, larguraBarras, fim - y)
  return fim
}

function blocoDoEvento(doc: Doc, y: number, e: CartaPdf['evento']): number {
  const l1 = fileira(doc, y, [
    { rotulo: 'ÓRGÃO', valor: e.orgao, peso: 1 },
    { rotulo: 'AMBIENTE', valor: e.ambiente, peso: 4 },
    { rotulo: 'DATA / HORA DO EVENTO', valor: e.dataEvento, peso: 2 },
  ])
  const l2 = fileira(doc, l1, [
    { rotulo: 'EVENTO', valor: e.evento, peso: 1 },
    { rotulo: 'DESCRIÇÃO DO EVENTO', valor: e.descricao, peso: 3 },
    { rotulo: 'SEQUÊNCIA DO EVENTO', valor: e.sequencia, peso: 2 },
    { rotulo: 'VERSÃO DO EVENTO', valor: e.versao, peso: 1.5 },
  ])
  return fileira(doc, l2, [
    { rotulo: 'STATUS', valor: e.status, peso: 3.5 },
    { rotulo: 'PROTOCOLO', valor: e.protocolo, peso: 1.8 },
    { rotulo: 'DATA / HORA DO REGISTRO', valor: e.registro, peso: 1.8 },
  ])
}

export async function gerarCartaPdf(carta: CartaPdf, gerarBarras: GeradorDeBarras = barrasCode128): Promise<Buffer> {
  // Margem zero: a posição é calculada à mão e uma segunda página nunca pode nascer sozinha.
  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: 'Carta de correção eletrônica' } })
  const partes: Buffer[] = []
  const pronto = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (p: Buffer) => partes.push(p))
    doc.on('end', () => resolve(Buffer.concat(partes)))
    doc.on('error', reject)
  })
  try {
    doc.lineWidth(0.6)
    let y = cabecalho(doc)
    y = (await blocoDaNota(doc, gerarBarras, titulo(doc, y, 'NOTA FISCAL ELETRÔNICA'), carta.nota)) + ESPACO
    y = blocoDoEvento(doc, titulo(doc, y, 'CARTA DE CORREÇÃO ELETRÔNICA'), carta.evento) + ESPACO
    y = blocoDaParte(doc, titulo(doc, y, 'EMITENTE'), carta.emitente) + ESPACO
    y = blocoDaParte(doc, titulo(doc, y, 'DESTINATÁRIO / REMETENTE'), carta.destinatario) + ESPACO
    y = quadroDeTexto(doc, titulo(doc, y, 'CONDIÇÕES DE USO'), carta.condicoes, 8) + ESPACO
    quadroDeTexto(doc, titulo(doc, y, 'CORREÇÃO'), carta.correcao, 9)
    doc.font(FONTE).fontSize(7).text(carta.rodape, MARGEM, doc.page.height - MARGEM, { width: larguraUtil(doc), align: 'right', lineBreak: false })
  } finally {
    doc.end()
  }
  return pronto
}

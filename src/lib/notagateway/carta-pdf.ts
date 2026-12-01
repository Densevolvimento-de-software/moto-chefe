// Desenha o PDF da carta de correção (#396) no layout do modelo do Luis: uma página A4, em quadros
// com o rótulo pequeno em cima e o valor embaixo. Só preto no branco, sem paleta.
// Recebe os dados prontos de carta-pdf-dados.ts; não decide nada de negócio.
import PDFDocument from 'pdfkit'
import bwipjs from 'bwip-js/node'
import type { CartaPdf, Parte } from './carta-pdf-dados'

const MARGEM = 28
const LARGURA = 595.28 - 2 * MARGEM
const ALTURA_PAGINA = 841.89
const ALTURA_LINHA = 26
const ESPACO = 7
const FONTE = 'Helvetica'
const FONTE_NEGRITO = 'Helvetica-Bold'

type Doc = InstanceType<typeof PDFDocument>
type Quadro = { rotulo: string; valor: string; peso: number }

/** Quadro com o rótulo miúdo em cima e o valor embaixo. */
function quadro(doc: Doc, x: number, y: number, largura: number, altura: number, rotulo: string, valor: string) {
  doc.rect(x, y, largura, altura).stroke()
  doc.font(FONTE).fontSize(6).text(rotulo, x + 3, y + 3, { width: largura - 6, lineBreak: false })
  doc.font(FONTE).fontSize(9).text(valor, x + 6, y + 13, { width: largura - 12, height: altura - 14, lineBreak: false, ellipsis: true })
}

/** Uma fileira de quadros que juntos ocupam a largura toda, na proporção dos pesos. */
function fileira(doc: Doc, y: number, quadros: Quadro[]): number {
  const total = quadros.reduce((s, q) => s + q.peso, 0)
  quadros.reduce((x, q) => {
    const largura = (LARGURA * q.peso) / total
    quadro(doc, x, y, largura, ALTURA_LINHA, q.rotulo, q.valor)
    return x + largura
  }, MARGEM)
  return y + ALTURA_LINHA
}

function titulo(doc: Doc, y: number, texto: string): number {
  doc.font(FONTE_NEGRITO).fontSize(10).text(texto, MARGEM, y, { lineBreak: false })
  return y + 14
}

/** Quadro de texto corrido, com a altura que o texto pede. */
function quadroDeTexto(doc: Doc, y: number, texto: string, tamanho: number): number {
  doc.font(FONTE).fontSize(tamanho)
  const altura = Math.max(36, doc.heightOfString(texto, { width: LARGURA - 12 }) + 12)
  doc.rect(MARGEM, y, LARGURA, altura).stroke()
  doc.text(texto, MARGEM + 6, y + 6, { width: LARGURA - 12 })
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
  doc.rect(MARGEM, MARGEM, LARGURA, 62).stroke()
  doc.font(FONTE_NEGRITO).fontSize(14).text('CARTA DE CORREÇÃO ELETRÔNICA', MARGEM, MARGEM + 9, { width: LARGURA, align: 'center' })
  doc.font(FONTE).fontSize(9)
    .text('Não possui valor fiscal. Simples representação do evento indicado abaixo.', MARGEM, MARGEM + 30, { width: LARGURA, align: 'center' })
    .text('CONSULTE A AUTENTICIDADE NO SITE DA SEFAZ AUTORIZADORA.', MARGEM, MARGEM + 43, { width: LARGURA, align: 'center' })
  return MARGEM + 62 + ESPACO
}

/** Code 128 da chave (44 dígitos, vira o conjunto C sozinho), à direita do bloco da nota. */
async function codigoDeBarras(doc: Doc, chave: string, x: number, y: number, largura: number, altura: number) {
  const png = await bwipjs.toBuffer({ bcid: 'code128', text: chave, scale: 3, height: 12, includetext: false })
  doc.rect(x, y, largura, altura).stroke()
  // Estica até a moldura: o PNG sai com altura de poucos pontos e as barras são só listras.
  doc.image(png, x + 8, y + 6, { width: largura - 16, height: altura - 12 })
}

async function blocoDaNota(doc: Doc, y: number, nota: CartaPdf['nota']): Promise<number> {
  const larguraBarras = 150
  const larguraQuadros = LARGURA - larguraBarras
  const campos: Quadro[] = [
    { rotulo: 'MODELO', valor: nota.modelo, peso: 1 },
    { rotulo: 'SÉRIE', valor: nota.serie, peso: 1 },
    { rotulo: 'NÚMERO', valor: nota.numero, peso: 1.6 },
    { rotulo: 'MÊS / ANO DA EMISSÃO', valor: nota.mesAno, peso: 1.8 },
  ]
  const soma = campos.reduce((s, c) => s + c.peso, 0)
  campos.reduce((x, c) => {
    const largura = (larguraQuadros * c.peso) / soma
    quadro(doc, x, y, largura, ALTURA_LINHA, c.rotulo, c.valor)
    return x + largura
  }, MARGEM)
  quadro(doc, MARGEM, y + ALTURA_LINHA, larguraQuadros, ALTURA_LINHA, 'CHAVE DE ACESSO', nota.chave)
  if (nota.chaveDigitos) await codigoDeBarras(doc, nota.chaveDigitos, MARGEM + larguraQuadros, y, larguraBarras, 2 * ALTURA_LINHA)
  return y + 2 * ALTURA_LINHA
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

export async function gerarCartaPdf(carta: CartaPdf): Promise<Buffer> {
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
    y = (await blocoDaNota(doc, titulo(doc, y, 'NOTA FISCAL ELETRÔNICA'), carta.nota)) + ESPACO
    y = blocoDoEvento(doc, titulo(doc, y, 'CARTA DE CORREÇÃO ELETRÔNICA'), carta.evento) + ESPACO
    y = blocoDaParte(doc, titulo(doc, y, 'EMITENTE'), carta.emitente) + ESPACO
    y = blocoDaParte(doc, titulo(doc, y, 'DESTINATÁRIO / REMETENTE'), carta.destinatario) + ESPACO
    y = quadroDeTexto(doc, titulo(doc, y, 'CONDIÇÕES DE USO'), carta.condicoes, 8) + ESPACO
    quadroDeTexto(doc, titulo(doc, y, 'CORREÇÃO'), carta.correcao, 9)
    doc.font(FONTE).fontSize(7).text(carta.rodape, MARGEM, ALTURA_PAGINA - MARGEM, { width: LARGURA, align: 'right', lineBreak: false })
  } finally {
    doc.end()
  }
  return pronto
}

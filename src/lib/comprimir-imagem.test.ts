// Compressão de foto antes do envio: a conta das dimensões, o nome .jpg e os caminhos de volta ao original.
// O canvas do navegador é simulado aqui (o node não tem); a fronteira simulada é só createImageBitmap/document.
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { comprimirImagem, dimensoesReduzidas, LADO_MAXIMO_IMAGEM, nomeJpg, QUALIDADE_JPEG } from './comprimir-imagem'

const g = globalThis as Record<string, unknown>
afterEach(() => { delete g.createImageBitmap; delete g.document })

const foto = (tamanho: number, tipo = 'image/png', nome = 'print.png') => new File([new Uint8Array(tamanho)], nome, { type: tipo })

/** Canvas simulado: registra o desenho e devolve um blob do tamanho pedido (ou null). */
function simularCanvas(opcoes: { largura: number; altura: number; tamanhoSaida: number | null; falharBitmap?: boolean }) {
  const registro: { canvas?: { width: number; height: number }; desenho?: unknown[]; toBlob?: unknown[]; fechado: boolean } = { fechado: false }
  g.createImageBitmap = async () => {
    if (opcoes.falharBitmap) throw new Error('imagem corrompida')
    return { width: opcoes.largura, height: opcoes.altura, close: () => { registro.fechado = true } }
  }
  g.document = {
    createElement: () => {
      const canvas = {
        width: 0, height: 0,
        getContext: () => ({ fillStyle: '', fillRect: () => {}, drawImage: (...a: unknown[]) => { registro.desenho = a.slice(1) } }),
        toBlob: (cb: (b: Blob | null) => void, tipo: string, qualidade: number) => {
          registro.toBlob = [tipo, qualidade]
          cb(opcoes.tamanhoSaida === null ? null : new Blob([new Uint8Array(opcoes.tamanhoSaida)]))
        },
      }
      registro.canvas = canvas
      return canvas
    },
  }
  return registro
}

test('dimensoesReduzidas: lado maior vai a 1600 mantendo a proporção; menor não cresce', () => {
  assert.equal(LADO_MAXIMO_IMAGEM, 1600)
  assert.deepEqual(dimensoesReduzidas(4000, 3000), { largura: 1600, altura: 1200 })
  assert.deepEqual(dimensoesReduzidas(3000, 4000), { largura: 1200, altura: 1600 })
  assert.deepEqual(dimensoesReduzidas(1600, 900), { largura: 1600, altura: 900 })
  assert.deepEqual(dimensoesReduzidas(800, 600), { largura: 800, altura: 600 })
  assert.deepEqual(dimensoesReduzidas(10000, 3), { largura: 1600, altura: 1 })
  assert.deepEqual(dimensoesReduzidas(0, 0), { largura: 0, altura: 0 })
})

test('nomeJpg: troca só a última extensão', () => {
  assert.equal(nomeJpg('foto.recibo.PNG'), 'foto.recibo.jpg')
  assert.equal(nomeJpg('sem-extensao'), 'sem-extensao.jpg')
  assert.equal(nomeJpg('.png'), 'comprovante.jpg')
})

test('PDF passa intacto, mesmo com canvas', async () => {
  simularCanvas({ largura: 4000, altura: 3000, tamanhoSaida: 10 })
  const pdf = foto(5000, 'application/pdf', 'nota.pdf')
  assert.equal(await comprimirImagem(pdf), pdf)
})

test('sem canvas (node, jsdom): devolve o original', async () => {
  const png = foto(5000)
  assert.equal(await comprimirImagem(png), png)
})

test('foto grande: reduz para 1600px, JPEG 0,8, nome .jpg', async () => {
  const registro = simularCanvas({ largura: 4000, altura: 3000, tamanhoSaida: 1000 })
  const original = foto(5000, 'image/webp', 'pix.webp')
  const saida = await comprimirImagem(original)
  assert.notEqual(saida, original)
  assert.equal(saida.name, 'pix.jpg')
  assert.equal(saida.type, 'image/jpeg')
  assert.equal(saida.size, 1000)
  assert.deepEqual({ w: registro.canvas?.width, h: registro.canvas?.height }, { w: 1600, h: 1200 })
  assert.deepEqual(registro.desenho, [0, 0, 1600, 1200])
  assert.deepEqual(registro.toBlob, ['image/jpeg', QUALIDADE_JPEG])
  assert.equal(registro.fechado, true)
})

test('resultado maior ou igual ao original: fica o original', async () => {
  simularCanvas({ largura: 800, altura: 600, tamanhoSaida: 5000 })
  const original = foto(5000, 'image/jpeg', 'a.jpg')
  assert.equal(await comprimirImagem(original), original)
})

test('falha ao ler a imagem ou toBlob sem resultado: fica o original', async () => {
  simularCanvas({ largura: 800, altura: 600, tamanhoSaida: 10, falharBitmap: true })
  const a = foto(5000)
  assert.equal(await comprimirImagem(a), a)
  simularCanvas({ largura: 800, altura: 600, tamanhoSaida: null })
  const b = foto(5000)
  assert.equal(await comprimirImagem(b), b)
})

// Campo dos comprovantes do sinal da demanda: acumula os arquivos escolhidos, deixa remover cada um e mostra a
// recusa de recusaDosComprovantesSinal com a lista não vazia.
import test, { after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'
import { textoDaTela } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

const pdf = (nome: string, tamanho = 1000) => new File([new Uint8Array(tamanho)], nome, { type: 'application/pdf' })

async function montar(inicial: File[] = []) {
  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ComprovantesSinalCampo } = await import('./comprovantes-sinal-campo')
  const estado = { arquivos: inicial }
  function Harness() {
    const [arquivos, setArquivos] = React.useState<File[]>(inicial)
    estado.arquivos = arquivos
    return React.createElement(ComprovantesSinalCampo, { arquivos, onChange: setArquivos })
  }
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(React.createElement(Harness)) })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))

  const escolher = async (arquivos: File[]) => {
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    assert.ok(input, 'campo de arquivo')
    Object.defineProperty(input, 'files', { value: arquivos, configurable: true })
    await act(async () => { input.dispatchEvent(new window.Event('change', { bubbles: true })) })
  }
  return { estado, escolher, container }
}

test('campo aceita vários arquivos de foto ou PDF e mostra a dica', async () => {
  const { container } = await montar()
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  assert.ok(input)
  assert.equal(input.multiple, true)
  assert.equal(input.accept, 'image/jpeg,image/png,image/webp,application/pdf')
  assert.match(textoDaTela(), /1 a 5 arquivos: foto ou PDF do comprovante \(no dinheiro, o recibo assinado\)/)
  // Lista vazia: sem a recusa "Anexe o comprovante..." gritando antes de o usuário mexer.
  assert.doesNotMatch(textoDaTela(), /Anexe o comprovante/)
})

test('escolher duas vezes acumula; remover tira só aquele', async () => {
  const { estado, escolher, container } = await montar()
  await escolher([pdf('a.pdf')])
  await escolher([pdf('b.pdf'), pdf('c.pdf')])
  assert.deepEqual(estado.arquivos.map(a => a.name), ['a.pdf', 'b.pdf', 'c.pdf'])
  assert.match(textoDaTela(), /b\.pdf/)

  const remover = container.querySelector('button[aria-label="Remover b.pdf"]')
  await clicar(remover)
  assert.deepEqual(estado.arquivos.map(a => a.name), ['a.pdf', 'c.pdf'])
})

test('mais de 5 arquivos mostra a recusa', async () => {
  const { escolher } = await montar()
  await escolher([1, 2, 3, 4, 5, 6].map(n => pdf(`${n}.pdf`)))
  assert.match(textoDaTela(), /Máximo de 5 comprovantes/)
})

test('arquivo de tipo não aceito mostra a recusa do arquivo', async () => {
  const { escolher } = await montar()
  await escolher([new File(['x'], 'nota.txt', { type: 'text/plain' })])
  assert.match(textoDaTela(), /nota\.txt/)
  assert.match(textoDaTela(), /Formato não suportado/)
})

test('foto escolhida sem canvas (jsdom): entra o original, sem compressão', async () => {
  const { estado, escolher } = await montar()
  const png = new File([new Uint8Array(2000)], 'pix.png', { type: 'image/png' })
  await escolher([png])
  assert.equal(estado.arquivos.length, 1)
  assert.equal(estado.arquivos[0], png)
})

test('enquanto comprime: campo e remover travados; ao terminar, a foto entra e o campo destrava', async () => {
  const { act } = await import('react')
  const g = globalThis as Record<string, unknown>
  let soltar: (e: Error) => void = () => {}
  // A leitura da foto fica pendente; quando falha, a compressão devolve o original.
  g.createImageBitmap = () => new Promise((_, rejeitar) => { soltar = rejeitar })
  try {
    const { estado, escolher, container } = await montar([pdf('a.pdf')])
    const png = new File([new Uint8Array(2000)], 'pix.png', { type: 'image/png' })
    await escolher([png])
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    assert.equal(input.disabled, true)
    assert.equal((container.querySelector('button[aria-label="Remover a.pdf"]') as HTMLButtonElement).disabled, true)
    assert.match(textoDaTela(), /Preparando as fotos/)
    assert.deepEqual(estado.arquivos.map(a => a.name), ['a.pdf'])

    await act(async () => { soltar(new Error('imagem corrompida')) })
    assert.deepEqual(estado.arquivos.map(a => a.name), ['a.pdf', 'pix.png'])
    assert.equal(input.disabled, false)
    assert.doesNotMatch(textoDaTela(), /Preparando as fotos/)
  } finally {
    delete g.createImageBitmap
  }
})

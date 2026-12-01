// ConfirmarDialogo: o botão que confirma é vermelho por padrão (tira dado) e pode ser o primário (liga algo); durante o
// envio mostra o texto de "enviando" no lugar do rótulo e trava os dois botões.

import test, { after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { botao, montarDialogo } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const montados: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

async function montar(extra: Record<string, unknown> = {}) {
  const { ConfirmarDialogo } = await import('./confirmar-dialogo')
  const props = { titulo: 'Titulo', texto: 'Texto', rotuloEnviar: 'Confirmar', ocupado: false, onCancelar: () => {}, onConfirmar: () => {}, ...extra }
  const m = await montarDialogo(ConfirmarDialogo as never, props as never)
  montados.push(m.desmontar)
}

test('sem variante, o botão que confirma é o vermelho de sempre', async () => {
  await montar()
  const classes = botao('Confirmar')?.className ?? ''
  assert.ok(classes.includes('text-destructive'))
  assert.equal(classes.includes('bg-primary'), false)
})

test('com variante "default", o botão que confirma é o primário', async () => {
  await montar({ variante: 'default' })
  const classes = botao('Confirmar')?.className ?? ''
  assert.ok(classes.includes('bg-primary'))
  assert.equal(classes.includes('text-destructive'), false)
})

test('ocupado com texto de envio: mostra "Ligando" no lugar do rótulo e trava os dois botões', async () => {
  await montar({ ocupado: true, rotuloEnviando: 'Ligando', variante: 'default' })
  assert.equal(botao('Confirmar'), undefined)
  assert.equal(botao('Ligando')?.disabled, true)
  assert.equal(botao('Cancelar')?.disabled, true)
})

test('ocupado sem texto de envio: o rótulo continua, como nas telas que já usam', async () => {
  await montar({ ocupado: true })
  assert.equal(botao('Confirmar')?.disabled, true)
})

// Janela de impressão (usada pelo simulador e pelo orçamento de peças): o que sai no papel.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { capturarImpressao } from '@/test/impressao-em-tela'
import { abrirImpressao } from './abrir-impressao'

const { dom, desmontar } = montarDom()
after(desmontar)
const impressao = capturarImpressao(dom)

const folha = '<html><head><style>body{color:var(--foreground)}</style></head><body><p>oi</p></body></html>'

test('por padrão só abre a janela: a pessoa imprime pelo navegador, como no simulador', async () => {
  abrirImpressao(folha)
  assert.equal(impressao.janelas.length, 1)
  assert.doesNotMatch(await impressao.papel(), /window\.print/)
})

test('imprimirSozinho põe o pedido de impressão dentro do papel', async () => {
  abrirImpressao(folha, { imprimirSozinho: true })
  assert.equal(impressao.janelas.length, 1)
  const papel = await impressao.papel()
  assert.match(papel, /<script>[^<]*window\.print\(\)[^<]*<\/script><\/body>/)
  assert.match(papel, /<p>oi<\/p>/)
})

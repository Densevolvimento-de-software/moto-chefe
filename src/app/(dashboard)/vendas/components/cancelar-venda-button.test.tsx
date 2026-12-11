// Diálogo do Cancelar venda com a NF de devolução Autorizada (#713): a linha da devolução, o aviso do Bling e a trava com a orientação.
// As actions são a fronteira de fora (servidor); o diálogo e o botão rodam de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { botao, clicar, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { DevolucaoLiberada } from '../nfe-propria-actions'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Conferencia = { ok: true; trava: string | null; devolucaoQueLibera: DevolucaoLiberada | null } | { ok: false; error: string }
const LIVRE: Conferencia = { ok: true, trava: null, devolucaoQueLibera: null }
const DEVOLVIDA = { notaNumero: '1234', devolucaoNumero: '1250' }
const ORIENTACAO_EM_ANDAMENTO = 'A devolução da NF 1234 está em andamento. Consulte a devolução; quando ela for autorizada, cancele a venda.'
const AVISO_BLING = 'precisa ser feito no Bling'
const LINHA_DEVOLVIDA = 'A NF 1234 foi devolvida pela NF 1250: a venda pode ser cancelada'

let conferencia: Conferencia = LIVRE
const travaAction = mock.fn(async (_vendaId: string): Promise<Conferencia> => conferencia)
const cancelarAction = mock.fn(async (_vendaId: string, _motivo: string) => ({ ok: true as const, cartao: 0, pix: 0, demandas: 0, valor: 0, documentosAssinados: 0 }))
const actionsMock = mock.module('../actions', { namedExports: { cancelarVendaCompletaAction: (id: string, motivo: string) => cancelarAction(id, motivo) } })
const nfeMock = mock.module('../nfe-propria-actions', { namedExports: { travaDoCancelamentoDaVendaAction: (id: string) => travaAction(id) } })
const sonnerMock = mock.module('sonner', { namedExports: { toast: { error: () => {}, success: () => {} } } })
after(() => { actionsMock.restore(); nfeMock.restore(); sonnerMock.restore() })

const desmontagens: (() => Promise<void>)[] = []
afterEach(async () => {
  conferencia = LIVRE
  travaAction.mock.resetCalls()
  cancelarAction.mock.resetCalls()
  for (const desmontar of desmontagens.splice(0)) await desmontar()
})

async function abrir(notaFiscalSaida: string | null) {
  const { CancelarVendaButton } = await import('./cancelar-venda-button')
  const tela = await montarDialogo(CancelarVendaButton, { vendaId: 'venda-1', descricao: 'Venda #1', notaFiscalSaida })
  desmontagens.push(tela.desmontar)
  await tela.act(async () => { clicar(document.querySelector('button[title="Cancelar Venda"]')); await esperar(50) })
  return tela
}

test('devolução Autorizada libera: a linha da devolução aparece, sem o aviso do Bling para a NF do MOVA, e o botão envia o cancelamento com o motivo', async () => {
  conferencia = { ok: true, trava: null, devolucaoQueLibera: DEVOLVIDA }
  const tela = await abrir('1234')

  assert.ok(textoDaTela().includes(LINHA_DEVOLVIDA))
  assert.equal(textoDaTela().includes(AVISO_BLING), false)
  await tela.preencher('motivo-cancelamento', 'Cliente devolveu a moto')
  await tela.act(async () => { clicar(botao('Cancelar venda')); await esperar(50) })
  assert.deepEqual(cancelarAction.mock.calls.map(c => c.arguments), [['venda-1', 'Cliente devolveu a moto']])
})

test('devolução Autorizada com NF do Bling na venda: a linha da devolução e o aviso do Bling aparecem juntos', async () => {
  conferencia = { ok: true, trava: null, devolucaoQueLibera: DEVOLVIDA }
  await abrir('9999')

  assert.ok(textoDaTela().includes(LINHA_DEVOLVIDA))
  assert.ok(textoDaTela().includes(AVISO_BLING))
})

test('devolução em andamento: a orientação aparece no lugar do botão Cancelar venda', async () => {
  conferencia = { ok: true, trava: ORIENTACAO_EM_ANDAMENTO, devolucaoQueLibera: null }
  await abrir('1234')

  assert.ok(textoDaTela().includes(ORIENTACAO_EM_ANDAMENTO))
  assert.equal(botao('Cancelar venda'), undefined)
  assert.ok(botao('Fechar'))
})

test('sem devolução liberada, a NF do Bling segue com o aviso de sempre e sem a linha da devolução', async () => {
  conferencia = LIVRE
  await abrir('9999')

  assert.ok(textoDaTela().includes(AVISO_BLING))
  assert.equal(textoDaTela().includes('foi devolvida pela NF'), false)
})

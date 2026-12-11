// Diálogo do Cancelar venda com a NF de devolução Autorizada (#713): a linha da devolução, o aviso do Bling e a trava com a orientação.
// As actions são a fronteira de fora (servidor); o diálogo e o botão rodam de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { botao, clicar, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { DevolucaoLiberada } from '../nfe-propria-actions'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Conferencia = { ok: true; trava: string | null; devolucaoQueLibera: DevolucaoLiberada | null; nfDoBling: boolean } | { ok: false; error: string }
const LIVRE: Conferencia = { ok: true, trava: null, devolucaoQueLibera: null, nfDoBling: false }
const DEVOLVIDA = { notaNumero: '1234', devolucaoNumero: '1250' }
const TRAVA_DO_PAPEL = 'Esta venda tem NF registrada (nº 1234). Cancelar venda com nota fiscal fica com os administradores; fale com o Cesar.'
const ORIENTACAO_EM_ANDAMENTO = 'A devolução da NF 1234 está em andamento. Consulte a devolução; quando ela for autorizada, cancele a venda.'
const ORIENTACAO_DA_NF = 'A NF 1234 está autorizada na SEFAZ. Cancele a NF antes'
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
  conferencia = { ok: true, trava: null, devolucaoQueLibera: DEVOLVIDA, nfDoBling: false }
  const tela = await abrir('1234')

  assert.ok(textoDaTela().includes(LINHA_DEVOLVIDA))
  assert.equal(textoDaTela().includes(AVISO_BLING), false)
  await tela.preencher('motivo-cancelamento', 'Cliente devolveu a moto')
  await tela.act(async () => { clicar(botao('Cancelar venda')); await esperar(50) })
  assert.deepEqual(cancelarAction.mock.calls.map(c => c.arguments), [['venda-1', 'Cliente devolveu a moto']])
})

test('NF do Bling com a conferência sem devolução liberada: a tela não mostra a linha da devolução, e mostra o aviso do Bling (#746)', async () => {
  conferencia = { ok: true, trava: null, devolucaoQueLibera: null, nfDoBling: true }
  await abrir('9999')

  assert.equal(textoDaTela().includes(LINHA_DEVOLVIDA), false)
  assert.ok(textoDaTela().includes(AVISO_BLING))
})

test('devolução em andamento: a orientação aparece no lugar do botão Cancelar venda', async () => {
  conferencia = { ok: true, trava: ORIENTACAO_EM_ANDAMENTO, devolucaoQueLibera: null, nfDoBling: false }
  await abrir('1234')

  assert.ok(textoDaTela().includes(ORIENTACAO_EM_ANDAMENTO))
  assert.equal(botao('Cancelar venda'), undefined)
  assert.ok(botao('Fechar'))
})

test('sem devolução liberada, a NF do Bling segue com o aviso de sempre e sem a linha da devolução', async () => {
  conferencia = { ...LIVRE, nfDoBling: true }
  await abrir('9999')

  assert.ok(textoDaTela().includes(AVISO_BLING))
  assert.equal(textoDaTela().includes('foi devolvida pela NF'), false)
})

test('NF do Bling com a trava do papel: a trava e o aviso do Bling aparecem juntos, sem botão Cancelar venda (#746)', async () => {
  conferencia = { ok: true, trava: TRAVA_DO_PAPEL, devolucaoQueLibera: null, nfDoBling: true }
  await abrir('1234')

  assert.ok(textoDaTela().includes(TRAVA_DO_PAPEL))
  assert.ok(textoDaTela().includes(AVISO_BLING))
  assert.equal(botao('Cancelar venda'), undefined)
  assert.ok(botao('Fechar'))
})

test('estado misto (rascunho do Bling com NF do MOVA viva sem devolução): com nfDoBling falso, que o servidor manda, a tela mostra a orientação da NF sem o aviso do Bling (#746)', async () => {
  conferencia = { ok: true, trava: ORIENTACAO_DA_NF, devolucaoQueLibera: null, nfDoBling: false }
  await abrir('1234')

  assert.ok(textoDaTela().includes(ORIENTACAO_DA_NF))
  assert.equal(textoDaTela().includes(AVISO_BLING), false)
})

test('conferência com nfDoBling falso: a tela livre não mostra o aviso, mesmo com o número da NF na venda (#746)', async () => {
  conferencia = LIVRE
  await abrir('1234')

  assert.equal(textoDaTela().includes(AVISO_BLING), false)
  assert.ok(botao('Cancelar venda'))
})

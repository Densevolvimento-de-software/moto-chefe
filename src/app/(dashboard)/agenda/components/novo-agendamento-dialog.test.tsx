// Novo agendamento e a loja enviada (#1080): quem é preso à loja manda a da última página desenhada; quem escolhe manda a do seletor;
// a recusa do servidor aparece como aviso, sem anunciar sucesso, com o diálogo aberto e o digitado no lugar. A action e o aviso são a
// fronteira de fora.
import { act } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar, escolher } from '@/test/eventos-dom'
import { botao, dialogoAberto, esperar, montarDialogo, seletorDe } from '@/test/dialogo-em-tela'
import { campoPorPlaceholder } from '@/test/sinal-em-tela'
import { FRASE_TELA_DE_OUTRA_LOJA } from '@/lib/loja-do-lancamento'

const { desmontar: desmontarDom } = montarDom()

type Resposta = { ok: true; dados: { id: string } } | { ok: false; erro: string }
const ACEITA: Resposta = { ok: true, dados: { id: 'a-1' } }
let resposta: Resposta = ACEITA
const enviados: { lojaId: string }[] = []
const avisos: { tipo: 'erro' | 'sucesso'; texto: string }[] = []
const mocks = [
  mock.module('../actions', { namedExports: { criarAgendamentoAction: async (input: { lojaId: string }) => { enviados.push(input); return resposta } } }),
  mock.module('sonner', { namedExports: { toast: {
    error: (texto: string) => { avisos.push({ tipo: 'erro', texto }) },
    success: (texto: string) => { avisos.push({ tipo: 'sucesso', texto }) },
  } } }),
]
after(() => { for (const m of mocks) m.restore(); desmontarDom() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
  resposta = ACEITA
  enviados.length = 0
  avisos.length = 0
})

const LOJAS = [{ id: 'l-1', nome: 'Loja Um' }, { id: 'l-2', nome: 'Loja Dois' }]

/** Monta a tela desenhada para a `l-1`, abre o diálogo e devolve como redesenhá-la. */
async function montar(papel: string) {
  const { NovoAgendamentoDialog } = await import('./novo-agendamento-dialog')
  const props = { mecanicos: [], lojas: LOJAS, papel, lojaIdUsuario: 'l-1' }
  const t = await montarDialogo(NovoAgendamentoDialog, props)
  montados.push(t.desmontar)
  await clicar(botao('Novo agendamento'))
  return { redesenharNaLoja: (lojaIdUsuario: string) => t.redesenhar({ ...props, lojaIdUsuario }) }
}

async function preencher() {
  await digitar(campoPorPlaceholder('Nome completo'), 'Cliente sintético')
  await digitar(campoPorPlaceholder('(35) 99999-9999'), '35999991080')
  await escolher(seletorDe('Tipo de serviço'), 'Freios')
}

async function enviar() {
  await clicar(botao('Agendar'))
  await act(async () => { await esperar(20) })
}

test('recusa do servidor: mostra a frase, não anuncia sucesso, o diálogo segue aberto e o digitado fica', async () => {
  await montar('aux_adm')
  await preencher()
  resposta = { ok: false, erro: FRASE_TELA_DE_OUTRA_LOJA }
  await enviar()
  assert.deepEqual(avisos, [{ tipo: 'erro', texto: FRASE_TELA_DE_OUTRA_LOJA }])
  assert.equal(dialogoAberto(), true)
  assert.equal(campoPorPlaceholder('Nome completo').value, 'Cliente sintético')
  assert.equal(seletorDe('Tipo de serviço').value, 'Freios')
})

test('aux_adm com a tela redesenhada em outra loja envia a loja nova', async () => {
  const t = await montar('aux_adm')
  await t.redesenharNaLoja('l-2')
  await preencher()
  await enviar()
  assert.deepEqual(enviados.map(e => e.lojaId), ['l-2'])
})

test('admin_socio envia a loja escolhida no seletor', async () => {
  await montar('admin_socio')
  await escolher(seletorDe('Loja'), 'l-2')
  await preencher()
  await enviar()
  assert.deepEqual(enviados.map(e => e.lojaId), ['l-2'])
})

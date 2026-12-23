// Nova OS e a loja enviada (#1080): quem é preso à loja manda a da última página desenhada; quem escolhe manda a do seletor; a recusa
// do servidor aparece como aviso, sem anunciar sucesso, com o diálogo aberto e o digitado no lugar. As actions e o aviso são a
// fronteira de fora.
import { act } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar, digitarTexto, escolher } from '@/test/eventos-dom'
import { botao, dialogoAberto, esperar, montarDialogo, seletorDe, textoDaTela } from '@/test/dialogo-em-tela'
import { campoPorPlaceholder } from '@/test/sinal-em-tela'
import { FRASE_TELA_DE_OUTRA_LOJA } from '@/lib/loja-do-lancamento'

const { desmontar: desmontarDom } = montarDom()

const VEICULO = { fonte: 'estoque', motoId: 'm-1', chassi: 'ABC123', marca: 'Marca', modelo: 'X1' }
type Resposta = { ok: true; dados: undefined } | { ok: false; erro: string }
const ACEITA: Resposta = { ok: true, dados: undefined }
let resposta: Resposta = ACEITA
const enviados: { lojaId: string }[] = []
const avisos: { tipo: 'erro' | 'sucesso'; texto: string }[] = []
const mocks = [
  mock.module('../actions', { namedExports: { abrirOSAction: async (input: { lojaId: string }) => { enviados.push(input); return resposta } } }),
  mock.module('../buscar-veiculo-action', { namedExports: {
    buscarVeiculoPorChassisAction: async () => [VEICULO],
    buscarClientePorCpfAction: async () => null, cadastrarVeiculoHistoricoAction: async () => VEICULO, buscarClienteDaOsAction: async () => null,
  } }),
  // O cadastro de cliente que a busca por CPF oferece importa as actions de clientes.
  mock.module('../../clientes/actions', { namedExports: { criarClienteAction: async () => null, atualizarClienteAction: async () => null } }),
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
  const { AbrirOSDialog } = await import('./abrir-os-dialog')
  const props = { mecanicos: [], lojas: LOJAS, papel, lojaIdUsuario: 'l-1' }
  const t = await montarDialogo(AbrirOSDialog, props)
  montados.push(t.desmontar)
  await clicar(botao('Nova OS'))
  return { redesenharNaLoja: (lojaIdUsuario: string) => t.redesenhar({ ...props, lojaIdUsuario }) }
}

async function preencher() {
  const chassi = campoPorPlaceholder('Digite parte do chassi (mín. 3 caracteres)…')
  await digitar(chassi, 'abc123')
  await clicar(chassi.parentElement!.querySelector('button'))
  await act(async () => { await esperar(20) })
  await digitarTexto(document.querySelector('textarea')!, 'freio rangendo')
}

async function enviar() {
  await clicar(botao('Abrir OS'))
  await act(async () => { await esperar(20) })
}

test('recusa do servidor: mostra a frase, não anuncia sucesso, o diálogo segue aberto e o digitado fica', async () => {
  await montar('aux_adm')
  await preencher()
  resposta = { ok: false, erro: FRASE_TELA_DE_OUTRA_LOJA }
  await enviar()
  assert.deepEqual(avisos, [{ tipo: 'erro', texto: FRASE_TELA_DE_OUTRA_LOJA }])
  assert.equal(dialogoAberto(), true)
  assert.equal(document.querySelector('textarea')!.value, 'freio rangendo')
  assert.ok(textoDaTela().includes('ABC123'))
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

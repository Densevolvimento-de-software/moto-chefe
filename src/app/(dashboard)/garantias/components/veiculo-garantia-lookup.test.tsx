// Cadastro de veículo na busca da garantia (#631): a recusa do servidor (a do CD, por exemplo) aparece como erro no formulário,
// que segue aberto, sem selecionar veículo; o cadastro aceito seleciona o veículo devolvido. Quem é preso à loja manda a loja da
// página (#1080). As actions são a fronteira de fora.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar, escolher } from '@/test/eventos-dom'
import { botao, esperar, textoDaTela } from '@/test/dialogo-em-tela'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const VEICULO = { motoId: 'm-1', chassi: 'ABC123', marca: 'Marca', modelo: 'Modelo', cor: 'PRETA', status: 'montada', lojaId: 'l-1', lojaNome: 'Loja Teste' }
type Cadastro = { ok: true; dados: typeof VEICULO } | { ok: false; erro: string }
let cadastro: Cadastro = { ok: true, dados: VEICULO }
const selecionados: (typeof VEICULO | null)[] = []
const enviados: { lojaId: string }[] = []
mock.module('../buscar-veiculo-action', { namedExports: {
  buscarVeiculoGarantiaAction: async () => [],
  cadastrarVeiculoGarantiaAction: async (input: { lojaId: string }) => { enviados.push(input); return cadastro },
} })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
  cadastro = { ok: true, dados: VEICULO }
  selecionados.length = 0
  enviados.length = 0
})

async function montar(isAdmin = false) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { VeiculoGarantiaLookup } = await import('./veiculo-garantia-lookup')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(VeiculoGarantiaLookup, {
      modelos: [{ id: 'mod-1', marca: 'Marca', modelo: 'Modelo' }], lojas: [{ id: 'l-1', nome: 'Loja Teste' }, { id: 'l-2', nome: 'Loja Dois' }],
      isAdmin, lojaUsuarioId: isAdmin ? null : 'l-1', lojaUsuarioNome: isAdmin ? null : 'Loja Teste', onVeiculoSelecionado: v => { selecionados.push(v) },
    }))
  })
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
}

const campo = (placeholder: string) => document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!

// Chassi sem resultado na busca, "Cadastrar este veículo" e o formulário preenchido, pronto para salvar.
async function abrirOCadastro() {
  await digitar(campo('Digite o chassi ou parte dele (mín. 3 caracteres)…'), 'abc123')
  await clicar(document.querySelector('button'))
  await esperar(50)
  await clicar([...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes('Cadastrar este veículo')))
  await escolher(document.querySelector<HTMLSelectElement>('select')!, 'mod-1')
  await digitar(campo('Cor *'), 'PRETA')
  await digitar(campo('Nota fiscal de entrada *'), '9001')
}

test('recusa do servidor aparece como erro no formulário, que segue aberto, sem selecionar veículo', async () => {
  await montar()
  await abrirOCadastro()
  cadastro = { ok: false, erro: FRASE_CD_SO_MOTO }
  await clicar(botao('Salvar veículo'))
  await esperar(50)
  assert.ok(textoDaTela().includes(FRASE_CD_SO_MOTO))
  assert.ok(botao('Salvar veículo'))
  assert.deepEqual(selecionados, [])
  assert.equal(campo('Cor *').value, 'PRETA')
  assert.equal(campo('Nota fiscal de entrada *').value, '9001')
})

test('quem é preso à loja envia a loja da página', async () => {
  await montar()
  await abrirOCadastro()
  await clicar(botao('Salvar veículo'))
  await esperar(50)
  assert.deepEqual(enviados.map(e => e.lojaId), ['l-1'])
})

test('quem escolhe a loja envia a do seletor', async () => {
  await montar(true)
  await abrirOCadastro()
  await escolher(document.querySelectorAll('select')[1], 'l-2')
  await clicar(botao('Salvar veículo'))
  await esperar(50)
  assert.deepEqual(enviados.map(e => e.lojaId), ['l-2'])
})

test('cadastro aceito seleciona o veículo devolvido e mostra o chassi dele', async () => {
  await montar()
  await abrirOCadastro()
  await clicar(botao('Salvar veículo'))
  await esperar(50)
  assert.deepEqual(selecionados, [VEICULO])
  assert.ok(textoDaTela().includes('ABC123'))
  assert.equal(botao('Salvar veículo'), undefined)
})

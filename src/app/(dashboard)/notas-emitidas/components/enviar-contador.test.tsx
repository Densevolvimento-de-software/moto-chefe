// Diálogo "Enviar ao contador" do grupo de 1 CNPJ (#402): segue como era depois do envio por CNPJ (#629). O pedido não leva `cnpjGrupoId`
// (a rota vale o único CNPJ do grupo). A rede (fetch) e o roteador são a fronteira de fora.
import { test, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { botao, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const roteador = { refresh: mock.fn() }
const mocks = [mock.module('next/navigation', { namedExports: { useRouter: () => roteador } })]
after(() => { for (const m of mocks) m.restore() })

const fetchOriginal = globalThis.fetch
const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  globalThis.fetch = fetchOriginal
  roteador.refresh.mock.resetCalls()
  for (const d of montados.splice(0)) await d()
})

const resumo = {
  grupo: 'Aurora', de: '2026-12-01', ate: '2026-12-16', periodo: '01/12/2026 a 16/12/2026', autorizadas: 41, canceladas: 2,
  tamanho: { texto: 'cerca de 1 MB', porLink: false }, emailSalvo: 'contador@escritorio.test', ultimoEnvio: '01/12/2026, para contador@escritorio.test, 38 notas',
}

async function abrir(o: Partial<typeof resumo> = {}) {
  const { EnviarContador } = await import('./enviar-contador')
  const t = await montarDialogo(EnviarContador, { resumo: { ...resumo, ...o } })
  montados.push(t.desmontar)
  await t.clique('Enviar ao contador')
  return t
}
function responder(status: number, corpo: unknown) {
  const pedidos: { url: string; corpo: unknown }[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    pedidos.push({ url, corpo: JSON.parse(String(init.body)) })
    return { ok: status < 400, json: async () => corpo }
  }) as unknown as typeof fetch
  return pedidos
}

test('o resumo, o e-mail salvo e o último envio aparecem como sempre, e o botão diz quantas notas vão', async () => {
  await abrir()
  const tela = textoDaTela()
  for (const frase of ['01/12/2026 a 16/12/2026', '41 autorizadas e 2 canceladas', 'cerca de 1 MB', '01/12/2026, para contador@escritorio.test, 38 notas', 'Fica salvo para o grupo Aurora.']) {
    assert.ok(tela.includes(frase), frase)
  }
  assert.equal((document.getElementById('email-contador') as HTMLInputElement).value, 'contador@escritorio.test')
  assert.ok(botao('Enviar 43 notas'))
})

test('enviar manda e-mail e período, sem cnpjGrupoId, mostra o resultado e atualiza a página', async () => {
  const pedidos = responder(200, { ok: true, modo: 'link', notas: 43, faltaram: 2 })
  const t = await abrir()
  await t.clique('Enviar 43 notas')
  assert.deepEqual(pedidos, [{ url: '/api/notas-emitidas/contador', corpo: { email: 'contador@escritorio.test', de: '2026-12-01', ate: '2026-12-16' } }])
  assert.match(textoDaTela(), /43 notas enviadas para contador@escritorio\.test, por link\. 2 arquivos não estavam disponíveis; a lista foi no zip\./)
  assert.equal(document.querySelector('[role="status"]')?.textContent?.startsWith('43 notas enviadas'), true)
  assert.equal(roteador.refresh.mock.callCount(), 1)
})

test('recusa da rota aparece como alerta, sem atualizar a página; sem e-mail ou sem nota o botão fica travado', async () => {
  responder(404, { error: 'Nenhuma nota autorizada ou cancelada de produção neste período.' })
  const t = await abrir()
  await t.clique('Enviar 43 notas')
  assert.equal(document.querySelector('[role="alert"]')?.textContent, 'Nenhuma nota autorizada ou cancelada de produção neste período.')
  assert.equal(roteador.refresh.mock.callCount(), 0)
  await t.preencher('email-contador', '')
  assert.equal((botao('Enviar 43 notas') as HTMLButtonElement).disabled, true)
  await t.desmontar()

  const semNota = await abrir({ autorizadas: 0, canceladas: 0 })
  assert.equal((botao('Nenhuma nota no período') as HTMLButtonElement).disabled, true)
  await semNota.desmontar()
})

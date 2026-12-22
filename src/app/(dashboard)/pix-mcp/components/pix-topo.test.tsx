// Barra do /pix-mcp (#126, #51 PR6-0): o que a sincronização manda, o aviso de cada resposta e o refresh no fim.
// A rede (fetch) e o roteador são a fronteira de fora; o resto roda de verdade.
import { test, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'

// O motivo técnico da falha fica no title do aviso (tooltip).
const tituloDoAviso = () => document.querySelector('p[title]')?.getAttribute('title') ?? null

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const roteador = { refresh: mock.fn(), replace: mock.fn(), push: mock.fn() }
const mocks = [mock.module('next/navigation', { namedExports: {
  useRouter: () => roteador, usePathname: () => '/pix-mcp', useSearchParams: () => new URLSearchParams(),
} })]
after(() => { for (const m of mocks) m.restore() })

const fetchOriginal = globalThis.fetch
const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  globalThis.fetch = fetchOriginal
  for (const f of Object.values(roteador)) f.mock.resetCalls()
  for (const d of montados.splice(0)) await d()
})

function responder(corpo: unknown) {
  const corpos: unknown[] = []
  // Rota diferente entra na lista com a URL, para a asserção sobre os corpos mostrar qual foi.
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    corpos.push(url === '/api/pix-mcp/sincronizar' ? JSON.parse(String(init.body)) : { rotaErrada: url })
    return { json: async () => corpo }
  }) as unknown as typeof fetch
  return corpos
}

async function montar(sincronizarAoAbrir: boolean, avisosDeContas: string[] = []) {
  const { PixTopo } = await import('./pix-topo')
  const t = await montarDialogo(PixTopo, {
    itens: [{ rotulo: 'Recebido', valor: 'R$ 10,00', nota: '' }, { rotulo: 'Sem vínculo', valor: '1', nota: '' }],
    from: '2026-11-01', to: '2026-11-19', hoje: '2026-11-19', min: '2026-09-15', rotuloSync: 'Atualizado agora', sincronizarAoAbrir, avisosDeContas,
  })
  montados.push(t.desmontar)
  await t.act(async () => { await new Promise(r => setTimeout(r, 20)) })
  return t
}

test('ao abrir sincroniza sem forçar e dá refresh, sem aviso', async () => {
  const corpos = responder({ ok: true, contasPuladas: [] })
  await montar(true)
  assert.deepEqual(corpos, [{ forcar: false }])
  assert.equal(roteador.refresh.mock.callCount(), 1)
  assert.doesNotMatch(textoDaTela(), /Não foi possível sincronizar/)
})

test('Atualizar agora força; falha do servidor, recusa da rota e conta pulada mostram o aviso de cada uma', async () => {
  const t = await montar(false)
  for (const [corpo, frase, detalhe] of [
    [{ ok: false, erro: 'erro ao sincronizar' }, /Não foi possível sincronizar agora/, 'erro ao sincronizar'],
    [{ error: 'Sem permissão' }, /Não foi possível sincronizar agora/, 'Sem permissão'],
    [{ ok: true, contasPuladas: ['Banco Ficticio'] }, /Conta não lida: Banco Ficticio/, null],
  ] as const) {
    const corpos = responder(corpo)
    await t.clique('Atualizar agora')
    assert.deepEqual(corpos, [{ forcar: true }])
    assert.match(textoDaTela(), frase)
    assert.equal(tituloDoAviso(), detalhe)
  }
  assert.equal(roteador.refresh.mock.callCount(), 3)
})

const AVISO_NOVA = 'Conta nova no Open Finance, ainda sem resposta: Banco Ficticio, final 1234. Os PIX dela não aparecem aqui.'
const AVISO_SUMIU = 'Conta do Open Finance que não veio mais: Banco Ficticio, final 5678. Os PIX dela pararam de chegar.'

test('os avisos de conta vêm do servidor, um por linha, na ordem que ele mandou, sem esperar nenhuma sincronização', async () => {
  await montar(false, [AVISO_NOVA, AVISO_SUMIU])
  const linhas = [...document.querySelectorAll('p')].map(p => p.textContent)
  assert.deepEqual(linhas.filter(l => l === AVISO_NOVA || l === AVISO_SUMIU), [AVISO_NOVA, AVISO_SUMIU])
  assert.equal(roteador.refresh.mock.callCount(), 0)
})

test('sem aviso de conta, nada de conta nova nem de conta que não veio mais aparece', async () => {
  await montar(false)
  assert.doesNotMatch(textoDaTela(), /Conta nova no Open Finance|não veio mais/)
})

test('"Conta não lida" (R10) e os avisos de conta ficam juntos, cada um com o seu texto, a conta não lida por último', async () => {
  const t = await montar(false, [AVISO_NOVA, AVISO_SUMIU])
  responder({ ok: true, contasPuladas: ['Banco Ficticio'] })
  await t.clique('Atualizar agora')
  const linhas = [...document.querySelectorAll('p')].map(p => p.textContent ?? '').filter(l => /^Conta (nova|do Open|não lida)/.test(l))
  assert.deepEqual(linhas, [AVISO_NOVA, AVISO_SUMIU, 'Conta não lida: Banco Ficticio. Os dados dela podem estar desatualizados.'])
  // O bloco é um só: as três linhas têm o mesmo pai.
  const pais = new Set([...document.querySelectorAll('p')].filter(p => /^Conta (nova|do Open|não lida)/.test(p.textContent ?? '')).map(p => p.parentElement))
  assert.equal(pais.size, 1)
})

// Lista de contas do Open Finance do grupo (#634, PR3a-2 B): quando lê, o que o servidor recebe, a frase de cada resposta e o que fica na tela
// quando a leitura falha. A rede (fetch) e o roteador são a fronteira de fora; o resto roda de verdade.
import { test, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ComponentProps } from 'react'
import { montarDom } from '@/test/montar-dom'
import { botao, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { LinhaDaTela } from '../linhas-da-lista'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const roteador = { refresh: mock.fn(), replace: mock.fn(), push: mock.fn() }
// A Server Action do Salvar é a fronteira de fora: aqui só a leitura e a troca da URL são provadas (o Salvar é de respostas-da-conta.test.tsx).
const mocks = [
  mock.module('next/navigation', { namedExports: { useRouter: () => roteador, usePathname: () => '/admin/grupos', useSearchParams: () => new URLSearchParams() } }),
  mock.module('../actions', { namedExports: { salvarRespostaAction: async () => ({ ok: true, dados: undefined }) } }),
]
after(() => { for (const m of mocks) m.restore() })

const fetchOriginal = globalThis.fetch
const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  globalThis.fetch = fetchOriginal
  for (const f of Object.values(roteador)) f.mock.resetCalls()
  for (const d of montados.splice(0)) await d()
})

const SEM_RESPOSTA = { despesa: null, desde: null, pix: null, custo: '0,00' }
const SEM_TRAVA = { despesa: null, pix: null }
const LINHAS: LinhaDaTela[] = [
  { id: '1', rotulo: 'Banco Alfa · Corrente · final 1234', sumiuEm: null, titular: 'Exemplo Motos Ltda', titularDetalhe: '11.222.333/0001-81',
    estado: 'nova_sem_resposta', semPerguntas: null, guardadas: null, soNao: null, travadas: SEM_TRAVA, resposta: SEM_RESPOSTA },
  { id: '2', rotulo: 'Banco Beta · Poupança · final 7744', sumiuEm: '05/12/2026', titular: 'Não informado', titularDetalhe: null,
    estado: 'sem_perguntas', semPerguntas: 'poupança fica fora', guardadas: null, soNao: null, travadas: SEM_TRAVA, resposta: SEM_RESPOSTA },
]

function responder(corpo: unknown) {
  const corpos: unknown[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    corpos.push(url === '/api/admin/open-finance' ? JSON.parse(String(init.body)) : { rotaErrada: url })
    return { json: async () => corpo }
  }) as unknown as typeof fetch
  return corpos
}

async function montar(props: Partial<ComponentProps<typeof import('./contas-do-grupo')['ContasDoGrupo']>> = {}) {
  const { ContasDoGrupo } = await import('./contas-do-grupo')
  const t = await montarDialogo(ContasDoGrupo, { grupoId: 'g1', temUrl: true, temIdsPix: false, convertido: true, marcaDaConversao: null, linhas: LINHAS, presentes: 1, ultimaLeitura: '16/12/2026 às 17h19', ...props })
  montados.push(t.desmontar)
  await t.act(async () => { await esperar(20) })
  return t
}
// Só o cartão da lista: o cartão da URL (url-do-grupo.test.tsx) tem o seu próprio alerta e status.
const alerta = () => document.querySelector('[aria-labelledby="titulo-lista"] [role="alert"]')?.textContent ?? ''
const status = () => document.querySelector('[aria-labelledby="titulo-lista"] [role="status"]')?.textContent ?? ''

test('ao abrir com URL lê uma vez, só com o id do grupo, e recarrega a lista', async () => {
  const corpos = responder({ ok: true, situacao: 'lida' })
  await montar()
  assert.deepEqual(corpos, [{ grupoId: 'g1' }])
  assert.equal(roteador.refresh.mock.callCount(), 1)
  assert.equal(alerta(), '')
})

test('sem URL não lê nada e não oferece "Ler de novo"', async () => {
  const corpos = responder({ ok: true, situacao: 'sem_url' })
  await montar({ temUrl: false, linhas: [] })
  assert.deepEqual(corpos, [])
  assert.equal(roteador.refresh.mock.callCount(), 0)
  // ok() e não equal(): o diff de um elemento do JSDOM numa asserção que falha leva minutos para ser impresso.
  assert.ok(!botao('Ler de novo'), 'sem URL não há botão')
})

test('leitura que falha mostra a frase da rota e a lista de antes continua, com a conta que sumiu riscada', async () => {
  responder({ ok: false, situacao: 'falhou', erro: 'Não deu para ler agora. A lista de antes continua.' })
  await montar()

  assert.equal(alerta(), 'Não deu para ler agora. A lista de antes continua.')
  const texto = textoDaTela()
  for (const parte of ['Contas do grupo (1)', 'Última leitura: 16/12/2026 às 17h19', 'Banco Alfa · Corrente · final 1234', 'Exemplo Motos Ltda', 'não veio na URL desde 05/12/2026']) {
    assert.ok(texto.includes(parte), parte)
  }
  assert.match(document.body.innerHTML, /<s[^>]*>Banco Beta · Poupança · final 7744<\/s>/)
})

test('URL sem conta e recusa da rota mostram a frase de cada uma; lida e descartada não mostram aviso e recarregam a lista', async () => {
  const t = await montar()
  const casos = [
    [{ ok: true, situacao: 'sem_contas', aviso: 'A URL respondeu, mas não trouxe nenhuma conta. Confira a conexão no mcp.ai.' }, 'A URL respondeu, mas não trouxe nenhuma conta. Confira a conexão no mcp.ai.'],
    [{ error: 'Acesso restrito ao Admin Geral' }, 'Acesso restrito ao Admin Geral'],
    [{ ok: true, situacao: 'descartada' }, ''],
    [{ ok: true, situacao: 'lida' }, ''],
  ] as const
  roteador.refresh.mock.resetCalls()
  for (const [corpo, frase] of casos) {
    responder(corpo)
    await t.clique('Ler de novo')
    assert.equal(alerta(), frase, JSON.stringify(corpo))
  }
  assert.equal(roteador.refresh.mock.callCount(), 4)
})

test('enquanto lê, mostra "Lendo as contas..." e trava o botão; ao terminar, o botão volta', async () => {
  let terminar: (corpo: unknown) => void = () => {}
  globalThis.fetch = (async () => new Promise(ok => { terminar = corpo => ok({ json: async () => corpo }) })) as unknown as typeof fetch
  const t = await montar()

  assert.equal(status(), 'Lendo as contas...')
  assert.equal((botao('Ler de novo') as HTMLButtonElement).disabled, true)
  await t.act(async () => { terminar({ ok: true, situacao: 'lida' }); await esperar(20) })
  assert.equal(status(), '')
  assert.equal((botao('Ler de novo') as HTMLButtonElement).disabled, false)
})

test('"Ler de novo" manda o pedido outra vez, sempre só com o id do grupo', async () => {
  const corpos = responder({ ok: true, situacao: 'lida' })
  const t = await montar()
  await t.clique('Ler de novo')
  assert.deepEqual(corpos, [{ grupoId: 'g1' }, { grupoId: 'g1' }])
})

test('sem URL a lista dá lugar à frase que manda colar a URL no campo de cima', async () => {
  responder({ ok: true, situacao: 'sem_url' })
  await montar({ temUrl: false, linhas: [] })
  assert.ok(textoDaTela().includes('Este grupo ainda não tem URL. Cole a URL acima para ver as contas.'))
})

test('enquanto lê a lista, "Salvar URL" fica travado; ao terminar, volta', async () => {
  let terminar: (corpo: unknown) => void = () => {}
  globalThis.fetch = (async () => new Promise(ok => { terminar = corpo => ok({ json: async () => corpo }) })) as unknown as typeof fetch
  const t = await montar()

  assert.equal((botao('Salvar URL') as HTMLButtonElement).disabled, true)
  await t.act(async () => { terminar({ ok: true, situacao: 'lida' }); await esperar(20) })
  assert.equal((botao('Salvar URL') as HTMLButtonElement).disabled, false)
})

test('enquanto a URL é testada, "Ler de novo" fica travado e a lista não diz que está lendo; o pedido leva o id do grupo e a URL', async () => {
  responder({ ok: true, situacao: 'lida' })
  const t = await montar()
  const corpos: unknown[] = []
  let terminar: (corpo: unknown) => void = () => {}
  globalThis.fetch = (async (_: string, init: RequestInit) => new Promise(ok => {
    corpos.push(JSON.parse(String(init.body)))
    terminar = corpo => ok({ json: async () => corpo })
  })) as unknown as typeof fetch

  await t.preencher('url-do-grupo', 'https://mcp.invalido.test/mcp/segredo-ficticio')
  await t.clique('Salvar URL')
  await t.clique('Trocar URL')

  assert.deepEqual(corpos, [{ grupoId: 'g1', url: 'https://mcp.invalido.test/mcp/segredo-ficticio' }])
  assert.equal((botao('Ler de novo') as HTMLButtonElement).disabled, true)
  assert.equal(status(), '')
  assert.ok(textoDaTela().includes('Testando a URL...'))
  await t.act(async () => { terminar({ ok: true, situacao: 'lida' }); await esperar(20) })
  assert.equal((botao('Ler de novo') as HTMLButtonElement).disabled, false)
  assert.ok(textoDaTela().includes('URL gravada. Contas atualizadas.'))
})

test('a frase de falha da leitura some do cartão da lista quando a troca da URL grava; troca que falha deixa a frase onde estava', async () => {
  const FALHA_DA_LISTA = 'Não deu para ler agora. A lista de antes continua.'
  const respostas: unknown[] = [
    { ok: false, situacao: 'falhou', erro: FALHA_DA_LISTA },
    { ok: false, situacao: 'falhou', erro: 'A URL não respondeu. Confira o endereço no mcp.ai. A URL anterior segue valendo.' },
    { ok: true, situacao: 'lida' },
  ]
  globalThis.fetch = (async () => ({ json: async () => respostas.shift() })) as unknown as typeof fetch
  const t = await montar()
  assert.equal(alerta(), FALHA_DA_LISTA)

  await t.preencher('url-do-grupo', 'https://mcp.invalido.test/mcp/segredo-ficticio')
  await t.clique('Salvar URL')
  await t.clique('Trocar URL', 30)
  assert.equal(alerta(), FALHA_DA_LISTA, 'a troca falhou: a lista segue como estava')

  await t.clique('Salvar URL')
  await t.clique('Trocar URL', 30)
  assert.ok(textoDaTela().includes('URL gravada. Contas atualizadas.'))
  assert.equal(alerta(), '', 'a troca gravou e a lista recarregada já não tem a falha da URL antiga')
})

// Campo da URL do Open Finance do grupo (#634, PR3a-2 C): o que a tela confere antes de enviar, quando pede confirmação, o que o servidor
// recebe e o que fica na tela depois de cada resposta. A rota (fetch) e o roteador são a fronteira de fora; o resto roda de verdade.
import { test, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ComponentProps } from 'react'
import { montarDom } from '@/test/montar-dom'
import { apertarEscape, botao, DEPOIS_DA_ANIMACAO_MS, dialogoAberto, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const roteador = { refresh: mock.fn(), replace: mock.fn(), push: mock.fn() }
const mocks = [mock.module('next/navigation', { namedExports: {
  useRouter: () => roteador, usePathname: () => '/admin/grupos', useSearchParams: () => new URLSearchParams(),
} })]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const f of Object.values(roteador)) f.mock.resetCalls()
  for (const d of montados.splice(0)) await d()
})

type Resposta = Awaited<ReturnType<ComponentProps<typeof import('./url-do-grupo')['UrlDoGrupo']>['enviar']>>
const LIDA: Resposta = { ok: true, dados: { ok: true, situacao: 'lida' } }

async function montar(props: Partial<ComponentProps<typeof import('./url-do-grupo')['UrlDoGrupo']>> = {}, resposta: Resposta | Promise<Resposta> = LIDA) {
  const { UrlDoGrupo } = await import('./url-do-grupo')
  const corpos: unknown[] = []
  const enviar = async (corpo: { grupoId: string; url: string }) => { corpos.push(corpo); return resposta }
  const t = await montarDialogo(UrlDoGrupo, { grupoId: 'g1', temUrl: false, temIdsPix: false, ocupado: false, enviar, aoGravar: () => {}, ...props })
  montados.push(t.desmontar)
  return { ...t, corpos }
}
const alerta = () => document.querySelector('[role="alert"]')?.textContent ?? ''
const status = () => document.querySelector('[role="status"]')?.textContent ?? ''
const campo = () => document.getElementById('url-do-grupo') as HTMLInputElement
const salvar = (t: Awaited<ReturnType<typeof montar>>) => t.clique('Salvar URL', 30)
const URL_COLADA = 'https://mcp.invalido.test/mcp/segredo-ficticio'

test('sem URL no grupo: grava direto, só com o id do grupo e a URL sem os espaços das pontas; o campo esvazia, a tela diz que gravou e recarrega a lista', async () => {
  const t = await montar()
  await t.preencher('url-do-grupo', `  ${URL_COLADA}  `)
  await salvar(t)

  assert.deepEqual(t.corpos, [{ grupoId: 'g1', url: URL_COLADA }])
  assert.equal(campo().value, '')
  assert.equal(status(), 'URL gravada. Contas atualizadas.')
  assert.equal(alerta(), '')
  assert.equal(roteador.refresh.mock.callCount(), 1)
  assert.equal(dialogoAberto(), false)
})

test('campo vazio e URL sem https recusam na tela, com a frase de cada um, sem enviar nem abrir a confirmação (com e sem URL no grupo)', async () => {
  for (const temUrl of [false, true]) {
    const t = await montar({ temUrl })
    await salvar(t)
    assert.equal(alerta(), 'Cole a URL do mcp.ai do grupo.', `vazio, temUrl ${temUrl}`)
    await t.preencher('url-do-grupo', 'http://mcp.invalido.test/x')
    await salvar(t)
    assert.equal(alerta(), 'A URL precisa começar com https://.', `sem https, temUrl ${temUrl}`)
    assert.equal(campo().value, 'http://mcp.invalido.test/x')
    assert.equal(campo().getAttribute('aria-invalid'), 'true')
    assert.deepEqual(t.corpos, [])
    assert.equal(dialogoAberto(), false)
    await t.desmontar()
  }
})

test('com URL no grupo, pede confirmação com a frase da troca; Cancelar e Escape não enviam nada e o campo segue como estava', async () => {
  const t = await montar({ temUrl: true })
  await t.preencher('url-do-grupo', URL_COLADA)
  assert.ok(textoDaTela().includes('Este grupo já tem uma URL.'))

  for (const sair of [() => t.clique('Cancelar'), () => t.act(async () => { apertarEscape() })]) {
    await salvar(t)
    assert.equal(dialogoAberto(), true)
    const texto = textoDaTela()
    assert.ok(texto.includes('Trocar a URL deste grupo?'))
    assert.ok(texto.includes('Este grupo já tem uma URL. A troca vale na hora em PIX, Despesas, Bancos e Cartões.'))
    await sair()
    await esperar(DEPOIS_DA_ANIMACAO_MS)
    assert.equal(dialogoAberto(), false)
    assert.deepEqual(t.corpos, [])
    assert.equal(campo().value, URL_COLADA)
    assert.equal(status(), '')
  }
  assert.equal(roteador.refresh.mock.callCount(), 0)
})

test('"Trocar URL" na confirmação testa e grava: envia o pedido uma vez, sem os espaços das pontas, fecha a caixa e esvazia o campo', async () => {
  const t = await montar({ temUrl: true })
  await t.preencher('url-do-grupo', `  ${URL_COLADA} `)
  await salvar(t)
  await t.clique('Trocar URL', 30)
  await esperar(DEPOIS_DA_ANIMACAO_MS)

  assert.deepEqual(t.corpos, [{ grupoId: 'g1', url: URL_COLADA }])
  assert.equal(dialogoAberto(), false)
  assert.equal(campo().value, '')
  assert.equal(status(), 'URL gravada. Contas atualizadas.')
})

test('a confirmação manda conferir os IDs em Editar grupo só quando o grupo tem IDs do PIX cadastrados', async () => {
  for (const [temIdsPix, esperado] of [[false, false], [true, true]] as const) {
    const t = await montar({ temUrl: true, temIdsPix })
    await t.preencher('url-do-grupo', URL_COLADA)
    await salvar(t)
    assert.equal(textoDaTela().includes('Confira também os IDs em Editar grupo.'), esperado, `temIdsPix ${temIdsPix}`)
    await t.desmontar()
  }
})

test('URL que não responde, URL sem conta, recusa da rota e pedido descartado: a frase de cada um (ou nenhuma) e o campo mantém o que foi colado; só o descartado recarrega a lista', async () => {
  const casos: [Resposta, string, number][] = [
    [{ ok: true, dados: { ok: false, situacao: 'falhou', erro: 'A URL não respondeu. Confira o endereço no mcp.ai. A URL anterior segue valendo.' } }, 'A URL não respondeu. Confira o endereço no mcp.ai. A URL anterior segue valendo.', 0],
    [{ ok: true, dados: { ok: true, situacao: 'sem_contas', aviso: 'A URL respondeu, mas não trouxe nenhuma conta. Confira a conexão no mcp.ai.' } }, 'A URL respondeu, mas não trouxe nenhuma conta. Confira a conexão no mcp.ai.', 0],
    [{ ok: false, erro: 'Acesso restrito ao Admin Geral' }, 'Acesso restrito ao Admin Geral', 0],
    [{ ok: true, dados: { ok: true, situacao: 'descartada' } }, '', 1],
  ]
  for (const [resposta, frase, recarregou] of casos) {
    roteador.refresh.mock.resetCalls()
    const t = await montar({}, resposta)
    await t.preencher('url-do-grupo', URL_COLADA)
    await salvar(t)
    assert.equal(alerta(), frase, JSON.stringify(resposta))
    assert.equal(campo().value, URL_COLADA, JSON.stringify(resposta))
    assert.equal(status(), '', JSON.stringify(resposta))
    assert.equal(roteador.refresh.mock.callCount(), recarregou, JSON.stringify(resposta))
    await t.desmontar()
  }
})

test('enquanto testa, mostra "Testando a URL..." e trava o botão; ao terminar, o botão volta', async () => {
  let terminar: (r: Resposta) => void = () => {}
  const t = await montar({}, new Promise<Resposta>(ok => { terminar = ok }))
  await t.preencher('url-do-grupo', URL_COLADA)
  await t.act(async () => { (botao('Salvar URL') as HTMLButtonElement).form!.requestSubmit(); await esperar(20) })

  assert.equal(status(), 'Testando a URL...')
  assert.equal((botao('Salvar URL') as HTMLButtonElement).disabled, true)
  await t.act(async () => { terminar({ ok: true, dados: { ok: false, situacao: 'falhou', erro: 'A URL não respondeu. Confira o endereço no mcp.ai.' } }); await esperar(20) })
  assert.equal(status(), '')
  assert.equal((botao('Salvar URL') as HTMLButtonElement).disabled, false)
})

test('com a leitura da lista em andamento (ocupado), o botão fica travado e o envio não sai', async () => {
  const t = await montar({ ocupado: true })
  await t.preencher('url-do-grupo', URL_COLADA)
  assert.equal((botao('Salvar URL') as HTMLButtonElement).disabled, true)
  await t.act(async () => { (botao('Salvar URL') as HTMLButtonElement).form!.requestSubmit(); await esperar(20) })
  assert.deepEqual(t.corpos, [])
})

test('a URL não vai para o HTML nem para a tela depois de gravar', async () => {
  const t = await montar({ temUrl: true })
  await t.preencher('url-do-grupo', URL_COLADA)
  await salvar(t)
  await t.clique('Trocar URL', 30)
  await esperar(DEPOIS_DA_ANIMACAO_MS)
  assert.ok(!document.body.innerHTML.includes('segredo-ficticio'))
  assert.ok(!textoDaTela().includes('segredo-ficticio'))
})

// O texto que o leitor de tela lê junto com o campo: o que cada id de `aria-describedby` aponta.
const descricaoDoCampo = () => (campo().getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
  .map(id => document.getElementById(id)?.textContent ?? `(id ${id} sem elemento)`).join(' | ')
const AJUDA = 'Gravada cifrada. Não volta para esta tela, não vai ao log e não aparece em erro.'

test('o campo é descrito pela ajuda, pela frase "Este grupo já tem uma URL." só quando há URL, e pela frase de erro quando há', async () => {
  const sem = await montar({ temUrl: false }, { ok: true, dados: { ok: false, situacao: 'falhou', erro: 'A URL não respondeu. Confira o endereço no mcp.ai.' } })
  assert.equal(descricaoDoCampo(), AJUDA)
  await sem.preencher('url-do-grupo', URL_COLADA)
  await salvar(sem)
  assert.equal(descricaoDoCampo(), `A URL não respondeu. Confira o endereço no mcp.ai. | ${AJUDA}`)
  await sem.desmontar()

  const com = await montar({ temUrl: true })
  assert.equal(descricaoDoCampo(), `Este grupo já tem uma URL. | ${AJUDA}`)
})

test('depois de "Trocar URL" que falha o foco fica no campo, com a URL colada, para corrigir; Cancelar devolve o foco a quem abriu a confirmação', async () => {
  const t = await montar({ temUrl: true }, { ok: true, dados: { ok: false, situacao: 'falhou', erro: 'A URL não respondeu. Confira o endereço no mcp.ai. A URL anterior segue valendo.' } })
  await t.preencher('url-do-grupo', URL_COLADA)

  await t.act(async () => { botao('Salvar URL')!.focus() })
  await salvar(t)
  await t.clique('Cancelar')
  await esperar(DEPOIS_DA_ANIMACAO_MS)
  assert.ok(document.activeElement === botao('Salvar URL'), `Cancelar: o foco voltou para ${document.activeElement?.tagName}`)

  await salvar(t)
  await t.clique('Trocar URL', 30)
  await esperar(DEPOIS_DA_ANIMACAO_MS)
  assert.equal(alerta(), 'A URL não respondeu. Confira o endereço no mcp.ai. A URL anterior segue valendo.')
  assert.ok(document.activeElement === campo(), `Trocar URL que falhou: o foco está em ${document.activeElement?.tagName}`)
  assert.equal(campo().value, URL_COLADA)
})

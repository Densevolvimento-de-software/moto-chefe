// Botão "Converter" da lista de contas do Open Finance do grupo (#634, PR4c, cenário 28): quando aparece, o que trava, o que mostra em cada resultado e o
// que o servidor recebe. O que o Luis aprovou no protótipo (esteira/prototipos/open-finance-634-pr4c) está escrito por extenso. A rede (fetch) e o roteador
// são a fronteira de fora; a lista, o quadro e as frases rodam de verdade.
import { test, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ComponentProps, ComponentType } from 'react'
import { montarDom } from '@/test/montar-dom'
import { botao, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import { refreshQueDemora } from '@/test/refresh-que-demora'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import type { LinhaDaTela } from '../linhas-da-lista'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const roteador = { refresh: mock.fn(), replace: mock.fn(), push: mock.fn() }
const mocks = [
  mock.module('next/navigation', { namedExports: { useRouter: () => roteador, usePathname: () => '/admin/grupos', useSearchParams: () => new URLSearchParams() } }),
  mock.module('../actions', { namedExports: { salvarRespostaAction: async () => ({ ok: true, dados: undefined }) } }),
]
after(() => { for (const m of mocks) m.restore() })

const fetchOriginal = globalThis.fetch
const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  globalThis.fetch = fetchOriginal
  roteador.refresh.mock.mockImplementation(() => {})
  roteador.refresh.mock.resetCalls()
  for (const d of montados.splice(0)) await d()
})

const ROTA_LEITURA = '/api/admin/open-finance'
const ROTA_CONVERSAO = '/api/admin/open-finance/conversao'
const FRASE_CONVERTER = 'Converta este grupo antes de responder.'
const FRASE_DESLIGADA = 'A liberação deste grupo está desligada. Nada mudou. Atualize a página.'
const FRASE_SEM_RESULTADO = 'Não deu para saber o resultado. Atualize a página para ver se o grupo foi convertido.'
const AJUDA = 'Copia para as respostas das contas o jeito de hoje do PIX e das Despesas. Só grava se ficar igual.'
const MARCA = 'Convertido em 17/12/2026 às 16h40 por Admin Exemplo'
const LIDA = { ok: true, situacao: 'lida' }
const CONTAGENS = { contas: 6, pix: 2, despesa: 2, sobrasPix: 0, sobrasDespesa: 0, outraRede: 0, simEmOutroGrupo: 0, divergentes: 0 }
const recusada = (motivos: string[], contagens: object | null = null) => ({ ok: false, situacao: 'recusada', motivos, contagens: contagens && { ...CONTAGENS, ...contagens } })

const SEM_RESPOSTA = { despesa: null, desde: null, pix: null, custo: '0,00' }
const SEM_TRAVA = { despesa: null, pix: null }
const LINHAS: LinhaDaTela[] = [
  { id: '1', rotulo: 'Banco Alfa · Corrente · final 1234', sumiuEm: null, titular: 'Exemplo Motos Ltda', titularDetalhe: '11.222.333/0001-81',
    estado: 'nova_sem_resposta', semPerguntas: null, guardadas: null, soNao: null, travadas: SEM_TRAVA, resposta: SEM_RESPOSTA },
]
type Props = ComponentProps<typeof import('./contas-do-grupo')['ContasDoGrupo']>
const PROPS: Props = { grupoId: 'g1', temUrl: true, temIdsPix: false, convertido: false, marcaDaConversao: null, linhas: LINHAS, presentes: 1, ultimaLeitura: '18/12/2026 às 09h12' }

type Chamada = { url: string; corpo: unknown }
// A conversão responde `conversao`; a leitura, `leitura`. Cada resposta pode ser o corpo da rota, um erro de rede (Error) ou um corpo que não é JSON (SyntaxError).
function rotas(conversao: unknown, leitura: unknown = LIDA) {
  const chamadas: Chamada[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    chamadas.push({ url, corpo: JSON.parse(String(init.body)) })
    const corpo = url === ROTA_CONVERSAO ? conversao : leitura
    if (corpo instanceof SyntaxError) return { json: async () => { throw corpo } }
    if (corpo instanceof Error) throw corpo
    return { json: async () => corpo }
  }) as unknown as typeof fetch
  return chamadas
}
// As duas rotas ficam no ar até o teste soltar cada uma.
function rotasSegurando() {
  const terminar: Record<string, (corpo: unknown) => void> = {}
  globalThis.fetch = (async (url: string) => new Promise(ok => { terminar[url] = corpo => ok({ json: async () => corpo }) })) as unknown as typeof fetch
  return terminar
}

async function montar(props: Partial<Props> = {}, envolver?: (tela: ComponentType<Props>) => Promise<ComponentType<Props>>) {
  const { ContasDoGrupo } = await import('./contas-do-grupo')
  const todas = { ...PROPS, ...props }
  const t = await montarDialogo(envolver ? await envolver(ContasDoGrupo) : ContasDoGrupo, todas)
  montados.push(t.desmontar)
  await t.act(async () => { await esperar(20) })
  roteador.refresh.mock.resetCalls()
  return { ...t, todas }
}

const secao = '[aria-labelledby="titulo-lista"]'
const quadro = () => document.querySelector('[aria-labelledby="titulo-conversao"]')
const erroDoQuadro = () => quadro()?.querySelector('[role="alert"]')?.textContent ?? ''
const statusDoQuadro = () => quadro()?.querySelector('[role="status"]')?.textContent ?? ''
const sucesso = () => [...document.querySelectorAll(`${secao} p[role="status"]`)].map(p => p.textContent ?? '').find(t => t.startsWith('Convertido:')) ?? ''
const desabilitado = (texto: string) => (botao(texto) as HTMLButtonElement).disabled
const chamadasDaConversao = (c: Chamada[]) => c.filter(x => x.url === ROTA_CONVERSAO)
// O Sim/Não de PIX da linha: só destrava quando o grupo está convertido.
const perguntaDoPix = () => document.querySelector<HTMLButtonElement>('[role="group"][aria-label^="Entra no PIX? "] button')!

test('grupo não convertido, com URL: o quadro tem a frase que manda converter (uma vez só), a ajuda e o botão', async () => {
  rotas(null)
  await montar()
  assert.ok(quadro(), 'o quadro existe')
  assert.equal(textoDaTela().split(FRASE_CONVERTER).length - 1, 1, 'a frase é o título do quadro, não aparece de novo')
  assert.ok(quadro()!.textContent!.includes(AJUDA))
  assert.ok(botao('Converter'))
  assert.equal(erroDoQuadro(), '')
  assert.equal(statusDoQuadro(), '')
  assert.equal(sucesso(), '')
})

test('grupo já convertido: sem quadro nem botão, e a marca diz quando e por quem; sem URL também não há botão', async () => {
  rotas(null)
  await montar({ convertido: true, marcaDaConversao: MARCA })
  assert.equal(quadro(), null)
  // ok() e não equal(): o diff de um elemento do JSDOM numa asserção que falha leva minutos para ser impresso.
  assert.ok(!botao('Converter'), 'convertido não tem botão')
  assert.ok(!textoDaTela().includes(FRASE_CONVERTER))
  assert.ok(textoDaTela().includes(MARCA))

  await montados.pop()!()
  await montar({ temUrl: false, linhas: [], convertido: false })
  assert.equal(quadro(), null)
  assert.ok(!botao('Converter'), 'sem URL não há o que converter')
})

test('Converter manda só o id do grupo para a rota da conversão; enquanto roda, mostra a frase de espera e trava Converter, "Ler de novo" e "Salvar URL"', async () => {
  const terminar = rotasSegurando()
  const t = await montar()
  await t.act(async () => { terminar[ROTA_LEITURA](LIDA); await esperar(20) })
  assert.equal(desabilitado('Converter'), false)

  await t.clique('Converter')
  assert.equal(statusDoQuadro(), 'Convertendo... pode levar até 1 min e meio.')
  assert.equal(desabilitado('Converter'), true)
  assert.equal(desabilitado('Ler de novo'), true)
  assert.equal(desabilitado('Salvar URL'), true)

  await t.act(async () => { terminar[ROTA_CONVERSAO](recusada(['grupo_inativo'])); await esperar(20) })
  assert.equal(statusDoQuadro(), '')
  assert.equal(desabilitado('Converter'), false)
  assert.equal(desabilitado('Ler de novo'), false)
})

test('o pedido da conversão leva só o id do grupo', async () => {
  const chamadas = rotas(recusada(['grupo_inativo']))
  const t = await montar()
  await t.clique('Converter')
  assert.deepEqual(chamadasDaConversao(chamadas), [{ url: ROTA_CONVERSAO, corpo: { grupoId: 'g1' } }])
})

test('enquanto a leitura roda, o Converter fica travado; ao terminar, volta', async () => {
  const terminar = rotasSegurando()
  const t = await montar()
  assert.equal(document.querySelector(`${secao} [role="status"]`)!.textContent, 'Lendo as contas...')
  assert.equal(desabilitado('Converter'), true)
  await t.act(async () => { terminar[ROTA_LEITURA](LIDA); await esperar(20) })
  assert.equal(desabilitado('Converter'), false)
})

test('sucesso: a frase fica em role=status, o quadro some, a lista recarrega; com a página nova (convertido) a frase continua e as respostas destravam', async () => {
  rotas({ ok: true, situacao: 'convertido', contagens: CONTAGENS })
  const t = await montar()
  assert.equal(perguntaDoPix().disabled, true, 'antes de converter as perguntas não aceitam resposta')

  await t.clique('Converter')
  assert.equal(sucesso(), 'Convertido: 2 contas no PIX e 2 em Despesas. Agora dá para responder cada conta.')
  assert.equal(quadro(), null, 'o quadro some na hora, sem esperar a página nova')
  assert.ok(!botao('Converter'))
  assert.equal(roteador.refresh.mock.callCount(), 1)

  await t.redesenhar({ ...t.todas, convertido: true, marcaDaConversao: MARCA })
  assert.equal(sucesso(), 'Convertido: 2 contas no PIX e 2 em Despesas. Agora dá para responder cada conta.')
  assert.equal(quadro(), null)
  assert.ok(textoDaTela().includes(MARCA))
  assert.equal(perguntaDoPix().disabled, false, 'a tabela passa a aceitar respostas')
})

const RECUSAS: [string, object, RegExp][] = [
  ['sobra', recusada(['sobra'], { sobrasPix: 2, sobrasDespesa: 1 }), /^Não convertido: 2 IDs do Editar grupo e 1 linha de Despesas não acham conta na URL\. Corrija ou tire em Editar grupo e converta de novo\. Nada mudou\.$/],
  ['titular de outra Rede', recusada(['titular_de_outra_rede'], { outraRede: 1 }), /^Não convertido: 1 conta liberada hoje é de titular de outra Rede\. Tire a liberação em Editar grupo .* Nada mudou\.$/],
  ['"Sim" em outro grupo', recusada(['sim_em_outro_grupo'], { simEmOutroGrupo: 2 }), /^Não convertido: 2 contas já respondem "Sim" em outro grupo\. A lista abaixo mostra qual grupo\. .* Nada mudou\.$/],
  ['diverge', recusada(['diverge'], { divergentes: 3 }), /^Não convertido: 3 contas ficariam diferentes do PIX e das Despesas de hoje\. É defeito do MOVA, não do grupo: avise o desenvolvimento\. Nada mudou\.$/],
  ['grupo inativo', recusada(['grupo_inativo']), /^Não convertido: o grupo está inativo\. Ative o grupo em Editar grupo e converta de novo\. Nada mudou\.$/],
  ['sem URL própria', recusada(['sem_url_propria']), /^Não convertido: o grupo não tem URL própria\. Cole a URL do grupo acima e converta de novo\. Nada mudou\.$/],
  ['custo do PIX acima do teto', recusada(['custo_acima_do_teto']), /^Não convertido: o custo do PIX do grupo passa de 10%\. Corrija o custo do PIX na Precificação \(aba PIX\) e converta de novo\. Nada mudou\.$/],
  ['já convertido', recusada(['ja_convertido']), /^Este grupo já foi convertido\. Nada mudou\.$/],
  ['leitura inválida', recusada(['leitura_invalida']), /^Não convertido: a URL trouxe uma conta com identificação inválida\. .* Nada mudou\.$/],
  ['sem contas', recusada(['sem_contas']), /^Não convertido: a URL respondeu, mas não trouxe nenhuma conta\. .* Nada mudou\.$/],
]
for (const [nome, corpo, frase] of RECUSAS) {
  test(`recusa (${nome}): a frase aparece em role=alert dentro do quadro, o botão volta e a lista recarrega`, async () => {
    rotas(corpo)
    const t = await montar()
    await t.clique('Converter')
    assert.match(erroDoQuadro(), frase)
    assert.ok(quadro(), 'o quadro segue, para tentar de novo')
    assert.equal(desabilitado('Converter'), false)
    assert.equal(sucesso(), '')
    assert.equal(roteador.refresh.mock.callCount(), 1)
  })
}

test('a recusa de "Sim" em outro grupo nunca diz "outra Rede": o outro grupo pode ser da mesma Rede', async () => {
  rotas(recusada(['sim_em_outro_grupo'], { simEmOutroGrupo: 1 }))
  const t = await montar()
  await t.clique('Converter')
  assert.ok(erroDoQuadro().includes('1 conta já responde "Sim" em outro grupo.'))
  assert.doesNotMatch(erroDoQuadro(), /Rede/)
})

test('dois motivos: uma chamada "Nada mudou." e um item por motivo, dentro do alerta', async () => {
  rotas(recusada(['sobra', 'sim_em_outro_grupo'], { sobrasPix: 1, simEmOutroGrupo: 2 }))
  const t = await montar()
  await t.clique('Converter')
  const alerta = quadro()!.querySelector('[role="alert"]')!
  assert.equal(alerta.querySelector('p')!.textContent, 'Não convertido, por 2 motivos. Nada mudou.')
  assert.deepEqual([...alerta.querySelectorAll('li')].map(li => li.textContent), [
    '1 ID do Editar grupo não acha conta na URL. Corrija ou tire em Editar grupo e converta de novo.',
    '2 contas já respondem "Sim" em outro grupo. A lista abaixo mostra qual grupo. Tire a conta daqui em Editar grupo, ou responda "Não" lá, e converta de novo.',
  ])
})

const OUTROS_RESULTADOS: [string, unknown, string][] = [
  ['lista descartada', { ok: false, situacao: 'descartada' }, 'A lista mudou durante a conversão. Nada mudou. Converta de novo.'],
  ['falha da leitura (a frase é a do servidor)', { ok: false, situacao: 'falhou', erro: 'Não deu para ler agora. Nada mudou. Tente de novo.' }, 'Não deu para ler agora. Nada mudou. Tente de novo.'],
  ['liberação desligada, como a rota a devolve (403 com a frase da Liberação)', { error: MENSAGEM_LIBERACAO_DESLIGADA }, FRASE_DESLIGADA],
  ['liberação desligada durante a conversão (corpo que a rota não manda)', { ok: false, situacao: 'desligada' }, FRASE_DESLIGADA],
  ['recusa da rota (papel)', { error: 'Acesso restrito ao Admin Geral' }, 'Acesso restrito ao Admin Geral'],
  // Fora do contrato: nunca quebra a tela nem deixa o botão sem frase, e não afirma "Nada mudou." (o pedido pode ter gravado).
  ['resposta null', null, FRASE_SEM_RESULTADO],
  ['resposta {}', {}, FRASE_SEM_RESULTADO],
  ['situação desconhecida', { ok: true, situacao: 'situacao_nova' }, FRASE_SEM_RESULTADO],
  ['convertido sem contagens', { ok: true, situacao: 'convertido' }, FRASE_SEM_RESULTADO],
  ['convertido com contagens incompletas', { ok: true, situacao: 'convertido', contagens: { pix: 2, despesa: 2 } }, FRASE_SEM_RESULTADO],
  ['falha sem a frase do servidor', { ok: false, situacao: 'falhou' }, FRASE_SEM_RESULTADO],
  ['corpo que não é JSON (HTML ou vazio)', new SyntaxError('Unexpected token <'), FRASE_SEM_RESULTADO],
  ['falha de rede', new Error('rede caiu'), FRASE_SEM_RESULTADO],
]
for (const [nome, corpo, frase] of OUTROS_RESULTADOS) {
  test(`${nome}: a frase aparece em role=alert dentro do quadro, o botão volta e a lista recarrega`, async () => {
    rotas(corpo)
    const t = await montar()
    await t.clique('Converter')
    assert.equal(erroDoQuadro(), frase)
    assert.equal(desabilitado('Converter'), false)
    assert.equal(sucesso(), '')
    assert.equal(roteador.refresh.mock.callCount(), 1)
  })
}

test('depois de uma recusa, converter de novo apaga a frase de antes e manda outro pedido', async () => {
  const terminar = rotasSegurando()
  const t = await montar()
  await t.act(async () => { terminar[ROTA_LEITURA](LIDA); await esperar(20) })

  await t.clique('Converter')
  await t.act(async () => { terminar[ROTA_CONVERSAO](recusada(['grupo_inativo'])); await esperar(20) })
  assert.match(erroDoQuadro(), /o grupo está inativo/)

  await t.clique('Converter')
  assert.equal(erroDoQuadro(), '', 'a frase de antes some assim que o novo pedido sai')
  assert.equal(statusDoQuadro(), 'Convertendo... pode levar até 1 min e meio.')
  await t.act(async () => { terminar[ROTA_CONVERSAO](recusada(['sem_url_propria'])); await esperar(20) })
  assert.match(erroDoQuadro(), /o grupo não tem URL própria/)
})

test('o erro é aviso para leitor de tela (role=alert) dentro do quadro e o sucesso é status fora dele, porque o quadro some', async () => {
  rotas({ ok: true, situacao: 'convertido', contagens: CONTAGENS })
  const t = await montar()
  assert.ok(quadro()!.querySelector('[role="alert"]'), 'o alerta existe antes de ter texto')
  await t.clique('Converter')
  assert.equal(sucesso().startsWith('Convertido:'), true)
  assert.equal(document.querySelector(`${secao} p[role="status"]`)?.closest('[aria-labelledby="titulo-conversao"]'), null)
})

test('depois de responder, o Converter só volta quando a página termina de atualizar: um segundo clique nessa janela não converte de novo', async () => {
  const demora = refreshQueDemora(roteador.refresh)
  const chamadas = rotas(recusada(['ja_convertido']))
  const t = await montar({}, demora.envolver)
  const { act } = await import('react')
  demora.ligar()

  await t.clique('Converter')
  assert.equal(chamadasDaConversao(chamadas).length, 1)
  assert.equal(roteador.refresh.mock.callCount(), 1)
  assert.equal(desabilitado('Converter'), true, 'a rota já respondeu, mas a página ainda não atualizou')
  await t.clique('Converter')
  assert.equal(chamadasDaConversao(chamadas).length, 1, 'o segundo clique não manda outro pedido')

  await act(async () => { demora.terminar(); await esperar(5) })
  assert.equal(desabilitado('Converter'), false)
})

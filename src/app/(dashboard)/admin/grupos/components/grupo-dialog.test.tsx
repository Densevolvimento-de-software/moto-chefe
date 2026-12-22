// Diálogo de grupo (#51, PR5, variante 1): o que o Editar envia da credencial do Mercado Pago, o que a tela
// mostra dela e a recusa do servidor à vista com o diálogo aberto (#404). O Novo Grupo (#632, PR5a, variante A do
// protótipo) pede o grupo, o CNPJ da empresa e a 1ª loja num diálogo só; o Editar Grupo (PR5b) tem a seção
// "CNPJs do grupo", um cartão por CNPJ. Actions, roteador e toast são a fronteira de fora; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ResultadoAction } from '@/lib/resultado-action'
import { montarDom } from '@/test/montar-dom'
import { apertarEscape, botao, clicar, DEPOIS_DA_ANIMACAO_MS, dialogoAberto, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import { digitar, escolher } from '@/test/eventos-dom'
import { AVISO_OUTRO_CNPJ, FRASES_MP } from '@/lib/mercadopago/frases'
import type { GrupoDialog as Dialogo } from './grupo-dialog'

type Props = Parameters<typeof Dialogo>[0]

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Dados = Record<string, unknown>
const api = {
  criar: mock.fn(async (_d: Dados): Promise<ResultadoAction<{ geocodificado: boolean }>> => ({ ok: true, dados: { geocodificado: true } })),
  editar: mock.fn(async (_id: string, _d: Dados): Promise<ResultadoAction<{ aviso: string | null }>> => ({ ok: true, dados: { aviso: null } })),
  rotulos: mock.fn(async (_id: string): Promise<ResultadoAction<{ id: string; texto: string }[]>> => ({ ok: true, dados: [] })),
}
const toast = { success: mock.fn(), error: mock.fn(), warning: mock.fn() }
const mocks = [
  mock.module('../actions', { namedExports: {
    criarGrupoAction: (d: Dados) => api.criar(d),
    editarGrupoAction: (id: string, d: Dados) => api.editar(id, d),
    rotulosDosIdsAction: (id: string) => api.rotulos(id),
  } }),
  mock.module('next/navigation', { namedExports: { useRouter: () => ({ refresh: () => {} }) } }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [...Object.values(api), ...Object.values(toast)]) m.mock.resetCalls()
  api.criar.mock.mockImplementation(async () => ({ ok: true, dados: { geocodificado: true } }))
  api.editar.mock.mockImplementation(async () => ({ ok: true, dados: { aviso: null } }))
  api.rotulos.mock.mockImplementation(async () => ({ ok: true, dados: [] }))
  for (const desmontar of montados.splice(0)) await desmontar()
})

// Cada CNPJ chega da lista de grupos com o número só em dígitos, os 5 dados da empresa e os nomes das lojas que o usam.
const EMPRESA_A = {
  id: 'c-a', cnpj: '11222333000181', razaoSocial: 'Horizonte Veículos Ltda.', enderecoSede: 'Rua do Comércio, 250, Centro', cidadeSede: 'Vila Nova',
  comarcaForo: 'Vila Nova, Minas Gerais', emailContador: 'contabil@horizonte.example', lojas: ['Loja Centro', 'Loja Norte'],
}
const EMPRESA_B = { id: 'c-b', cnpj: '44555666000199', razaoSocial: 'Horizonte Peças Ltda.', enderecoSede: null, cidadeSede: null, comarcaForo: null, emailContador: null, lojas: ['Loja Peças'] }
const GRUPO = {
  id: 'g-1', nome: 'Grupo Exemplo', ativo: true, blingClientId: null, blingSecretConfigurado: false,
  mcpaiConfigurado: false, mcpaiResumo: null, mcpaiContasPixIds: [] as string[], openFinanceNaPagina: false, sigla: null,
  mpConectado: true, mpFinal: '482', mpOutroCnpj: false,
  cnpjs: [EMPRESA_A], variosCnpjs: false,
}

async function montar(props: Omit<Props, 'open' | 'onOpenChange'>) {
  const { GrupoDialog } = await import('./grupo-dialog')
  const onOpenChange = mock.fn((_v: boolean) => {})
  const t = await montarDialogo(GrupoDialog, { open: true, onOpenChange, ...props })
  montados.push(t.desmontar)
  return { ...t, onOpenChange }
}
const fechou = (onOpenChange: ReturnType<typeof mock.fn>) => onOpenChange.mock.calls.some(c => c.arguments[0] === false)

// Novo Grupo: os campos do CNPJ e da 1ª loja têm id `grupo-cnpj-<campo>` e `grupo-loja-<campo>`.
const CNPJ_NA_TELA = {
  cnpj: '11.222.333/0001-81', razaoSocial: 'Verde Mar Motos Ltda.', enderecoSede: 'Rua Nova, 10, Centro', cidadeSede: 'Pouso Verde',
  comarcaForo: 'Pouso Verde, Minas Gerais', emailContador: 'contador@verdemar.example',
}
const LOJA_NA_TELA = { nome: 'Loja Verde Mar Centro', cidade: 'Pouso Verde', endereco: 'Rua Nova, 10', cep: '37550000' }
const IDS_DO_NOVO_GRUPO = ['grupo-nome', 'grupo-sigla', ...Object.keys(CNPJ_NA_TELA).map(c => `grupo-cnpj-${c}`), ...Object.keys(LOJA_NA_TELA).map(c => `grupo-loja-${c}`)]
const valoresDe = (ids: string[]) => ids.map(id => (document.getElementById(id) as HTMLInputElement).value)
// Os campos do Bling não têm id: o campo é o irmão do rótulo.
const blingDe = (rotulo: string) => [...document.querySelectorAll('label')].find(l => l.textContent === rotulo)!.nextElementSibling as HTMLInputElement

// "Remover credencial" aparece no bloco do Bling e no do Mercado Pago: o botão se acha dentro do bloco do campo, sem depender da ordem na tela.
const botaoNoBloco = (bloco: HTMLElement, texto: string) => [...bloco.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === texto)
const botaoDoMp = (texto: string) => botaoNoBloco(document.getElementById('grupo-mp-token')!.parentElement!, texto)
/** Aperta um botão já achado; o `t.clique` acha pelo texto na tela inteira. */
const apertar = (t: Awaited<ReturnType<typeof montar>>, el: Element | undefined) => t.act(async () => { clicar(el); await esperar(50) })

async function preencherNovoGrupo(t: { preencher: (id: string, valor: string) => Promise<unknown> }) {
  await t.preencher('grupo-nome', 'Verde Mar')
  for (const [campo, valor] of Object.entries(CNPJ_NA_TELA)) await t.preencher(`grupo-cnpj-${campo}`, valor)
  for (const [campo, valor] of Object.entries(LOJA_NA_TELA)) await t.preencher(`grupo-loja-${campo}`, valor)
}

test('Editar mostra só o final da conta e envia o token colado', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  assert.match(textoDaTela(), /Configurada: conta final 482/)
  await t.preencher('grupo-mp-token', 'APP_USR-novo-token-ficticio-0000000000')
  await t.clique('Salvar')
  assert.equal(api.editar.mock.callCount(), 1)
  const [id, dados] = api.editar.mock.calls[0].arguments
  assert.equal(id, 'g-1')
  assert.deepEqual([dados.mpToken, dados.mpRemover], ['APP_USR-novo-token-ficticio-0000000000', false])
  assert.ok(fechou(t.onOpenChange))
})

test('Editar com o campo vazio envia vazio (o servidor mantém a credencial)', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  await t.clique('Salvar')
  const [, dados] = api.editar.mock.calls[0].arguments
  assert.deepEqual([dados.mpToken, dados.mpRemover], ['', false])
})

test('Remover credencial avisa no título e envia mpRemover', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  await apertar(t, botaoDoMp('Remover credencial'))
  assert.match(textoDaTela(), /credencial do Mercado Pago será removida/)
  assert.match(textoDaTela(), /A credencial será apagada ao salvar/)
  await t.clique('Salvar')
  const [, dados] = api.editar.mock.calls[0].arguments
  assert.deepEqual([dados.mpToken, dados.mpRemover], ['', true])
})

test('grupo sem credencial: diz que a importação fica desligada', async () => {
  await montar({ modo: 'editar', inicial: { ...GRUPO, mpConectado: false, mpFinal: null } })
  assert.match(textoDaTela(), /Sem credencial, a importação do Mercado Pago fica desligada neste grupo/)
  assert.doesNotMatch(textoDaTela(), /Configurada: conta final/)
})

// #404: lançada, a frase virava "Minified React error #441" em produção.
test('recusa do servidor no Editar aparece no diálogo, que continua aberto', async () => {
  const frase = FRASES_MP.teste
  api.editar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  await t.preencher('grupo-mp-token', 'APP_USR-conta-de-teste-ficticia-000000000')
  await t.clique('Salvar')
  // Recusa do Mercado Pago fica embaixo do campo dele (protótipo V1), ligada ao campo para o leitor de tela.
  const campo = document.getElementById('grupo-mp-token')!
  assert.equal(document.getElementById(campo.getAttribute('aria-describedby') ?? '')?.textContent, frase)
  assert.equal(campo.getAttribute('aria-invalid'), 'true')
  assert.equal(fechou(t.onOpenChange), false)
  assert.equal(toast.success.mock.callCount(), 0)
})

test('recusa do servidor no Novo Grupo também aparece, e o Novo Grupo não tem o campo do Mercado Pago', async () => {
  api.criar.mock.mockImplementation(async () => ({ ok: false, erro: 'Conta não encontrada' }))
  const t = await montar({ modo: 'criar', contas: [] })
  // Compara texto, nunca o nó: o assert tenta imprimir o nó do JSDOM e trava o arquivo em vez de falhar.
  assert.equal(document.getElementById('grupo-mp-token')?.outerHTML ?? null, null)
  await preencherNovoGrupo(t)
  await t.clique('Criar grupo')
  assert.equal('mpToken' in api.criar.mock.calls[0].arguments[0], false)
  assert.equal(document.querySelector('[role="alert"]')?.textContent, 'Conta não encontrada')
  assert.equal(fechou(t.onOpenChange), false)
})

test('credencial gravada com aviso (CNPJ do titular diferente): salva e mostra o aviso', async () => {
  const aviso = FRASES_MP.outroCnpj
  api.editar.mock.mockImplementation(async () => ({ ok: true, dados: { aviso } }))
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  await t.preencher('grupo-mp-token', 'APP_USR-outro-cnpj-ficticio-0000000000')
  await t.clique('Salvar')
  assert.deepEqual(toast.warning.mock.calls.map(c => c.arguments[0]), [aviso])
  assert.ok(fechou(t.onOpenChange))
})

// O diálogo de editar é o mesmo componente entre aberturas (key = id do grupo): o que ficou de uma abertura
// não pode valer na seguinte.
test('depois de salvar com Remover, ao reabrir o campo volta livre e o título não fala em remoção', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  await apertar(t, botaoDoMp('Remover credencial'))
  await t.clique('Salvar')
  await t.redesenhar({ modo: 'editar', inicial: GRUPO, open: false, onOpenChange: t.onOpenChange })
  await t.redesenhar({ modo: 'editar', inicial: GRUPO, open: true, onOpenChange: t.onOpenChange })
  assert.equal((document.getElementById('grupo-mp-token') as HTMLInputElement).disabled, false)
  assert.doesNotMatch(textoDaTela(), /será removida/)
})

test('Cancelar depois de uma recusa: ao reabrir, sem a frase velha e o Salvar não reenvia o token abandonado', async () => {
  api.editar.mock.mockImplementation(async () => ({ ok: false, erro: FRASES_MP.recusado }))
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  await t.preencher('grupo-mp-token', 'APP_USR-token-abandonado-0000000000000')
  await t.preencher('grupo-mcpai', 'https://api.mcp.ai/abandonada')
  await t.clique('Salvar')
  assert.ok(document.querySelector('[role="alert"]'), 'a recusa devia aparecer')
  await t.clique('Cancelar')
  await t.redesenhar({ modo: 'editar', inicial: GRUPO, open: false, onOpenChange: t.onOpenChange })
  await t.redesenhar({ modo: 'editar', inicial: GRUPO, open: true, onOpenChange: t.onOpenChange })
  assert.equal(document.querySelector('[role="alert"]')?.textContent ?? null, null)
  api.editar.mock.mockImplementation(async () => ({ ok: true, dados: { aviso: null } }))
  await t.clique('Salvar')
  const [, dados] = api.editar.mock.calls.at(-1)!.arguments
  assert.deepEqual([dados.mpToken, dados.mpRemover, dados.mcpaiEndpointUrl, dados.mcpaiRemover], ['', false, '', false])
})

// Recusa do MP fica embaixo do campo, dentro de Integrações: recolhida, a frase sumiria (#578).
test('recusa do Mercado Pago com Integrações recolhida: a seção abre e a frase aparece', async () => {
  api.editar.mock.mockImplementation(async () => ({ ok: false, erro: FRASES_MP.recusado }))
  const t = await montar({ modo: 'editar', inicial: { ...GRUPO, mpConectado: false, mpFinal: null } })
  assert.equal(document.querySelector('details')?.open, false)
  await t.preencher('grupo-mp-token', 'APP_USR-recolhido-ficticio-000000000000')
  await t.clique('Salvar')
  assert.equal(document.querySelector('details')?.open, true)
  assert.equal(document.getElementById('grupo-mp-token-erro')?.textContent ?? null, FRASES_MP.recusado)
})

test('Esc depois de uma recusa também esquece a frase e o token colado', async () => {
  api.editar.mock.mockImplementation(async () => ({ ok: false, erro: FRASES_MP.recusado }))
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  await t.preencher('grupo-mp-token', 'APP_USR-token-do-esc-0000000000000000')
  await t.clique('Salvar')
  await t.act(async () => { apertarEscape() })
  assert.ok(fechou(t.onOpenChange))
  await t.redesenhar({ modo: 'editar', inicial: GRUPO, open: false, onOpenChange: t.onOpenChange })
  await t.redesenhar({ modo: 'editar', inicial: GRUPO, open: true, onOpenChange: t.onOpenChange })
  assert.equal(document.querySelector('[role="alert"]')?.textContent ?? null, null)
  assert.equal((document.getElementById('grupo-mp-token') as HTMLInputElement).value, '')
})

// Fechar durante o Salvando deixaria a resposta que chega depois para a próxima abertura.
test('enquanto salva, Cancelar fica desabilitado e Esc não fecha; fecha quando o servidor responde', async () => {
  let responder: (r: ResultadoAction<{ aviso: string | null }>) => void = () => {}
  api.editar.mock.mockImplementation(() => new Promise(r => { responder = r }))
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  await t.clique('Salvar')
  const cancelar = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Cancelar')
  assert.equal(cancelar?.disabled, true)
  await t.act(async () => { apertarEscape() })
  assert.equal(fechou(t.onOpenChange), false)
  await t.act(async () => { responder({ ok: true, dados: { aviso: null } }) })
  assert.ok(fechou(t.onOpenChange))
})

// Decisão do Luis (#51): o aviso de CNPJ diferente fica no diálogo, junto do "Configurada", não só num toast.
test('titular de outro CNPJ: o aviso aparece junto do "Configurada" ao abrir o Editar', async () => {
  await montar({ modo: 'editar', inicial: { ...GRUPO, mpOutroCnpj: true } })
  assert.equal(document.getElementById('grupo-mp-outro-cnpj')?.textContent ?? null, AVISO_OUTRO_CNPJ)
})

test('titular do mesmo CNPJ ou sem credencial: sem aviso', async () => {
  await montar({ modo: 'editar', inicial: GRUPO })
  assert.equal(document.getElementById('grupo-mp-outro-cnpj')?.textContent ?? null, null)
})

// #236/#253: contas de outro CNPJ liberadas para a tela PIX, logo abaixo da URL do mcp.ai, um campo por ID.
const COM_CHAVE = { ...GRUPO, mcpaiConfigurado: true, mcpaiResumo: 'api.mcp.ai/…abcd', mcpaiContasPixIds: ['conta-1', 'conta-2'] }
const COM_CHAVE_SEM_IDS = { ...COM_CHAVE, mcpaiContasPixIds: [] as string[] }
const camposPix = () => [...document.querySelectorAll<HTMLInputElement>('input[id^="grupo-mcpai-contas-pix-"]')]
const valoresPix = () => camposPix().map(c => c.value)
const enviado = () => api.editar.mock.calls[0].arguments[1].mcpaiContasPix

test('Editar mostra um campo por ID logo abaixo da URL do mcp.ai e envia a lista editada', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  const url = document.getElementById('grupo-mcpai')!
  const mp = document.getElementById('grupo-mp-token')!
  assert.deepEqual(valoresPix(), ['conta-1', 'conta-2'])
  assert.ok(url.compareDocumentPosition(camposPix()[0]) & 4, 'os campos vêm depois da URL do mcp.ai')
  assert.ok(camposPix()[1].compareDocumentPosition(mp) & 4, 'e antes do token do Mercado Pago')
  await t.preencher('grupo-mcpai-contas-pix-1', 'conta-3')
  await t.clique('Salvar')
  assert.equal(enviado(), 'conta-1, conta-3')
})

// #253: o campo aceita o id da conta ou o da credencial (a conexão com o banco).
test('com chave própria, a ajuda do campo diz que aceita o id da conta ou da credencial', async () => {
  await montar({ modo: 'editar', inicial: COM_CHAVE })
  assert.match(textoDaTela(), /ID da conta ou da credencial/)
})

test('Remover chave desliga os campos e o Salvar manda os ids vazios (o servidor apaga junto)', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  assert.deepEqual(camposPix().map(c => c.disabled), [false, false])
  await t.clique('Remover chave')
  assert.deepEqual(camposPix().map(c => c.disabled), [true, true])
  await t.clique('Salvar')
  const [, dados] = api.editar.mock.calls[0].arguments
  assert.deepEqual([dados.mcpaiRemover, dados.mcpaiContasPix], [true, ''])
})

test('Novo Grupo não tem os campos nem manda os ids', async () => {
  const t = await montar({ modo: 'criar', contas: [] })
  assert.equal(camposPix().length, 0)
  await preencherNovoGrupo(t)
  await t.clique('Criar grupo')
  assert.equal('mcpaiContasPix' in api.criar.mock.calls[0].arguments[0], false)
})

// Grupo na página do Open Finance (#634, PR10a): chave ligada e conversão feita. A URL e os IDs do PIX saem do diálogo e o Salvar não os manda.
const NA_PAGINA = { ...COM_CHAVE, openFinanceNaPagina: true }
const LINHA_DA_PAGINA = /Open Finance: a URL e as contas ficam na página Open Finance do grupo\./
const resumoDasIntegracoes = () => document.querySelector('details > summary')?.textContent?.replace(/\s+/g, ' ').trim()

test('grupo na página do Open Finance: sem o campo da URL, "Remover chave", os IDs nem a nota da URL; no lugar, a linha que diz onde ficam', async () => {
  await montar({ modo: 'editar', inicial: NA_PAGINA })
  // Compara texto, nunca o nó: o assert tenta imprimir o nó do JSDOM e trava o arquivo em vez de falhar.
  assert.equal(document.getElementById('grupo-mcpai')?.outerHTML ?? null, null)
  assert.equal(camposPix().length, 0)
  for (const some of ['Remover chave', 'IDs de outras contas do Open Finance', 'Adicionar conta ou credencial', 'Configurada: api.mcp.ai', 'A URL do mcp.ai é gravada cifrada']) {
    assert.ok(!textoDaTela().includes(some), some)
  }
  assert.match(textoDaTela(), LINHA_DA_PAGINA)
  assert.match(textoDaTela(), /Bling é a emissão de NF-e\./)
  assert.equal(api.rotulos.mock.callCount(), 0, 'sem a chave própria à mostra, a tela não consulta o mcp.ai')
})

test('grupo na página do Open Finance sem URL própria: o mesmo diálogo, sem o aviso de "conta global" que só serve a quem cola a URL aqui', async () => {
  await montar({ modo: 'editar', inicial: { ...NA_PAGINA, mcpaiConfigurado: false, mcpaiResumo: null, mcpaiContasPixIds: [] } })
  assert.equal(document.getElementById('grupo-mcpai')?.outerHTML ?? null, null)
  assert.doesNotMatch(textoDaTela(), /Sem chave própria/)
  assert.match(textoDaTela(), LINHA_DA_PAGINA)
})

test('grupo na página do Open Finance: o resumo das integrações não fala em Open Finance, e só Bling ou Mercado Pago o marcam como configurada', async () => {
  const semOutras: NonNullable<Props['inicial']> = { ...NA_PAGINA, mpConectado: false, mpFinal: null }
  const resumoDe = async (inicial: NonNullable<Props['inicial']>) => {
    const t = await montar({ modo: 'editar', inicial })
    const resumo = resumoDasIntegracoes()
    await t.desmontar()
    return resumo
  }
  assert.match(await resumoDe(semOutras) ?? '', /Bling, Mercado Pago$/)
  assert.match(await resumoDe({ ...semOutras, blingClientId: 'cliente-1' }) ?? '', /configurada$/)
  assert.match(await resumoDe({ ...semOutras, openFinanceNaPagina: false }) ?? '', /configurada$/, 'fora da página a chave do mcp.ai marca a integração, como sempre')
})

test('grupo na página do Open Finance: o Salvar não manda a URL, a remoção nem os IDs (hoje o vazio apagaria os IDs); o resto vai', async () => {
  const t = await montar({ modo: 'editar', inicial: NA_PAGINA })
  await t.preencher('grupo-nome', 'Nome novo')
  await t.clique('Salvar')
  assert.equal(api.editar.mock.callCount(), 1)
  const [id, dados] = api.editar.mock.calls[0].arguments
  assert.equal(id, 'g-1')
  assert.deepEqual(['mcpaiEndpointUrl', 'mcpaiRemover', 'mcpaiContasPix'].filter(campo => campo in dados), [])
  assert.deepEqual([dados.nome, dados.ativo, dados.mpToken, dados.mpRemover], ['Nome novo', true, '', false])
})

test('grupo fora da página do Open Finance e Novo Grupo: a URL, a remoção e os IDs como sempre', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  assert.notEqual(document.getElementById('grupo-mcpai'), null)
  assert.deepEqual(valoresPix(), ['conta-1', 'conta-2'])
  assert.doesNotMatch(textoDaTela(), LINHA_DA_PAGINA)
  await t.clique('Salvar')
  const [, dados] = api.editar.mock.calls[0].arguments
  assert.deepEqual([dados.mcpaiEndpointUrl, dados.mcpaiRemover, dados.mcpaiContasPix], ['', false, 'conta-1, conta-2'])
  await t.desmontar()
  await montar({ modo: 'criar', contas: [] })
  assert.ok([...document.querySelectorAll('input#grupo-mcpai')].length > 0)
})

test('recusa do servidor sobre os ids aparece no rodapé e o diálogo continua aberto', async () => {
  api.editar.mock.mockImplementation(async () => ({ ok: false, erro: 'ID de conta inválido: use só letras, números, ponto, - e _ (até 100 caracteres).' }))
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  await t.preencher('grupo-mcpai-contas-pix-0', 'conta!')
  await t.clique('Salvar')
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? '', /ID de conta inválido/)
  assert.equal(fechou(t.onOpenChange), false)
})

test('ao reabrir, os campos voltam aos ids salvos e não ao que foi digitado e abandonado', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  await t.preencher('grupo-mcpai-contas-pix-0', 'abandonado')
  await t.clique('Cancelar')
  await t.redesenhar({ modo: 'editar', inicial: COM_CHAVE, open: false, onOpenChange: t.onOpenChange })
  await t.redesenhar({ modo: 'editar', inicial: COM_CHAVE, open: true, onOpenChange: t.onOpenChange })
  assert.deepEqual(valoresPix(), ['conta-1', 'conta-2'])
})

// Achado do bot no PR #238: salvar fecha o diálogo (volta ao valor da prop antiga) e só depois o refresh traz a
// prop nova; sem ressincronizar, reabrir mostrava os ids antigos e um novo Salvar desfazia a liberação.
test('depois de salvar, quando a lista chega com os ids novos, reabrir mostra os ids novos', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  await t.preencher('grupo-mcpai-contas-pix-0', 'conta-9')
  await t.clique('Salvar')
  await t.redesenhar({ modo: 'editar', inicial: { ...COM_CHAVE, mcpaiContasPixIds: ['conta-9'] }, open: false, onOpenChange: t.onOpenChange })
  await t.redesenhar({ modo: 'editar', inicial: { ...COM_CHAVE, mcpaiContasPixIds: ['conta-9'] }, open: true, onOpenChange: t.onOpenChange })
  assert.deepEqual(valoresPix(), ['conta-9'])
})

// #253, variante (a) do protótipo: cada ID num campo próprio, com × para remover e "Adicionar conta ou credencial".
const ADICIONAR = 'Adicionar conta ou credencial'
const removerLinha = (n: number) => document.querySelector<HTMLButtonElement>(`button[aria-label="Remover ID ${n}"]`)

test('Adicionar abre um campo vazio no fim; o ID digitado nele é enviado junto', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  await t.clique(ADICIONAR)
  assert.deepEqual(valoresPix(), ['conta-1', 'conta-2', ''])
  await t.preencher('grupo-mcpai-contas-pix-2', 'cred-9')
  await t.clique('Salvar')
  assert.equal(enviado(), 'conta-1, conta-2, cred-9')
})

test('× remove só a linha dele e o Salvar não envia o ID removido', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  await t.act(async () => { clicar(removerLinha(1)) })
  assert.deepEqual(valoresPix(), ['conta-2'])
  await t.clique('Salvar')
  assert.equal(enviado(), 'conta-2')
})

test('remover todas as linhas envia vazio (o servidor apaga a lista)', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  await t.act(async () => { clicar(removerLinha(2)); clicar(removerLinha(1)) })
  assert.deepEqual(valoresPix(), [])
  await t.clique('Salvar')
  assert.equal(enviado(), '')
})

test('linha vazia ou só com espaços é ignorada, e o ID leva trim', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  await t.clique(ADICIONAR)
  await t.clique(ADICIONAR)
  await t.preencher('grupo-mcpai-contas-pix-2', '   ')
  await t.preencher('grupo-mcpai-contas-pix-0', '  conta-1  ')
  await t.clique('Salvar')
  assert.equal(enviado(), 'conta-1, conta-2')
})

test('grupo sem ID começa só com o botão Adicionar', async () => {
  await montar({ modo: 'editar', inicial: COM_CHAVE_SEM_IDS })
  assert.deepEqual(valoresPix(), [])
  assert.ok(botao(ADICIONAR), 'o botão Adicionar aparece')
})

test('grupo sem chave própria: Adicionar e × ficam desligados e a tela explica; colar a chave liga', async () => {
  const t = await montar({ modo: 'editar', inicial: { ...GRUPO, mcpaiContasPixIds: ['conta-1'] } })
  assert.equal(botao(ADICIONAR)?.disabled, true)
  assert.equal(removerLinha(1)?.disabled, true)
  assert.match(textoDaTela(), /chave própria do mcp\.ai/)
  await t.preencher('grupo-mcpai', 'https://api.mcp.ai/nova-chave')
  assert.equal(botao(ADICIONAR)?.disabled, false)
  assert.equal(removerLinha(1)?.disabled, false)
})

test('Novo Grupo não mostra o botão Adicionar', async () => {
  await montar({ modo: 'criar', contas: [] })
  assert.equal(botao(ADICIONAR) === undefined, true)
})

// #253: ao lado de cada ID, o que o mcp.ai devolve para ele na chave própria do grupo.
const rotuloDa = (n: number) => document.getElementById(`grupo-mcpai-contas-pix-${n}-rotulo`)?.textContent ?? null
const respondeCom = (dados: { id: string; texto: string }[]) => api.rotulos.mock.mockImplementation(async () => ({ ok: true, dados }))

test('cada linha mostra o rótulo do seu ID, ou "Não encontrado nesta chave", e a action recebe só o id do grupo', async () => {
  respondeCom([{ id: 'conta-1', texto: 'Banco B, conta' }])
  await montar({ modo: 'editar', inicial: COM_CHAVE })
  assert.deepEqual([rotuloDa(0), rotuloDa(1)], ['Banco B, conta', 'Não encontrado nesta chave'])
  assert.deepEqual(api.rotulos.mock.calls.map(c => c.arguments), [['g-1']])
})

test('o rótulo acompanha o que está digitado (com trim) e linha vazia não tem rótulo', async () => {
  respondeCom([{ id: 'conta-1', texto: 'Banco B, conta' }, { id: 'cred-7', texto: 'Banco C, credencial, 2 contas correntes' }])
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  await t.preencher('grupo-mcpai-contas-pix-1', '  cred-7 ')
  assert.equal(rotuloDa(1), 'Banco C, credencial, 2 contas correntes')
  await t.clique('Adicionar conta ou credencial')
  assert.equal(rotuloDa(2), null)
})

test('enquanto o mcp.ai não responde, nenhuma linha diz "Não encontrado"', async () => {
  api.rotulos.mock.mockImplementation(() => new Promise(() => {}))
  await montar({ modo: 'editar', inicial: COM_CHAVE })
  assert.equal(rotuloDa(0), null)
  assert.doesNotMatch(textoDaTela(), /Não encontrado nesta chave/)
})

test('falha da consulta: uma frase só, sem rótulo nas linhas, e os campos seguem editáveis e salvando', async () => {
  api.rotulos.mock.mockImplementation(async () => ({ ok: false, erro: 'Não foi possível consultar o mcp.ai agora.' }))
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE })
  assert.equal(textoDaTela().split('Não foi possível consultar o mcp.ai agora.').length - 1, 1)
  assert.equal(rotuloDa(0), null)
  assert.deepEqual(camposPix().map(c => c.disabled), [false, false])
  await t.preencher('grupo-mcpai-contas-pix-0', 'conta-9')
  await t.clique('Salvar')
  assert.equal(enviado(), 'conta-9, conta-2')
})

test('sem chave própria salva, e no Novo Grupo, a tela não consulta o mcp.ai', async () => {
  await montar({ modo: 'editar', inicial: { ...GRUPO, mcpaiContasPixIds: ['conta-1'] } })
  await montar({ modo: 'criar', contas: [] })
  assert.equal(api.rotulos.mock.callCount(), 0)
})

test('se a action lança em vez de devolver a recusa, a tela mostra uma frase e segue editável', async () => {
  api.rotulos.mock.mockImplementation(async () => { throw new Error('rede caiu') })
  await montar({ modo: 'editar', inicial: COM_CHAVE })
  assert.match(textoDaTela(), /Não foi possível consultar o mcp\.ai agora\./)
  assert.deepEqual(camposPix().map(c => c.disabled), [false, false])
})

// #691: a sigla sai pelos dois caminhos; o limite de 6 é o da tela, e o servidor recusa o que passar disso.
test('Sigla vai à action no Editar, e o campo aceita até 6 caracteres', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  assert.equal(document.getElementById('grupo-sigla')?.getAttribute('maxlength'), '6')
  await t.preencher('grupo-sigla', 'BH')
  await t.clique('Salvar')
  assert.equal(api.editar.mock.calls[0].arguments[1].sigla, 'BH')
})

test('Novo Grupo também envia a sigla digitada', async () => {
  const t = await montar({ modo: 'criar', contas: [] })
  await preencherNovoGrupo(t)
  await t.preencher('grupo-sigla', 'NV')
  await t.clique('Criar grupo')
  assert.equal(api.criar.mock.calls[0].arguments[0].sigla, 'NV')
})

// ─── Editar Grupo (#632, PR5b, variante A, estados 5 e 12): a seção "CNPJs do grupo" ──────────────────────────────────────────────

const COM_CNPJS = { ...GRUPO, cnpjs: [EMPRESA_A, EMPRESA_B] }
const CAMPOS_DA_EMPRESA = ['razaoSocial', 'enderecoSede', 'cidadeSede', 'comarcaForo', 'emailContador']
// O que o Salvar manda do CNPJ A sem mudança nenhuma: os 5 dados, como texto de campo.
const DADOS_DO_A = { razaoSocial: EMPRESA_A.razaoSocial, enderecoSede: EMPRESA_A.enderecoSede, cidadeSede: EMPRESA_A.cidadeSede, comarcaForo: EMPRESA_A.comarcaForo, emailContador: EMPRESA_A.emailContador }
const cartao = (id: string) => document.getElementById(`cnpj-${id}`)
const botaoDo = (id: string) => cartao(id)?.querySelector('button')
const textoDo = (id: string) => cartao(id)?.textContent
const campoDoCnpj = (id: string, nome: string) => document.getElementById(`cnpj-${id}-${nome}`)
const enviadoNoEditar = () => api.editar.mock.calls.at(-1)!.arguments[1].cnpjs
type Tela = Awaited<ReturnType<typeof montar>>
/** Clica no botão do cartão: "Editar" abre, "Fechar" recolhe. */
const alternar = (t: Tela, id: string) => t.act(async () => { clicar(botaoDo(id)) })

// No Editar só o nome é obrigatório: a frase é a que o servidor já usa, e não manda preencher o que é opcional.
test('Editar sem o nome do grupo: não chama o servidor e diz "Nome obrigatório"', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO })
  await t.preencher('grupo-nome', '   ')
  await t.clique('Salvar')
  assert.equal(api.editar.mock.callCount(), 0)
  assert.deepEqual(toast.error.mock.calls.map(c => c.arguments[0]), ['Nome obrigatório'])
})

test('Editar mostra a seção "CNPJs do grupo" com um cartão por CNPJ: razão social, número com máscara, as lojas que o usam e o botão Editar', async () => {
  await montar({ modo: 'editar', inicial: COM_CNPJS })
  assert.equal(document.getElementById('grupo-bloco-cnpjs-titulo')?.textContent, 'CNPJs do grupo')
  assert.equal(blocoDe('cnpj-c-a'), 'CNPJs do grupo')
  assert.match(textoDaTela(), /Os dados do CNPJ valem para todas as lojas que o usam\./)
  assert.equal(textoDo('c-a'), 'Horizonte Veículos Ltda.11.222.333/0001-812 lojas: Loja Centro e Loja NorteEditar')
  assert.equal(textoDo('c-b'), 'Horizonte Peças Ltda.44.555.666/0001-991 loja: Loja PeçasEditar')
  assert.deepEqual([botaoDo('c-a')?.getAttribute('aria-expanded'), botaoDo('c-b')?.getAttribute('aria-expanded')], ['false', 'false'])
})

test('o cartão junta 3 lojas com vírgula e "e"; CNPJ sem loja mostra só a contagem e abre sem o aviso; sem razão social mostra só o número', async () => {
  const tres = { ...EMPRESA_A, lojas: ['Loja Centro', 'Loja Norte', 'Loja Sul'] }
  const t = await montar({ modo: 'editar', inicial: { ...GRUPO, cnpjs: [tres, { ...EMPRESA_B, lojas: [], razaoSocial: null }] } })
  assert.equal(textoDo('c-a'), 'Horizonte Veículos Ltda.11.222.333/0001-813 lojas: Loja Centro, Loja Norte e Loja SulEditar')
  assert.equal(textoDo('c-b'), '44.555.666/0001-990 lojasEditar')
  await alternar(t, 'c-b')
  assert.equal(cartao('c-b')?.querySelector('[role="note"]')?.textContent, undefined)
})

test('Editar no cartão abre o formulário do CNPJ: Fechar, o aviso das lojas, o número só leitura com cadeado e os 5 campos com os dados salvos', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CNPJS })
  await alternar(t, 'c-a')
  assert.equal(botaoDo('c-a')?.textContent, 'Fechar')
  assert.equal(botaoDo('c-a')?.getAttribute('aria-expanded'), 'true')
  assert.equal(cartao('c-a')?.querySelector('[role="note"]')?.textContent, 'Estes dados valem para as 2 lojas que usam este CNPJ: Loja Centro e Loja Norte.')
  // O número não tem campo para digitar: é um bloco de leitura, com o cadeado e o rótulo "CNPJ".
  assert.equal(campoDoCnpj('c-a', 'cnpj')?.tagName, 'DIV')
  assert.equal(campoDoCnpj('c-a', 'cnpj')?.textContent, '11.222.333/0001-81')
  assert.ok(campoDoCnpj('c-a', 'cnpj')?.querySelector('svg'), 'o cadeado')
  assert.equal(document.getElementById('cnpj-c-a-cnpj-rotulo')?.textContent, 'CNPJ')
  const campos = CAMPOS_DA_EMPRESA.map(c => `cnpj-c-a-${c}`)
  assert.deepEqual([...cartao('c-a')!.querySelectorAll('input')].map(i => i.id), campos)
  assert.deepEqual(valoresDe(campos), Object.values(DADOS_DO_A))
  // O outro cartão segue fechado.
  assert.equal(botaoDo('c-b')?.textContent, 'Editar')
  assert.equal(cartao('c-b')?.querySelector('input')?.id, undefined)
})

test('o aviso do cartão diz "a loja que usa este CNPJ" com 1 loja', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CNPJS })
  await alternar(t, 'c-b')
  assert.equal(cartao('c-b')?.querySelector('[role="note"]')?.textContent, 'Estes dados valem para a loja que usa este CNPJ: Loja Peças.')
})

test('ajuda sob o número: com a chave desligada para o grupo, só "O número do CNPJ não muda."; ligada, o texto aprovado inteiro', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CNPJS })
  await alternar(t, 'c-a')
  assert.equal(campoDoCnpj('c-a', 'cnpj')?.nextElementSibling?.textContent, 'O número do CNPJ não muda.')
  await t.redesenhar({ modo: 'editar', inicial: { ...COM_CNPJS, variosCnpjs: true }, open: true, onOpenChange: t.onOpenChange })
  assert.equal(campoDoCnpj('c-a', 'cnpj')?.nextElementSibling?.textContent, 'O número do CNPJ não muda. Se foi digitado errado, cadastre o CNPJ certo e troque as lojas que usam este.')
})

test('Fechar só recolhe o cartão: o que foi digitado fica, aparece como razão social no cartão fechado e volta ao reabrir, e o Salvar do rodapé grava', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CNPJS })
  await alternar(t, 'c-a')
  await t.preencher('cnpj-c-a-razaoSocial', 'Horizonte Nova Razão Ltda.')
  await alternar(t, 'c-a')

  assert.equal(botaoDo('c-a')?.textContent, 'Editar')
  assert.equal(cartao('c-a')?.querySelector('input')?.id, undefined)
  assert.ok(textoDo('c-a')?.startsWith('Horizonte Nova Razão Ltda.'))
  assert.equal(api.editar.mock.callCount(), 0)
  await alternar(t, 'c-a')
  assert.equal((campoDoCnpj('c-a', 'razaoSocial') as HTMLInputElement).value, 'Horizonte Nova Razão Ltda.')
  await t.clique('Salvar')
  assert.deepEqual(enviadoNoEditar(), [{ id: 'c-a', ...DADOS_DO_A, razaoSocial: 'Horizonte Nova Razão Ltda.' }])
})

test('Salvar sem mexer nos CNPJs manda a lista vazia; mexer e voltar ao que estava também não é mudança', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CNPJS })
  await t.clique('Salvar')
  assert.deepEqual(enviadoNoEditar(), [])

  await alternar(t, 'c-a')
  await t.preencher('cnpj-c-a-razaoSocial', 'outra')
  await t.preencher('cnpj-c-a-razaoSocial', EMPRESA_A.razaoSocial)
  await t.clique('Salvar')
  assert.deepEqual(enviadoNoEditar(), [])
})

test('Salvar manda só os CNPJs que a pessoa mudou, e sempre os 5 campos dele (o vazio vai como texto vazio)', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CNPJS })
  await alternar(t, 'c-b')
  await t.preencher('cnpj-c-b-cidadeSede', 'Vila Nova')
  await t.clique('Salvar')
  assert.deepEqual(enviadoNoEditar(), [{ id: 'c-b', razaoSocial: 'Horizonte Peças Ltda.', enderecoSede: '', cidadeSede: 'Vila Nova', comarcaForo: '', emailContador: '' }])
  assert.ok(fechou(t.onOpenChange))
})

test('Cancelar e Esc descartam o que foi digitado nos cartões; ao reabrir, o cartão mostra o que está salvo', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CNPJS })
  for (const sair of [() => t.clique('Cancelar'), () => t.act(async () => { apertarEscape() })]) {
    await alternar(t, 'c-a')
    await t.preencher('cnpj-c-a-razaoSocial', 'Abandonada')
    await sair()
    await t.redesenhar({ modo: 'editar', inicial: COM_CNPJS, open: false, onOpenChange: t.onOpenChange })
    await t.redesenhar({ modo: 'editar', inicial: COM_CNPJS, open: true, onOpenChange: t.onOpenChange })
    assert.doesNotMatch(textoDaTela(), /Abandonada/)
    assert.ok(textoDo('c-a')?.startsWith(EMPRESA_A.razaoSocial))
    api.editar.mock.resetCalls()
    await t.clique('Salvar')
    assert.deepEqual(enviadoNoEditar(), [])
  }
})

// O diálogo segue montado quando a lista é recarregada depois do Salvar: sem acompanhar os dados salvos, reabrir mostraria os antigos.
test('depois de salvar, quando a lista chega com os dados novos, reabrir mostra os dados novos, e o Salvar não os manda de novo', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CNPJS })
  await alternar(t, 'c-a')
  await t.preencher('cnpj-c-a-razaoSocial', 'Horizonte Nova Razão Ltda.')
  await t.clique('Salvar')
  const recarregada = { ...COM_CNPJS, cnpjs: [{ ...EMPRESA_A, razaoSocial: 'Horizonte Nova Razão Ltda.' }, EMPRESA_B] }
  await t.redesenhar({ modo: 'editar', inicial: recarregada, open: false, onOpenChange: t.onOpenChange })
  await t.redesenhar({ modo: 'editar', inicial: recarregada, open: true, onOpenChange: t.onOpenChange })

  assert.ok(textoDo('c-a')?.startsWith('Horizonte Nova Razão Ltda.'))
  api.editar.mock.resetCalls()
  await t.clique('Salvar')
  assert.deepEqual(enviadoNoEditar(), [])
})

// Lista de grupos (#632, PR5c): na tabela o botão é só o ícone (title "Editar"); no cartão do celular, com o texto "Editar". Os dois abrem o mesmo diálogo.
test('o botão Editar da lista: só o ícone na tabela, ícone e texto no cartão do celular, e os dois abrem o Editar Grupo', async () => {
  const { EditarGrupoButton } = await import('./grupo-dialog')
  for (const comTexto of [false, true]) {
    const t = await montarDialogo(EditarGrupoButton, { grupo: GRUPO, comTexto })
    montados.push(t.desmontar)
    const iconeSo = document.querySelector('button[title="Editar"]')
    assert.equal(botao('Editar') !== undefined, comTexto, `texto "Editar" visível: ${comTexto}`)
    assert.equal(iconeSo !== null, !comTexto, `só o ícone, com title: ${!comTexto}`)

    await t.act(async () => { clicar(comTexto ? botao('Editar') : iconeSo) })
    assert.equal(dialogoAberto(), true)
    assert.match(textoDaTela(), /Editar Grupo/)
    await t.act(async () => { apertarEscape() })
    await esperar(DEPOIS_DA_ANIMACAO_MS)
    await t.desmontar()
  }
})

// "Cadastrar CNPJ" (#632, PR5c, D6): só com a chave de vários CNPJs ligada para o grupo. O clique abre um cartão novo no fim da lista, com os 6 campos;
// o Salvar do rodapé o grava junto com o resto (um CNPJ novo por Salvar), e o CNPJ nasce sem loja.
const COM_CHAVE_DE_CNPJS = { ...COM_CNPJS, variosCnpjs: true }
const CADASTRAR = 'Cadastrar CNPJ'
const CAMPOS_DO_CNPJ_NOVO = ['cnpj', ...CAMPOS_DA_EMPRESA]
const idsDoCartaoNovo = CAMPOS_DO_CNPJ_NOVO.map(c => `cnpj-novo-${c}`)
const cartaoNovo = () => document.getElementById('cnpj-novo')
// Booleanos, nunca o nó: o assert tenta imprimir o nó do JSDOM e trava o arquivo em vez de falhar.
const temCartaoNovo = () => cartaoNovo() !== null
const temBotaoCadastrar = () => botao(CADASTRAR) !== undefined
const DIGITADO_NO_NOVO = {
  cnpj: '00.000.001/0001-00', razaoSocial: 'Horizonte Serviços Ltda.', enderecoSede: 'Rua Nova, 30', cidadeSede: 'Vila Nova', comarcaForo: 'Vila Nova, Minas Gerais', emailContador: 'novo@horizonte.example',
}
const enviadoNoCnpjNovo = () => api.editar.mock.calls.at(-1)!.arguments[1].cnpjNovo
const digitarNoCartaoNovo = async (t: Tela, dados: Record<string, string> = DIGITADO_NO_NOVO) => {
  for (const [campo, valor] of Object.entries(dados)) await t.preencher(`cnpj-novo-${campo}`, valor)
}
const abrirCartaoNovo = (t: Tela) => t.clique(CADASTRAR)

test('"Cadastrar CNPJ" só aparece no Editar com a chave ligada para o grupo; no Novo Grupo e com a chave desligada, não', async () => {
  const sem = await montar({ modo: 'editar', inicial: COM_CNPJS })
  assert.equal(temBotaoCadastrar(), false)
  await sem.redesenhar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS, open: true, onOpenChange: sem.onOpenChange })
  assert.equal(temBotaoCadastrar(), true)
  await sem.desmontar()

  await montar({ modo: 'criar', contas: [] })
  assert.equal(temBotaoCadastrar(), false)
})

test('o botão fica depois dos cartões; o clique abre o cartão novo no fim da lista, com os 6 campos vazios, o aviso de sem loja e o botão Desistir', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
  assert.equal(temCartaoNovo(), false)
  assert.ok(cartao('c-b')!.compareDocumentPosition(botao(CADASTRAR)!) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'o botão vem depois do último cartão')

  await abrirCartaoNovo(t)

  assert.ok(cartao('c-b')!.compareDocumentPosition(cartaoNovo()!) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'o cartão novo vem depois do último cartão')
  assert.deepEqual([...cartaoNovo()!.querySelectorAll('input')].map(i => i.id), idsDoCartaoNovo)
  assert.deepEqual(valoresDe(idsDoCartaoNovo), ['', '', '', '', '', ''])
  // O número é digitado aqui (nos cartões salvos ele é só leitura), e o cursor já fica nele.
  assert.equal(document.getElementById('cnpj-novo-cnpj')?.tagName, 'INPUT')
  assert.equal(document.activeElement?.id, 'cnpj-novo-cnpj')
  assert.equal(cartaoNovo()!.querySelector('[role="note"]')?.textContent, 'O CNPJ novo fica sem loja até você criar ou trocar uma loja para ele.')
  assert.ok(botao('Desistir'))
  // Um CNPJ novo por Salvar: enquanto o cartão está aberto, o botão não se repete.
  assert.equal(temBotaoCadastrar(), false)
})

test('Salvar com o cartão novo envia o CNPJ novo, com os 6 campos como digitados, junto com os CNPJs mudados; sem o cartão, o pedido não leva "cnpjNovo"', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
  await t.clique('Salvar')
  assert.equal('cnpjNovo' in api.editar.mock.calls.at(-1)!.arguments[1], false)

  await alternar(t, 'c-b')
  await t.preencher('cnpj-c-b-cidadeSede', 'Vila Nova')
  await abrirCartaoNovo(t)
  await digitarNoCartaoNovo(t)
  await t.clique('Salvar')

  assert.deepEqual(enviadoNoCnpjNovo(), DIGITADO_NO_NOVO)
  assert.deepEqual((enviadoNoEditar() as { id: string }[]).map(c => c.id), ['c-b'])
  assert.ok(fechou(t.onOpenChange))
})

// Só o número é obrigatório no cartão novo; os outros 5 campos são opcionais, então a frase não manda preenchê-los (como o "Nome obrigatório" do Editar).
test('cartão novo sem o número: não chama o servidor e diz "CNPJ obrigatório"', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
  await abrirCartaoNovo(t)
  await t.preencher('cnpj-novo-razaoSocial', 'Sem número Ltda.')
  await t.clique('Salvar')
  assert.equal(api.editar.mock.callCount(), 0)
  assert.deepEqual(toast.error.mock.calls.map(c => c.arguments[0]), ['CNPJ obrigatório'])
})

test('Desistir fecha o cartão novo, o botão Cadastrar CNPJ volta, o Salvar não manda o CNPJ, e abrir de novo mostra o cartão vazio', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
  await abrirCartaoNovo(t)
  await digitarNoCartaoNovo(t)
  await t.clique('Desistir')

  assert.equal(temCartaoNovo(), false)
  assert.equal(temBotaoCadastrar(), true)
  // Quem usa teclado ou leitor de tela não perde o lugar no formulário: o foco vai ao botão que reapareceu (booleano: o nó imprime e trava o JSDOM).
  assert.equal(document.activeElement === botao(CADASTRAR), true)
  await t.clique('Salvar')
  assert.equal('cnpjNovo' in api.editar.mock.calls.at(-1)!.arguments[1], false)

  await abrirCartaoNovo(t)
  assert.deepEqual(valoresDe(idsDoCartaoNovo), ['', '', '', '', '', ''])
})

// Guarda: só o Desistir devolve o foco ao botão. Cancelar e Salvar fecham o diálogo, e o foco não é puxado para dentro dele.
test('o foco não vai ao botão Cadastrar CNPJ quando o cartão novo some por Cancelar ou por Salvar', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
  for (const sair of ['Cancelar', 'Salvar']) {
    await abrirCartaoNovo(t)
    await digitarNoCartaoNovo(t)
    await t.clique(sair)

    assert.equal(temCartaoNovo(), false)
    assert.equal(temBotaoCadastrar(), true)
    assert.equal(document.activeElement === botao(CADASTRAR), false, sair)
  }
})

// Salvar não tem volta: o pedido já levou o CNPJ novo, e fechar o cartão no meio mostraria que a pessoa desistiu de um CNPJ que vai nascer.
test('enquanto salva, Desistir fica desabilitado, como o Cancelar: o clique não fecha o cartão novo; fecha quando o servidor responde', async () => {
  let responder: (r: ResultadoAction<{ aviso: string | null }>) => void = () => {}
  api.editar.mock.mockImplementation(() => new Promise(r => { responder = r }))
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
  await abrirCartaoNovo(t)
  await digitarNoCartaoNovo(t)
  assert.equal(botao('Desistir')?.disabled, false)
  await t.clique('Salvar')

  assert.equal(botao('Cancelar')?.disabled, true)
  assert.equal(botao('Desistir')?.disabled, true)
  await t.clique('Desistir')
  assert.equal(temCartaoNovo(), true)
  assert.deepEqual(valoresDe(idsDoCartaoNovo), Object.values(DIGITADO_NO_NOVO))
  assert.deepEqual(enviadoNoCnpjNovo(), DIGITADO_NO_NOVO)

  await t.act(async () => { responder({ ok: true, dados: { aviso: null } }) })
  assert.ok(fechou(t.onOpenChange))
  assert.equal(temCartaoNovo(), false)
})

test('Cancelar e Esc descartam o cartão novo e o que foi digitado nele; ao reabrir, sem o cartão e com o botão, e o Salvar não manda o CNPJ', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
  for (const sair of [() => t.clique('Cancelar'), () => t.act(async () => { apertarEscape() })]) {
    await abrirCartaoNovo(t)
    await digitarNoCartaoNovo(t)
    await sair()
    await t.redesenhar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS, open: false, onOpenChange: t.onOpenChange })
    await t.redesenhar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS, open: true, onOpenChange: t.onOpenChange })

    assert.equal(temCartaoNovo(), false)
    assert.doesNotMatch(textoDaTela(), /Horizonte Serviços/)
    assert.equal(temBotaoCadastrar(), true)
    api.editar.mock.resetCalls()
    await t.clique('Salvar')
    assert.equal('cnpjNovo' in api.editar.mock.calls.at(-1)!.arguments[1], false)
  }
})

// O diálogo segue montado quando a lista é recarregada depois do Salvar: o cartão novo some e o CNPJ criado aparece como um cartão da lista.
test('depois de salvar o CNPJ novo, quando a lista chega com ele, o cartão novo não volta, o CNPJ é um cartão da lista e o Salvar não o manda de novo', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
  await abrirCartaoNovo(t)
  await digitarNoCartaoNovo(t)
  await t.clique('Salvar')
  assert.ok(fechou(t.onOpenChange))
  const criado = { id: 'c-c', cnpj: '00000001000100', razaoSocial: DIGITADO_NO_NOVO.razaoSocial, enderecoSede: DIGITADO_NO_NOVO.enderecoSede, cidadeSede: DIGITADO_NO_NOVO.cidadeSede,
    comarcaForo: DIGITADO_NO_NOVO.comarcaForo, emailContador: DIGITADO_NO_NOVO.emailContador, lojas: [] }
  const recarregada = { ...COM_CHAVE_DE_CNPJS, cnpjs: [EMPRESA_A, EMPRESA_B, criado] }
  await t.redesenhar({ modo: 'editar', inicial: recarregada, open: false, onOpenChange: t.onOpenChange })
  await t.redesenhar({ modo: 'editar', inicial: recarregada, open: true, onOpenChange: t.onOpenChange })

  assert.equal(temCartaoNovo(), false)
  assert.equal(textoDo('c-c'), 'Horizonte Serviços Ltda.00.000.001/0001-000 lojasEditar')
  assert.equal(temBotaoCadastrar(), true)
  api.editar.mock.resetCalls()
  await t.clique('Salvar')
  assert.equal('cnpjNovo' in api.editar.mock.calls.at(-1)!.arguments[1], false)
  assert.deepEqual(enviadoNoEditar(), [])
})

// A recusa sobre o número do CNPJ novo deixa em vermelho só o campo do cartão novo (os cartões salvos não têm campo de número), além da faixa do rodapé.
const RECUSAS_DO_EDITAR_SOBRE_O_NUMERO = [
  'O CNPJ não é válido. Confira os números.',
  'Este CNPJ já está em outro grupo. Cada CNPJ fica em um grupo só.',
  'Este CNPJ já é deste grupo. Ele já aparece na lista de CNPJs.',
]
for (const frase of RECUSAS_DO_EDITAR_SOBRE_O_NUMERO) {
  test(`recusa do servidor sobre o CNPJ novo (${frase}): só o campo do número do cartão novo fica em vermelho, o digitado fica, e mudar um campo dele tira a frase`, async () => {
    api.editar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
    const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
    await abrirCartaoNovo(t)
    await digitarNoCartaoNovo(t)
    assert.deepEqual(camposEmVermelho(), [])
    await t.clique('Salvar')

    assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)
    assert.deepEqual(camposEmVermelho(), ['cnpj-novo-cnpj'])
    assert.equal(fechou(t.onOpenChange), false)
    assert.deepEqual(valoresDe(idsDoCartaoNovo), Object.values(DIGITADO_NO_NOVO))

    await t.preencher('cnpj-novo-cnpj', '00.000.002/0001-00')
    assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined)
    assert.deepEqual(camposEmVermelho(), [])
  })
}

test('recusa do servidor sobre outro assunto no Editar com o cartão novo: a frase fica na faixa e o número do cartão novo não fica em vermelho', async () => {
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
  await abrirCartaoNovo(t)
  await digitarNoCartaoNovo(t)
  for (const frase of ['Este grupo usa um CNPJ só. A loja usa ele.', 'O pedido está incompleto ou desatualizado. Recarregue a página e tente de novo.']) {
    api.editar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
    await t.clique('Salvar')
    assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)
    assert.deepEqual(camposEmVermelho(), [], frase)
  }
})

test('Desistir depois de uma recusa sobre o número tira a frase e o vermelho', async () => {
  api.editar.mock.mockImplementation(async () => ({ ok: false, erro: RECUSAS_DO_EDITAR_SOBRE_O_NUMERO[0] }))
  const t = await montar({ modo: 'editar', inicial: COM_CHAVE_DE_CNPJS })
  await abrirCartaoNovo(t)
  await digitarNoCartaoNovo(t)
  await t.clique('Salvar')
  assert.deepEqual(camposEmVermelho(), ['cnpj-novo-cnpj'])

  await t.clique('Desistir')
  assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined)
  assert.deepEqual(camposEmVermelho(), [])
})

// D2: Cancelar descarta tudo. Nome, sigla, "Grupo ativo" e Bling também: o diálogo segue montado entre aberturas, e quem desmarcou
// "Grupo ativo", cancelou e reabriu para corrigir uma razão social desativava o grupo no Salvar. O Client Secret do Bling não volta para a tela (#1035):
// a tela só sabe que há um salvo, o campo abre vazio, e vazio no Salvar manda "manter".
const GRUPO_COM_BLING = { ...GRUPO, sigla: 'GEX', blingClientId: 'bling-id', blingSecretConfigurado: true }
const SALVO_NA_TELA = { nome: 'Grupo Exemplo', sigla: 'GEX', ativo: true, blingClientId: 'bling-id', blingClientSecret: '' }
const SALVO_DO_GRUPO = { ...SALVO_NA_TELA, blingRemover: false }
const doGrupoNaTela = () => ({
  nome: (document.getElementById('grupo-nome') as HTMLInputElement).value,
  sigla: (document.getElementById('grupo-sigla') as HTMLInputElement).value,
  ativo: (document.getElementById('ativo') as HTMLInputElement).checked,
  blingClientId: blingDe('Bling: Client ID').value,
  blingClientSecret: blingDe('Bling: Client Secret').value,
})
const doGrupoEnviado = () => {
  const { nome, sigla, ativo, blingClientId, blingClientSecret, blingRemover } = api.editar.mock.calls.at(-1)!.arguments[1]
  return { nome, sigla, ativo, blingClientId, blingClientSecret, blingRemover }
}
async function digitarNoGrupo(t: Tela, v: { nome: string; sigla: string; blingClientId: string; blingClientSecret: string }) {
  await t.preencher('grupo-nome', v.nome)
  await t.preencher('grupo-sigla', v.sigla)
  await digitar(blingDe('Bling: Client ID'), v.blingClientId)
  await digitar(blingDe('Bling: Client Secret'), v.blingClientSecret)
  await t.act(async () => { clicar(document.getElementById('ativo')) })
}

test('Cancelar e Esc descartam o nome, a sigla, "Grupo ativo" e o Bling digitados no Editar; reabrir mostra o que está salvo (o Secret, vazio), e o Salvar manda o salvo', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO_COM_BLING })
  for (const sair of [() => t.clique('Cancelar'), () => t.act(async () => { apertarEscape() })]) {
    await digitarNoGrupo(t, { nome: 'Abandonado', sigla: 'ZZ', blingClientId: 'id-abandonado', blingClientSecret: 'segredo-abandonado' })
    assert.equal((document.getElementById('ativo') as HTMLInputElement).checked, false, 'o teste desmarcou o Grupo ativo')
    await sair()
    await t.redesenhar({ modo: 'editar', inicial: GRUPO_COM_BLING, open: false, onOpenChange: t.onOpenChange })
    await t.redesenhar({ modo: 'editar', inicial: GRUPO_COM_BLING, open: true, onOpenChange: t.onOpenChange })
    assert.deepEqual(doGrupoNaTela(), SALVO_NA_TELA)
    api.editar.mock.resetCalls()
    await t.clique('Salvar')
    assert.deepEqual(doGrupoEnviado(), SALVO_DO_GRUPO)
  }
})

// O diálogo segue montado até a lista recarregar: sem acompanhar o que ficou salvo, reabrir mostraria o antigo (ou o digitado, que o
// servidor ajusta: nome e Bling aparados, sigla em maiúsculas). O Secret gravado nunca volta: reabrir mostra o campo vazio.
test('depois de salvar, quando a lista chega com o que o servidor gravou, reabrir mostra o gravado (o Secret, vazio) e o Salvar manda isso', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO_COM_BLING })
  await digitarNoGrupo(t, { nome: '  Grupo Renomeado ', sigla: 'vm', blingClientId: ' novo-id ', blingClientSecret: ' novo-segredo ' })
  await t.clique('Salvar')
  assert.equal(api.editar.mock.calls[0].arguments[1].blingClientSecret, ' novo-segredo ', 'o digitado vai ao servidor, que apara')
  const gravado = { nome: 'Grupo Renomeado', sigla: 'VM', ativo: false, blingClientId: 'novo-id' }
  const recarregada = { ...GRUPO_COM_BLING, ...gravado }
  await t.redesenhar({ modo: 'editar', inicial: recarregada, open: false, onOpenChange: t.onOpenChange })
  await t.redesenhar({ modo: 'editar', inicial: recarregada, open: true, onOpenChange: t.onOpenChange })
  assert.deepEqual(doGrupoNaTela(), { ...gravado, blingClientSecret: '' })
  api.editar.mock.resetCalls()
  await t.clique('Salvar')
  assert.deepEqual(doGrupoEnviado(), { ...gravado, blingClientSecret: '', blingRemover: false })
})

// #1035: o Client Secret do Bling é tratado como a chave do mcp.ai e o token do Mercado Pago: a tela só sabe que há um salvo.
const blingSecret = () => blingDe('Bling: Client Secret')
/** O que fica junto do campo do Secret: a linha "Configurado", o Remover e as dicas. */
const ladoDoSecret = () => blingSecret().parentElement!
const botaoDoBling = (texto: string) => botaoNoBloco(ladoDoSecret(), texto)

test('Bling com Secret salvo: o campo abre vazio com a dica de manter, a tela diz "Configurado" e oferece "Remover credencial"; o Salvar sem mexer manda vazio e sem remoção', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO_COM_BLING })
  assert.equal(blingSecret().value, '')
  assert.equal(blingSecret().placeholder, 'Deixe em branco para manter o atual')
  assert.match(ladoDoSecret().textContent ?? '', /Configurado/)
  assert.ok(botaoDoBling('Remover credencial'))
  assert.equal(blingDe('Bling: Client ID').value, 'bling-id', 'o Client ID não é segredo e segue visível')
  await t.clique('Salvar')
  const { blingClientId, blingClientSecret, blingRemover } = api.editar.mock.calls[0].arguments[1]
  assert.deepEqual([blingClientId, blingClientSecret, blingRemover], ['bling-id', '', false])
})

test('Bling sem Secret salvo, e o Novo Grupo: sem "Configurado" nem "Remover credencial", e o campo sem a dica de manter', async () => {
  const casos: Omit<Props, 'open' | 'onOpenChange'>[] = [{ modo: 'editar', inicial: GRUPO }, { modo: 'criar', contas: [] }]
  for (const props of casos) {
    const t = await montar(props)
    assert.doesNotMatch(ladoDoSecret().textContent ?? '', /Configurado/)
    assert.equal(botaoDoBling('Remover credencial') === undefined, true, 'o Bling sem Secret salvo não oferece Remover credencial')
    assert.equal(blingSecret().placeholder, '')
    await t.desmontar()
  }
})

test('Bling: o Secret digitado vai no Salvar, sem pedir remoção', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO_COM_BLING })
  await digitar(blingSecret(), 'segredo-novo')
  await t.clique('Salvar')
  const { blingClientSecret, blingRemover } = api.editar.mock.calls[0].arguments[1]
  assert.deepEqual([blingClientSecret, blingRemover], ['segredo-novo', false])
})

test('Remover o Bling: o título avisa, o Client ID e o Secret travam, o que estava digitado some e o Salvar manda a remoção; "Cancelar remoção" desfaz', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO_COM_BLING })
  await digitar(blingSecret(), 'segredo-que-sera-descartado')
  await apertar(t, botaoDoBling('Remover credencial'))
  assert.match(resumoDasIntegracoes() ?? '', /credencial do Bling será removida/)
  assert.match(textoDaTela(), /O Client ID e o Client Secret serão apagados ao salvar/)
  assert.deepEqual([blingSecret().value, blingSecret().disabled, blingDe('Bling: Client ID').disabled], ['', true, true])

  await apertar(t, botaoDoBling('Cancelar remoção'))
  assert.doesNotMatch(resumoDasIntegracoes() ?? '', /será removida/)
  assert.doesNotMatch(textoDaTela(), /serão apagados ao salvar/)
  assert.deepEqual([blingSecret().disabled, blingDe('Bling: Client ID').disabled], [false, false])

  await apertar(t, botaoDoBling('Remover credencial'))
  await t.clique('Salvar')
  const { blingClientId, blingClientSecret, blingRemover } = api.editar.mock.calls[0].arguments[1]
  assert.deepEqual([blingClientId, blingClientSecret, blingRemover], ['bling-id', '', true])
})

test('Remover o Bling e o Mercado Pago juntos: o título diz as duas remoções', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO_COM_BLING })
  await apertar(t, botaoDoBling('Remover credencial'))
  await apertar(t, botaoDoMp('Remover credencial'))
  assert.match(resumoDasIntegracoes() ?? '', /credencial do Mercado Pago e credencial do Bling serão removidas/)
})

test('Remover o Bling e Cancelar: reabrir mostra o Bling como antes, sem remoção pendente, e o Salvar não a manda', async () => {
  const t = await montar({ modo: 'editar', inicial: GRUPO_COM_BLING })
  await apertar(t, botaoDoBling('Remover credencial'))
  await t.clique('Cancelar')
  await t.redesenhar({ modo: 'editar', inicial: GRUPO_COM_BLING, open: false, onOpenChange: t.onOpenChange })
  await t.redesenhar({ modo: 'editar', inicial: GRUPO_COM_BLING, open: true, onOpenChange: t.onOpenChange })
  assert.doesNotMatch(resumoDasIntegracoes() ?? '', /será removida/)
  assert.ok(botaoDoBling('Remover credencial'))
  assert.equal(blingSecret().disabled, false)
  await t.clique('Salvar')
  assert.equal(api.editar.mock.calls[0].arguments[1].blingRemover, false)
})

// Guarda (decisão do Maestro no PR5a): só o Editar descarta; o Novo Grupo mantém o digitado depois de Cancelar.
test('Novo Grupo: Cancelar e reabrir mantém o nome, a sigla e o "Grupo ativo" digitados', async () => {
  const t = await montar({ modo: 'criar', contas: [] })
  await t.preencher('grupo-nome', 'Rascunho')
  await t.preencher('grupo-sigla', 'RS')
  await t.act(async () => { clicar(document.getElementById('ativo')) })
  await t.clique('Cancelar')
  await t.redesenhar({ modo: 'criar', contas: [], open: false, onOpenChange: t.onOpenChange })
  await t.redesenhar({ modo: 'criar', contas: [], open: true, onOpenChange: t.onOpenChange })
  assert.deepEqual([doGrupoNaTela().nome, doGrupoNaTela().sigla, doGrupoNaTela().ativo], ['Rascunho', 'RS', false])
})

test('recusa do servidor ao salvar: a frase fica à vista, o diálogo continua aberto, o que foi digitado fica nos cartões e o Salvar de novo manda o mesmo', async () => {
  api.editar.mock.mockImplementation(async () => ({ ok: false, erro: 'CNPJ não encontrado neste grupo.' }))
  const t = await montar({ modo: 'editar', inicial: COM_CNPJS })
  await alternar(t, 'c-a')
  await t.preencher('cnpj-c-a-razaoSocial', 'Horizonte Nova Razão Ltda.')
  await t.clique('Salvar')

  assert.equal(document.querySelector('[role="alert"]')?.textContent, 'CNPJ não encontrado neste grupo.')
  assert.equal(fechou(t.onOpenChange), false)
  assert.equal((campoDoCnpj('c-a', 'razaoSocial') as HTMLInputElement).value, 'Horizonte Nova Razão Ltda.')
  await t.clique('Salvar')
  assert.equal(api.editar.mock.callCount(), 2)
  assert.deepEqual(api.editar.mock.calls[1].arguments[1].cnpjs, api.editar.mock.calls[0].arguments[1].cnpjs)
})

// ─── Novo Grupo (#632, PR5a, variante A): o grupo, o CNPJ da empresa e a 1ª loja num diálogo só ──────────────────────────────────

const AVISO_CEP = 'Grupo criado, mas não foi possível localizar o CEP da loja no mapa. O frete não poderá ser calculado até ajustar o endereço.'
const titulosDosBlocos = () => [...document.querySelectorAll('p')].map(p => p.textContent).filter(t => ['Grupo', 'CNPJ da empresa', 'Primeira loja'].includes(t ?? ''))

test('Novo Grupo tem 3 blocos (Grupo, CNPJ da empresa, Primeira loja) e o botão Criar grupo, sem os campos que o Editar tem', async () => {
  await montar({ modo: 'criar', contas: [] })
  assert.deepEqual(titulosDosBlocos(), ['Grupo', 'CNPJ da empresa', 'Primeira loja'])
  assert.match(textoDaTela(), /O grupo não tem CNPJ próprio: o CNPJ fica na loja\. Todo grupo nasce com um CNPJ e a primeira loja\./)
  assert.ok(botao('Criar grupo'), 'o botão tem o texto aprovado')
  assert.doesNotMatch(textoDaTela(), /Dados para contrato/)
  assert.equal(document.getElementById('grupo-cnpj')?.outerHTML, undefined, 'o CNPJ do Novo Grupo é o do bloco da empresa, não o campo do Editar')
})

// Leitor de tela: o "Nome" do grupo e o da loja têm o mesmo nome acessível no mesmo diálogo; o bloco (role="group" com o título por nome) diz de quem é cada um.
const blocoDe = (id: string) => {
  const bloco = document.getElementById(id)?.closest('[role="group"]')
  return document.getElementById(bloco?.getAttribute('aria-labelledby') ?? '')?.textContent
}

test('Novo Grupo: cada bloco é um grupo com o título por nome, e o "Nome" do grupo e o da loja ficam em blocos diferentes', async () => {
  await montar({ modo: 'criar', contas: [] })
  const campos = ['grupo-nome', 'grupo-sigla', 'grupo-conta', 'ativo', 'grupo-cnpj-cnpj', 'grupo-cnpj-emailContador', 'grupo-loja-nome', 'grupo-loja-cep']
  assert.deepEqual(campos.map(blocoDe), ['Grupo', 'Grupo', 'Grupo', 'Grupo', 'CNPJ da empresa', 'CNPJ da empresa', 'Primeira loja', 'Primeira loja'])
})

// O grupo não guarda CNPJ nem dados fiscais (#632): o Editar perde o CNPJ e os "Dados para contrato" e continua sem os blocos do Novo Grupo.
test('Editar não tem o CNPJ nem os dados para contrato do grupo, e segue sem os blocos do Novo Grupo', async () => {
  await montar({ modo: 'editar', inicial: GRUPO })
  assert.equal(document.getElementById('grupo-cnpj')?.outerHTML, undefined)
  assert.doesNotMatch(textoDaTela(), /Dados para contrato|Razão social|Endereço da sede|Comarca do foro|envio de contrato para assinatura/)
  assert.deepEqual(titulosDosBlocos(), [])
  assert.deepEqual(['grupo-nome', 'grupo-sigla'].map(id => document.getElementById(id)?.closest('[role="group"]')?.tagName), [undefined, undefined], 'o Editar não tem bloco com nome')
  assert.equal(document.getElementById('grupo-loja-nome')?.outerHTML, undefined)
  assert.ok(botao('Salvar'))
})

test('Novo Grupo mostra a ajuda da Cidade da sede que o CNPJ da loja também usa', async () => {
  // Import dinâmico: o componente carrega a biblioteca de UI, que precisa do JSDOM (montarDom) já de pé.
  const { AJUDA_CIDADE_DA_SEDE } = await import('../../components/campos-do-cnpj')
  await montar({ modo: 'criar', contas: [] })
  assert.ok(textoDaTela().includes(AJUDA_CIDADE_DA_SEDE))
})

test('Novo Grupo envia o grupo, o CNPJ da empresa e a 1ª loja num pedido só, e avisa que criou', async () => {
  const t = await montar({ modo: 'criar', contas: [] })
  await preencherNovoGrupo(t)
  await t.preencher('grupo-sigla', 'VMAR')
  await t.clique('Criar grupo')

  assert.equal(api.criar.mock.callCount(), 1)
  assert.deepEqual(api.criar.mock.calls[0].arguments[0], {
    nome: 'Verde Mar', sigla: 'VMAR', contaId: null, ativo: true,
    blingClientId: '', blingClientSecret: '', mcpaiEndpointUrl: '', mcpaiRemover: false,
    ...CNPJ_NA_TELA,
    loja: { ...LOJA_NA_TELA, cep: '37550-000' },
  })
  assert.deepEqual(toast.success.mock.calls.map(c => c.arguments[0]), ['Grupo criado!'])
  assert.equal(toast.warning.mock.callCount(), 0)
  assert.ok(fechou(t.onOpenChange))
})

test('Novo Grupo na Conta existente e inativo: o pedido leva a Conta escolhida e ativo falso', async () => {
  const t = await montar({ modo: 'criar', contas: [{ id: 'c-1', nome: 'Conta Verde', grupos: ['Grupo Verde'] }] })
  await preencherNovoGrupo(t)
  await escolher(document.getElementById('grupo-conta') as HTMLSelectElement, 'c-1')
  await t.act(async () => { clicar(document.getElementById('ativo')) })
  await t.clique('Criar grupo')
  const pedido = api.criar.mock.calls[0].arguments[0]
  assert.deepEqual([pedido.contaId, pedido.ativo], ['c-1', false])
})

test('CEP que o servidor não localizou: avisa do frete no lugar do "Grupo criado!", e o grupo já está criado', async () => {
  api.criar.mock.mockImplementation(async () => ({ ok: true, dados: { geocodificado: false } }))
  const t = await montar({ modo: 'criar', contas: [] })
  await preencherNovoGrupo(t)
  await t.clique('Criar grupo')
  assert.deepEqual(toast.warning.mock.calls.map(c => c.arguments[0]), [AVISO_CEP])
  assert.equal(toast.success.mock.callCount(), 0)
  assert.ok(fechou(t.onOpenChange))
})

for (const [falta, id] of [['o nome do grupo', 'grupo-nome'], ['o CNPJ', 'grupo-cnpj-cnpj'], ['o nome da loja', 'grupo-loja-nome'],
  ['a cidade da loja', 'grupo-loja-cidade'], ['o endereço da loja', 'grupo-loja-endereco']] as const) {
  test(`Novo Grupo sem ${falta}: não chama o servidor e pede para preencher`, async () => {
    const t = await montar({ modo: 'criar', contas: [] })
    await preencherNovoGrupo(t)
    await t.preencher(id, '   ')
    await t.clique('Criar grupo')
    assert.equal(api.criar.mock.callCount(), 0)
    assert.deepEqual(toast.error.mock.calls.map(c => c.arguments[0]), ['Preencha todos os campos'])
  })
}

test('recusa do servidor no Novo Grupo: a frase fica na faixa do rodapé, o diálogo continua aberto e o que foi digitado não se perde', async () => {
  const frase = 'Este CNPJ já está em outro grupo. Cada CNPJ fica em um grupo só.'
  api.criar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
  const t = await montar({ modo: 'criar', contas: [] })
  await preencherNovoGrupo(t)
  await t.preencher('grupo-sigla', 'VMAR')
  await t.clique('Criar grupo')

  assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)
  assert.equal(fechou(t.onOpenChange), false)
  assert.equal(toast.success.mock.callCount(), 0)
  assert.deepEqual(valoresDe(IDS_DO_NOVO_GRUPO), ['Verde Mar', 'VMAR', ...Object.values(CNPJ_NA_TELA), LOJA_NA_TELA.nome, LOJA_NA_TELA.cidade, LOJA_NA_TELA.endereco, '37550-000'])
})

// Mesma correção do Nova Loja (#838): depois da recusa, corrigir o CNPJ tira a frase, que era sobre o que estava escrito antes.
test('recusa do servidor no Novo Grupo: mudar qualquer campo do CNPJ tira a frase antiga da tela', async () => {
  api.criar.mock.mockImplementation(async () => ({ ok: false, erro: 'O CNPJ não é válido. Confira os números.' }))
  const t = await montar({ modo: 'criar', contas: [] })
  await preencherNovoGrupo(t)
  for (const campo of Object.keys(CNPJ_NA_TELA)) {
    await t.clique('Criar grupo')
    assert.equal(document.querySelector('[role="alert"]')?.textContent, 'O CNPJ não é válido. Confira os números.', campo)
    await t.preencher(`grupo-cnpj-${campo}`, `${CNPJ_NA_TELA[campo as keyof typeof CNPJ_NA_TELA]} x`)
    assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined, campo)
  }
})

// No protótipo aprovado (estados 3 e 4), a recusa sobre o número deixa o campo CNPJ em vermelho (aria-invalid), além da faixa do rodapé.
const RECUSAS_SOBRE_O_CNPJ = [
  'O CNPJ não é válido. Confira os números.',
  'Este CNPJ já está em outro grupo. Cada CNPJ fica em um grupo só.',
  'Este CNPJ já é deste grupo. Escolha ele na lista, em "CNPJ da loja".',
]
const camposEmVermelho = () => [...document.querySelectorAll('[aria-invalid="true"]')].map(c => c.id)

for (const frase of RECUSAS_SOBRE_O_CNPJ) {
  test(`recusa do servidor no Novo Grupo (${frase}): só o campo CNPJ fica em vermelho, e volta ao normal junto com a frase`, async () => {
    api.criar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
    const t = await montar({ modo: 'criar', contas: [] })
    await preencherNovoGrupo(t)
    assert.deepEqual(camposEmVermelho(), [])
    await t.clique('Criar grupo')
    assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)
    assert.deepEqual(camposEmVermelho(), ['grupo-cnpj-cnpj'])

    await t.preencher('grupo-cnpj-razaoSocial', 'Outra razão social')
    assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined)
    assert.deepEqual(camposEmVermelho(), [])
  })
}

test('recusa do servidor no Novo Grupo sobre outro assunto: a frase fica na faixa e o campo CNPJ não fica em vermelho', async () => {
  const t = await montar({ modo: 'criar', contas: [] })
  await preencherNovoGrupo(t)
  for (const frase of ['Conta não encontrada', 'Preencha nome, cidade e endereço da loja', 'A chave do mcp.ai precisa ser a URL do endpoint, começando com https://']) {
    api.criar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
    await t.clique('Criar grupo')
    assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)
    assert.deepEqual(camposEmVermelho(), [], frase)
  }
})

// A frase da Conta ("Conta não encontrada") era sobre a escolha de antes: trocar a Conta a tira, como o Nova Loja faz ao trocar o Grupo.
test('recusa do servidor no Novo Grupo: escolher outra Conta tira a frase antiga da tela', async () => {
  api.criar.mock.mockImplementation(async () => ({ ok: false, erro: 'Conta não encontrada' }))
  const t = await montar({ modo: 'criar', contas: [{ id: 'c-1', nome: 'Conta Verde', grupos: ['Grupo Verde'] }] })
  await preencherNovoGrupo(t)
  await t.clique('Criar grupo')
  assert.equal(document.querySelector('[role="alert"]')?.textContent, 'Conta não encontrada')

  await escolher(document.getElementById('grupo-conta') as HTMLSelectElement, 'c-1')
  assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined)
})

test('depois de criar, reabrir o Novo Grupo mostra o formulário vazio, com Conta nova, ativo e as integrações recolhidas', async () => {
  const { NovoGrupoButton } = await import('./grupo-dialog')
  const t = await montarDialogo(NovoGrupoButton, { contas: [{ id: 'c-1', nome: 'Conta Verde', grupos: ['Grupo Verde'] }] })
  montados.push(t.desmontar)
  await t.clique('Novo Grupo')
  await preencherNovoGrupo(t)
  await t.preencher('grupo-sigla', 'VMAR')
  await t.preencher('grupo-mcpai', 'https://api.mcp.ai/ficticia')
  await digitar(blingDe('Bling: Client ID'), 'id-do-bling')
  await digitar(blingDe('Bling: Client Secret'), 'segredo-do-bling')
  await escolher(document.getElementById('grupo-conta') as HTMLSelectElement, 'c-1')
  await t.act(async () => { clicar(document.getElementById('ativo')); clicar(document.querySelector('summary')) })
  assert.equal(document.querySelector('details')?.open, true, 'a seção de integrações estava aberta')
  await t.clique('Criar grupo')
  await esperar(DEPOIS_DA_ANIMACAO_MS)
  assert.equal(dialogoAberto(), false)

  await t.clique('Novo Grupo')
  assert.deepEqual(valoresDe([...IDS_DO_NOVO_GRUPO, 'grupo-mcpai']), [...IDS_DO_NOVO_GRUPO, 'grupo-mcpai'].map(() => ''))
  assert.deepEqual([blingDe('Bling: Client ID').value, blingDe('Bling: Client Secret').value], ['', ''])
  assert.equal((document.getElementById('grupo-conta') as HTMLSelectElement).value, '')
  assert.equal((document.getElementById('ativo') as HTMLInputElement).checked, true)
  assert.equal(document.querySelector('details')?.open, false)
})

// Criar grupo não tem volta: com o pedido a caminho, não dá para repetir o clique nem fechar o diálogo.
test('enquanto cria: Criar grupo e Cancelar ficam desabilitados, o 2º clique não envia, o Esc não fecha; fecha quando o servidor responde', async () => {
  let responder: (r: ResultadoAction<{ geocodificado: boolean }>) => void = () => {}
  api.criar.mock.mockImplementation(() => new Promise(r => { responder = r }))
  const t = await montar({ modo: 'criar', contas: [] })
  await preencherNovoGrupo(t)
  await t.clique('Criar grupo')

  assert.equal(botao('Cancelar')?.disabled, true)
  assert.equal(botao('Salvando...')?.disabled, true)
  await t.clique('Salvando...')
  await t.act(async () => { apertarEscape() })
  assert.equal(api.criar.mock.callCount(), 1)
  assert.equal(fechou(t.onOpenChange), false)

  await t.act(async () => { responder({ ok: true, dados: { geocodificado: true } }) })
  assert.ok(fechou(t.onOpenChange))
  assert.equal(api.criar.mock.callCount(), 1)
})

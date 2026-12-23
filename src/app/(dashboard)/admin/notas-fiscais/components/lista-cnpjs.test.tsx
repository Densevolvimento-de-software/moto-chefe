// Lista de CNPJs de Notas fiscais (#628): uma linha por CNPJ, agrupada, e o painel que "Configurar" abre.
// O que o painel grava e lê do servidor é de `painel-cnpj.test.tsx`; aqui as ações só precisam existir.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { DEPOIS_DA_ANIMACAO_MS, botao, clicar, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import { SEM_CERTIFICADO_A1, SEM_EMPRESA_NOTA_GATEWAY, SEM_REGRA_FISCAL } from '@/lib/notagateway/grupo-emissor'
import type { GrupoDaTela, LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const acoes = mock.module('../actions', {
  namedExports: {
    salvarCredencialAction: async () => ({ ok: true }), salvarRegraAction: async () => ({ ok: true }), situacaoNaNgAction: async () => ({ ok: true, aviso: null, simples: null, faltaNumeracao: false, numeracao: null }),
    previaLogoDanfeAction: async () => ({ ok: false, erro: '' }), enviarLogoDanfeAction: async () => ({ ok: false, erro: '' }), gravarNumeracaoAction: async () => ({ ok: false, erro: '' }),
  },
})
after(() => acoes.restore())

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

const linha = (o: Partial<LinhaCnpj>): LinhaCnpj => ({
  cnpjGrupoId: 'c', cnpj: '11111111000111', razaoSocial: null, lojas: [], a1: null, ng: null, ambienteGravado: o.ng?.ambiente ?? null, regra: false, classificacaoIbsCbs: false, tributacaoEditavel: false, valoresDaRegra: null, siteDanfe: null, logoEnviadaEm: null, logoEnviadaPor: null, caminhosDaLogo: [], fichas: { total: 0, comFicha: 0 }, faltas: [], ...o,
})

const PRONTO = linha({
  cnpjGrupoId: 'c1', cnpj: '11111111000111', razaoSocial: 'Vale Motos Ltda', lojas: ['Centro', 'Norte'],
  a1: { titular: 'Vale Motos Ltda', cnpj: '11111111000111', uf: 'MG', validoAte: '2027-10-14', valido: true }, ng: { ambiente: 'Producao' }, regra: true, classificacaoIbsCbs: true, logoEnviadaEm: '2026-12-02T15:00:00.000Z',
})
const FALTA_DOIS = linha({
  cnpjGrupoId: 'c2', cnpj: '11111111000292', razaoSocial: 'Vale Motos Ltda', lojas: ['Sul'], ng: { ambiente: 'Homologacao' },
  faltas: [SEM_CERTIFICADO_A1, SEM_REGRA_FISCAL],
})
const FALTA_TRES = linha({
  cnpjGrupoId: 'c3', cnpj: '22222222000122', razaoSocial: 'Exemplo Comércio de Motos Ltda',
  faltas: [SEM_CERTIFICADO_A1, SEM_EMPRESA_NOTA_GATEWAY, SEM_REGRA_FISCAL],
})
const OUTRO_PRONTO = linha({
  cnpjGrupoId: 'c4', cnpj: '33333333000133', razaoSocial: 'Litoral Motos Ltda', lojas: ['Praia'],
  a1: { titular: 'Litoral Motos Ltda', cnpj: '33333333000133', uf: 'RJ', validoAte: '2027-06-30', valido: true }, ng: { ambiente: 'Producao' }, regra: true, classificacaoIbsCbs: true,
})

const GRUPOS: GrupoDaTela[] = [
  { grupoId: 'g1', grupoNome: 'Grupo Vale', contaNome: 'Rede Exemplo', cnpjs: [PRONTO, FALTA_DOIS, FALTA_TRES] },
  { grupoId: 'g2', grupoNome: 'Grupo Litoral', contaNome: 'Rede Exemplo', cnpjs: [OUTRO_PRONTO] },
  { grupoId: 'g3', grupoNome: 'Grupo Novo', contaNome: 'Outra Rede', cnpjs: [] },
]

async function montar(grupos: GrupoDaTela[], mostrarRede = true) {
  const { ListaCnpjs } = await import('./lista-cnpjs')
  const t = await montarDialogo(ListaCnpjs, { grupos, links: {}, mostrarRede, podeEditarCredencial: true })
  montados.push(t.desmontar)
  return t
}

const quantas = (texto: string) => textoDaTela().split(texto).length - 1
const botaoDaTabela = (cnpjFormatado: string) => document.querySelector(`button[aria-label="Configurar ${cnpjFormatado}"]`)
const cartao = (cnpjFormatado: string) => [...document.querySelectorAll('button')].find(b => !b.getAttribute('aria-label') && (b.textContent ?? '').includes(cnpjFormatado))
// Texto das células da linha da tabela do CNPJ: [CNPJ e lojas, A1, Nota Gateway, regra, logo, selo, botão].
const celulas = (cnpjFormatado: string) => [...[...document.querySelectorAll('tbody tr')].find(tr => (tr.textContent ?? '').includes(cnpjFormatado))!.querySelectorAll('td')].map(td => td.textContent ?? '')
const painel = () => document.querySelector('[data-slot="sheet-content"]')
const titulo = () => document.querySelector('[data-slot="sheet-title"]')?.textContent ?? null
const subtitulo = () => document.querySelector('[data-slot="sheet-description"]')?.textContent ?? null

test('a tabela tem uma linha por CNPJ e uma de cabeçalho por grupo; os cartões têm um por CNPJ', async () => {
  await montar(GRUPOS)
  assert.equal(document.querySelectorAll('tbody tr').length, 3 + 4, '3 cabeçalhos de grupo e 4 CNPJs')
  for (const numero of ['11.111.111/0001-11', '11.111.111/0002-92', '22.222.222/0001-22', '33.333.333/0001-33']) {
    assert.ok(botaoDaTabela(numero), `botão Configurar de ${numero}`)
    assert.ok(cartao(numero), `cartão de ${numero}`)
  }
})

test('cada grupo diz quantos CNPJs tem e quantos estão prontos, com a Rede; grupo sem CNPJ diz isso', async () => {
  await montar(GRUPOS)
  // Cada frase aparece duas vezes: na tabela (a partir de 1280 px) e nos cartões (abaixo).
  assert.equal(quantas('Grupo Vale Rede Exemplo · 3 CNPJs · 1 de 3 prontos para emitir'), 2)
  assert.equal(quantas('Grupo Litoral Rede Exemplo · 1 CNPJ · 1 de 1 pronto para emitir'), 2)
  assert.equal(quantas('Grupo Novo Outra Rede · Sem CNPJ cadastrado'), 2)
})

test('o selo de cada CNPJ vem das faltas dele, e as faltas ficam para o leitor de tela', async () => {
  await montar(GRUPOS)
  assert.equal(quantas('Pronto para emitir'), 4, '2 CNPJs prontos, na tabela e no cartão')
  assert.equal(quantas('Faltam 2 itens'), 2)
  assert.equal(quantas('Faltam 3 itens'), 2)
  assert.equal(quantas('. Falta: certificado A1 válido e regra fiscal'), 2)
  assert.equal(quantas('. Falta: certificado A1 válido, empresa na Nota Gateway e regra fiscal'), 2)
})

test('cada linha mostra o A1, a Nota Gateway, a regra e a logo do próprio CNPJ, coluna a coluna', async () => {
  await montar(GRUPOS)
  const [ident, a1, ng, regra, logo, selo] = celulas('11.111.111/0001-11')
  assert.ok(ident.includes('Vale Motos Ltda') && ident.includes('Lojas: Centro e Norte'))
  assert.deepEqual([a1, ng, regra, logo, selo], ['Até 10/2027', 'Produção', 'Cadastrada', '02/12/2026', 'Pronto para emitir'])
  assert.deepEqual(celulas('11.111.111/0002-92').slice(1, 5), ['Não cadastrado', 'Homologação', 'Falta', 'Nenhuma'])
  const [identTres, ...restoTres] = celulas('22.222.222/0001-22')
  assert.ok(identTres.includes('Lojas: nenhuma'))
  assert.deepEqual(restoTres.slice(0, 4), ['Não cadastrado', 'Não configurada', 'Falta', 'Nenhuma'])
})

test('regra gravada sem a classificação do IBS/CBS: a coluna diz "Incompleta" e a falta aparece no selo e para o leitor de tela', async () => {
  const semClassificacao = linha({
    cnpjGrupoId: 'c5', cnpj: '44444444000144', razaoSocial: 'Serra Motos Ltda',
    a1: { titular: 'Serra Motos Ltda', cnpj: '44444444000144', uf: 'MG', validoAte: '2027-06-30', valido: true }, ng: { ambiente: 'Producao' }, regra: true,
    faltas: ['sem classificação tributária do IBS/CBS na regra fiscal'],
  })
  await montar([{ grupoId: 'g5', grupoNome: 'Grupo Serra', contaNome: 'Rede Exemplo', cnpjs: [semClassificacao] }])
  assert.deepEqual(celulas('44.444.444/0001-44').slice(1, 5), ['Até 06/2027', 'Produção', 'Incompleta', 'Nenhuma'])
  assert.equal(quantas('Falta 1 item'), 2)
  assert.equal(quantas('. Falta: classificação tributária do IBS/CBS na regra fiscal'), 2)
})

test('Configurar abre o painel do CNPJ da linha, com o cabeçalho e o que falta; Fechar fecha', async () => {
  const t = await montar(GRUPOS)
  assert.equal(painel(), null)
  await t.act(async () => { clicar(botaoDaTabela('11.111.111/0002-92')); await esperar(50) })
  assert.equal(titulo(), '11.111.111/0002-92 · Vale Motos Ltda')
  assert.equal(subtitulo(), 'Grupo Vale · Rede Exemplo')
  const aberto = painel()!.textContent ?? ''
  for (const texto of ['Lojas: Sul', 'Faltam 2 itens', 'Falta: certificado A1 válido e regra fiscal.']) assert.ok(aberto.includes(texto), texto)
  await t.clique('Fechar', DEPOIS_DA_ANIMACAO_MS)
  assert.equal(painel(), null)

  await t.act(async () => { clicar(botaoDaTabela('11.111.111/0001-11')); await esperar(50) })
  assert.equal(titulo(), '11.111.111/0001-11 · Vale Motos Ltda')
  assert.ok((painel()!.textContent ?? '').includes('Pronto para emitir'))
  assert.ok(!(painel()!.textContent ?? '').includes('Falta:'), 'CNPJ pronto não tem linha de falta')
})

test('o painel do CNPJ sem regra diz que a tributação é preenchida a cada nota só quando o grupo tem a chave; o selo é o mesmo nos dois (#848)', async () => {
  const semRegra = linha({ cnpjGrupoId: 'c5', cnpj: '44444444000144', razaoSocial: 'Praça Motos Ltda', a1: PRONTO.a1, ng: { ambiente: 'Producao' }, faltas: [SEM_REGRA_FISCAL] })
  const t = await montar([{ grupoId: 'g5', grupoNome: 'Grupo Praça', contaNome: 'Rede Exemplo', cnpjs: [semRegra, { ...semRegra, cnpjGrupoId: 'c6', cnpj: '55555555000155', tributacaoEditavel: true }] }])
  await t.act(async () => { clicar(botaoDaTabela('44.444.444/0001-44')); await esperar(50) })
  assert.ok((painel()!.textContent ?? '').includes('Falta 1 item'))
  assert.ok(!(painel()!.textContent ?? '').includes('preenchida a cada nota'), 'sem a chave o detalhe é o de hoje')
  await t.clique('Fechar', DEPOIS_DA_ANIMACAO_MS)
  await t.act(async () => { clicar(botaoDaTabela('55.555.555/0001-55')); await esperar(50) })
  assert.ok((painel()!.textContent ?? '').includes('Falta 1 item'))
  assert.ok((painel()!.textContent ?? '').includes('Falta: regra fiscal. Sem ela, a tributação é preenchida a cada nota e o vendedor não emite.'))
})

test('tocar no cartão abre o painel do mesmo CNPJ do cartão', async () => {
  const t = await montar(GRUPOS)
  await t.act(async () => { clicar(cartao('22.222.222/0001-22')); await esperar(50) })
  assert.equal(titulo(), '22.222.222/0001-22 · Exemplo Comércio de Motos Ltda')
  assert.ok((painel()!.textContent ?? '').includes('Lojas: nenhuma'))
  assert.ok((painel()!.textContent ?? '').includes('Faltam 3 itens'))
})

test('sem mostrar a Rede (quem vê uma Conta só), o nome dela não aparece na lista nem no painel', async () => {
  const t = await montar(GRUPOS, false)
  assert.ok(!textoDaTela().includes('Rede Exemplo') && !textoDaTela().includes('Outra Rede'))
  assert.equal(quantas('Grupo Vale 3 CNPJs · 1 de 3 prontos para emitir'), 2)
  await t.act(async () => { clicar(botaoDaTabela('33.333.333/0001-33')); await esperar(50) })
  assert.equal(subtitulo(), 'Grupo Litoral')
})

test('o painel aberto acompanha a lista que o servidor manda de novo, e fecha se o CNPJ sai dela', async () => {
  const t = await montar(GRUPOS)
  await t.act(async () => { clicar(botaoDaTabela('11.111.111/0002-92')); await esperar(50) })
  assert.ok((painel()!.textContent ?? '').includes('Faltam 2 itens'))

  const resolvido = { ...FALTA_DOIS, faltas: [] }
  await t.redesenhar({ grupos: [{ ...GRUPOS[0], cnpjs: [PRONTO, resolvido, FALTA_TRES] }, GRUPOS[1], GRUPOS[2]], links: {}, mostrarRede: true, podeEditarCredencial: true })
  assert.ok((painel()!.textContent ?? '').includes('Pronto para emitir'))
  assert.ok(!(painel()!.textContent ?? '').includes('Falta:'))

  await t.redesenhar({ grupos: [{ ...GRUPOS[0], cnpjs: [PRONTO, FALTA_TRES] }, GRUPOS[1], GRUPOS[2]], links: {}, mostrarRede: true, podeEditarCredencial: true })
  await t.act(async () => { await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(painel(), null)
})

test('CNPJ sem razão social mostra só o número, na linha e no título do painel', async () => {
  const semRazao = linha({ cnpjGrupoId: 'c9', cnpj: '44444444000144', razaoSocial: '  ', lojas: ['Praça'], faltas: [SEM_REGRA_FISCAL] })
  const t = await montar([{ grupoId: 'g9', grupoNome: 'Grupo Sem Razão', contaNome: 'Rede Exemplo', cnpjs: [semRazao] }])
  assert.equal(celulas('44.444.444/0001-44')[0], '44.444.444/0001-44Lojas: Praça')
  await t.act(async () => { clicar(botaoDaTabela('44.444.444/0001-44')); await esperar(50) })
  assert.equal(titulo(), '44.444.444/0001-44')
})

test('sem grupo nenhum, a lista não desenha nada', async () => {
  await montar([])
  assert.equal(textoDaTela(), '')
  assert.equal(botao('Configurar'), undefined)
})

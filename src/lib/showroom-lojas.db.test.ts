// Teste de banco do Showroom com grupos visíveis (#474). O sócio de A com dois grupos vê as motos dos dois; a loja
// da Conta B na URL cai no padrão; o admin_geral segue no grupo ativo (decisão do Luis, 02/12).
// Dados gravados de verdade e apagados no after. O prefixo é deste teste (o test:db roda em paralelo).
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearGrupo, semearLoja } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'
import { ordenado } from '@/test/ordenado'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

// O grupo ativo do admin lê o cookie; fora de uma requisição, cookies() não existe.
const mocks = [mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })]

const P = 'SR474'

let db: typeof import('@/lib/db')['db']
let lojasDaTelaDoShowroom: typeof import('@/lib/showroom-lojas')['lojasDaTelaDoShowroom']
let filtrosDoShowroom: typeof import('@/lib/showroom-filtros')['filtrosDoShowroom']
let listaDoParametro: typeof import('@/lib/vendas-relatorio')['listaDoParametro']
let montarShowroom: typeof import('@/lib/showroom-motos')['montarShowroom']
let contarCardsDoShowroom: typeof import('@/lib/showroom-contagem')['contarCardsDoShowroom']
let contaDoGrupoAtivo: typeof import('@/lib/grupo')['contaDoGrupoAtivo']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

let a: Awaited<ReturnType<typeof semearContaComMotos>>
let b: Awaited<ReturnType<typeof semearContaComMotos>>
let adminA: { id: string; papel: string; lojaId: string | null; gruposAcesso: string[]; contaId: string }
let auxA: { id: string; papel: string; lojaId: string | null; gruposAcesso: string[]; contaId: string }
let dA1: string, dA2: string, dA3: string, dB1: string, dC1: string
let grupoC: Awaited<ReturnType<typeof semearGrupo>>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ lojasDaTelaDoShowroom } = await import('@/lib/showroom-lojas'))
  ;({ listaDoParametro } = await import('@/lib/vendas-relatorio'))
  ;({ filtrosDoShowroom } = await import('@/lib/showroom-filtros'))
  ;({ montarShowroom } = await import('@/lib/showroom-motos'))
  ;({ contarCardsDoShowroom } = await import('@/lib/showroom-contagem'))
  ;({ contaDoGrupoAtivo } = await import('@/lib/grupo'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))

  a = await semearContaComMotos(db, P, 'SA', '47400000000101', '47400000000202')
  b = await semearContaComMotos(db, P, 'SB', '47400000000303', '47400000000404')
  adminA = { id: a.socioId, papel: 'admin_geral', lojaId: a.base.lojaId, gruposAcesso: [], contaId: a.base.contaId }
  auxA = { id: a.auxId, papel: 'aux_adm', lojaId: a.base.lojaId, gruposAcesso: [], contaId: a.base.contaId }

  dA1 = await a.novaMoto('A1', a.base.lojaId)
  dA2 = await a.novaMoto('A2', a.outro.lojaId)
  dA3 = await a.novaMoto('A3', a.base.lojaId)
  dB1 = await b.novaMoto('B1', b.base.lojaId)

  // Grupo C da mesma Conta A, fora de grupos_acesso do sócio: a loja dele não é visível para o sócio.
  grupoC = await semearGrupo(db, a.base.contaId, { prefixo: P, nome: 'C', cnpj: '47400000000505' })
  dC1 = await a.novaMoto('C1', grupoC.lojaId)
})

after(async () => {
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await apagarContasSemeadas(db, { contaIds: [a.base.contaId, b.base.contaId], prefixo: P })
  mocks.forEach(m => m.restore())
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// Lista que a impressão do showroom mostra para a persona pedida (montarShowroom, a mesma função da impressão); sem renderizar a página.
const motosDaTela = async (params: Parameters<typeof filtrosDoShowroom>[0], usuario: Parameters<typeof lojasDaTelaDoShowroom>[0] & Parameters<typeof contaDoGrupoAtivo>[0] & { grupoLiberado?: string | null }) => {
  return (await montarShowroom(usuario, params)).lista
}

test('Todas as lojas do sócio de A: motos dos dois grupos, nenhuma da Conta B; os cartões somam a lista', async () => {
  const motos = await motosDaTela({}, a.socio)
  assert.deepEqual(ordenado(motos.map(m => m.id)), ordenado([dA1, dA2, dA3]))
  assert.equal(contarCardsDoShowroom(motos).total, 3)
})

test('URL com loja da Conta B: o sócio de A cai no padrão, e nenhuma moto da B volta', async () => {
  const motos = await motosDaTela({ loja: b.base.lojaId }, a.socio)
  assert.ok(!motos.some(m => m.id === dB1))
  assert.deepEqual(ordenado(motos.map(m => m.id)), ordenado([dA1, dA2, dA3]))
})

test('loja do segundo grupo do sócio, na URL: só as motos dessa loja', async () => {
  const motos = await motosDaTela({ loja: a.outro.lojaId }, a.socio)
  assert.deepEqual(motos.map(m => m.id), [dA2])
})

// Escolha com loja fora da lista: a regra é tudo ou nada (filtroDeLoja), como em Vendas e OS. A loja válida não filtra sozinha.
test('URL com uma loja do sócio e outra da Conta B: vale o padrão inteiro, a loja válida não filtra sozinha', async () => {
  const motos = await motosDaTela({ loja: `${a.outro.lojaId},${b.base.lojaId}` }, a.socio)
  assert.deepEqual(ordenado(motos.map(m => m.id)), ordenado([dA1, dA2, dA3]))
  assert.ok(!motos.some(m => m.id === dB1), 'a moto da loja da Conta B não volta')
})

test('opções do filtro da tela: as lojas dos dois grupos do sócio, cada uma com um sufixo entre parênteses', async () => {
  const { opcoes } = await lojasDaTelaDoShowroom(a.socio, [])
  assert.deepEqual(ordenado(opcoes.map(o => o.id)), ordenado([a.base.lojaId, a.outro.lojaId]))
  assert.ok(opcoes.every(o => /\(.+\)$/.test(o.nome)), `sem o grupo no nome: ${opcoes.map(o => o.nome).join(' | ')}`)
})

test('admin_geral de A: segue no grupo ativo (a loja do segundo grupo não entra)', async () => {
  const motos = await motosDaTela({}, adminA)
  assert.deepEqual(ordenado(motos.map(m => m.id)), ordenado([dA1, dA3]))
})

test('aux_adm de A: o escopo é só o grupo ativo; a loja do segundo grupo não entra', async () => {
  const { escopo: ids } = await lojasDaTelaDoShowroom(auxA, [])
  assert.deepEqual(ordenado(ids), [a.base.lojaId])
})

test('loja de grupo da mesma Conta que o sócio não vê, na URL: cai no padrão e a moto dessa loja não volta', async () => {
  const { escopo: ids } = await lojasDaTelaDoShowroom(a.socio, [])
  assert.ok(!ids.includes(grupoC.lojaId), 'a loja fora dos grupos visíveis não entra na lista')
  const motos = await motosDaTela({ loja: grupoC.lojaId }, a.socio)
  assert.deepEqual(ordenado(motos.map(m => m.id)), ordenado([dA1, dA2, dA3]))
  assert.ok(!motos.some(m => m.id === dC1))
})

test('sócio de A: loja de grupo da Conta B, fora de gruposAcesso, não entra na lista nem traz moto pela URL', async () => {
  const { escopo: ids } = await lojasDaTelaDoShowroom(a.socio, [])
  assert.ok(!ids.includes(b.base.lojaId), 'a loja de outra Conta, fora de gruposAcesso, não entra na lista')
  const motos = await motosDaTela({ loja: b.base.lojaId }, a.socio)
  assert.ok(!motos.some(m => m.id === dB1), 'a moto da loja da Conta B não volta')
})

test('admin_rede da Conta A com o grupo da Conta B liberado na sessão (persona de usuarioDaRede): o escopo é só esse grupo, nas lojas e nas motos', async () => {
  const adminRede = { id: a.socioId, papel: 'admin_rede', lojaId: a.base.lojaId, gruposAcesso: [], gruposAprovacao: [], categorizaDespesaBanco: false, contaId: a.base.contaId }
  const persona = usuarioDaRede(adminRede, [{ grupoId: b.base.grupoId, contaId: b.base.contaId }], b.base.grupoId)
  const { escopo: ids } = await lojasDaTelaDoShowroom(persona, [])
  assert.deepEqual(ids, [b.base.lojaId])
  const motos = await motosDaTela({}, persona)
  assert.deepEqual(motos.map(m => m.id), [dB1])
})

test('admin_rede real, fora da persona (sem grupo liberado escolhido): a tela não mostra a loja nem a moto do grupo liberado de B', async () => {
  const adminRede = { id: a.socioId, papel: 'admin_rede', lojaId: a.base.lojaId, gruposAcesso: [], gruposAprovacao: [], categorizaDespesaBanco: false, contaId: a.base.contaId }
  const real = usuarioDaRede(adminRede, [{ grupoId: b.base.grupoId, contaId: b.base.contaId }], null)
  const { escopo: ids } = await lojasDaTelaDoShowroom(real, [])
  assert.ok(!ids.includes(b.base.lojaId), 'a loja do grupo liberado de B não entra na tela sem a persona')
  const motos = await motosDaTela({}, real)
  assert.ok(motos.some(m => m.id === dA1), 'controle: a moto da Conta A aparece para o admin_rede')
  assert.ok(!motos.some(m => m.id === dB1), 'a moto de B não volta sem a persona')
})

// Escolha da loja na URL (lojasDaTelaDoShowroom): loja inativa cai no padrão e não vira opção do filtro.
test('filtro da tela: loja inativa na URL não vira escolha e não é opção do filtro', async () => {
  const lojaInativa = await semearLoja(db, a.base.grupoId, `${P} Loja inativa da tela`)
  await db.execute(sql`update lojas set ativa = false where id = ${lojaInativa}`)
  const tela = await lojasDaTelaDoShowroom(a.socio, [lojaInativa])
  assert.deepEqual(tela.escolhidas, [], 'loja inativa cai no padrão')
  assert.ok(!tela.opcoes.some(o => o.id === lojaInativa), 'loja inativa fora das opções')
})

test('filtro da tela: loja da Conta B na URL não vira escolha da Conta A', async () => {
  const tela = await lojasDaTelaDoShowroom(a.socio, [b.base.lojaId])
  assert.deepEqual(tela.escolhidas, [], 'a loja da Conta B não entra na escolha')
  assert.ok(!tela.opcoes.some(o => o.id === b.base.lojaId), 'a loja da Conta B não é opção')
})

test('filtro da tela: loja do segundo grupo escolhida na URL vira escolha e é opção do filtro', async () => {
  const tela = await lojasDaTelaDoShowroom(a.socio, [a.outro.lojaId])
  assert.deepEqual(tela.escolhidas, [a.outro.lojaId])
  assert.ok(tela.opcoes.some(o => o.id === a.outro.lojaId), 'a loja escolhida aparece no filtro')
})

test('filtro da tela, aux_adm: o filtro traz só as lojas ativas do grupo ativo', async () => {
  const inativaDoGrupo = await semearLoja(db, a.base.grupoId, `${P} Loja inativa do aux`)
  await db.execute(sql`update lojas set ativa = false where id = ${inativaDoGrupo}`)
  const tela = await lojasDaTelaDoShowroom(auxA, [])
  assert.deepEqual(ordenado(tela.opcoes.map(o => o.id)), [a.base.lojaId], 'a loja inativa do próprio grupo fica fora do filtro')
})

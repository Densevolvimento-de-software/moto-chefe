// Teste de banco do Showroom com grupos visíveis (#474). O sócio de A com dois grupos vê as motos dos dois; a loja
// da Conta B na URL cai no padrão; o admin_geral segue no grupo ativo (decisão do Luis, 02/12).
// Dados gravados de verdade e apagados no after. Prefixo e CNPJs são deste teste (o test:db roda em paralelo).
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearGrupo } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

// O grupo ativo do admin lê o cookie; fora de uma requisição, cookies() não existe.
const mocks = [mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })]

const P = 'SR474'
const ordenado = (ids: string[]) => [...ids].sort()

let db: typeof import('@/lib/db')['db']
let lojasDaTelaDoShowroom: typeof import('@/lib/showroom-lojas')['lojasDaTelaDoShowroom']
let filtrosDoShowroom: typeof import('@/lib/showroom-filtros')['filtrosDoShowroom']
let listarMotosDoShowroom: typeof import('@/lib/showroom-motos')['listarMotosDoShowroom']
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
  ;({ filtrosDoShowroom } = await import('@/lib/showroom-filtros'))
  ;({ listarMotosDoShowroom } = await import('@/lib/showroom-motos'))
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

// A mesma função da tela de Estoque e da impressão: a Conta do grupo ativo e o grupo liberado entram no where.
const motosDaTela = async (params: Parameters<typeof filtrosDoShowroom>[0], usuario: Parameters<typeof contaDoGrupoAtivo>[0] & { grupoLiberado?: string | null }, ids: string[]) =>
  listarMotosDoShowroom(filtrosDoShowroom(params, usuario, ids), await contaDoGrupoAtivo(usuario), usuario.grupoLiberado ?? null)

test('Todas as lojas do sócio de A: motos dos dois grupos, nenhuma da Conta B; os cartões somam a lista', async () => {
  const { ids } = await lojasDaTelaDoShowroom(a.socio)
  const motos = await motosDaTela({}, a.socio, ids)
  assert.deepEqual(ordenado(motos.map(m => m.id)), ordenado([dA1, dA2, dA3]))
  assert.equal(contarCardsDoShowroom(motos).total, 3)
})

test('URL com loja da Conta B: o sócio de A cai no padrão, e nenhuma moto da B volta', async () => {
  const { ids } = await lojasDaTelaDoShowroom(a.socio)
  const motos = await motosDaTela({ loja: b.base.lojaId }, a.socio, ids)
  assert.ok(!motos.some(m => m.id === dB1))
  assert.deepEqual(ordenado(motos.map(m => m.id)), ordenado([dA1, dA2, dA3]))
})

test('loja do segundo grupo do sócio, na URL: só as motos dessa loja', async () => {
  const { ids } = await lojasDaTelaDoShowroom(a.socio)
  const motos = await motosDaTela({ loja: a.outro.lojaId }, a.socio, ids)
  assert.deepEqual(motos.map(m => m.id), [dA2])
})

test('opções do filtro da tela: as lojas dos dois grupos do sócio, cada uma com o grupo no nome (a impressão usa a mesma lista)', async () => {
  const { opcoes } = await lojasDaTelaDoShowroom(a.socio)
  assert.deepEqual(ordenado(opcoes.map(o => o.id)), ordenado([a.base.lojaId, a.outro.lojaId]))
  assert.ok(opcoes.every(o => /\(.+\)$/.test(o.nome)), `sem o grupo no nome: ${opcoes.map(o => o.nome).join(' | ')}`)
})

test('admin_geral de A: segue no grupo ativo (a loja do segundo grupo não entra)', async () => {
  const { ids } = await lojasDaTelaDoShowroom(adminA)
  const motos = await motosDaTela({}, adminA, ids)
  assert.deepEqual(ordenado(motos.map(m => m.id)), ordenado([dA1, dA3]))
})

test('aux_adm de A: segue no grupo ativo, como antes; a loja do segundo grupo não entra', async () => {
  const { ids } = await lojasDaTelaDoShowroom(auxA)
  assert.deepEqual(ordenado(ids), [a.base.lojaId])
})

test('loja de grupo da mesma Conta que o sócio não vê, na URL: cai no padrão e a moto dessa loja não volta', async () => {
  const { ids } = await lojasDaTelaDoShowroom(a.socio)
  assert.ok(!ids.includes(grupoC.lojaId), 'a loja fora dos grupos visíveis não entra na lista')
  const motos = await motosDaTela({ loja: grupoC.lojaId }, a.socio, ids)
  assert.deepEqual(ordenado(motos.map(m => m.id)), ordenado([dA1, dA2, dA3]))
  assert.ok(!motos.some(m => m.id === dC1))
})

test('grupo liberado de outra Conta (ADR-0019) fica fora da lista de lojas do sócio de A, e a loja dele na URL não traz moto', async () => {
  const socioComLiberado = { ...a.socio, gruposLiberados: [{ grupoId: b.base.grupoId }] }
  const { ids } = await lojasDaTelaDoShowroom(socioComLiberado)
  assert.ok(!ids.includes(b.base.lojaId), 'a loja do grupo liberado não entra na lista')
  const motos = await motosDaTela({ loja: b.base.lojaId }, socioComLiberado, ids)
  assert.ok(!motos.some(m => m.id === dB1))
})

test('admin_rede da Conta A com o grupo da Conta B liberado na sessão (persona de usuarioDaRede): a tela mostra só esse grupo, nas lojas e nas motos', async () => {
  const adminRede = { id: a.socioId, papel: 'admin_rede', lojaId: a.base.lojaId, gruposAcesso: [], gruposAprovacao: [], categorizaDespesaBanco: false, contaId: a.base.contaId }
  const persona = usuarioDaRede(adminRede, [{ grupoId: b.base.grupoId, contaId: b.base.contaId }], b.base.grupoId)
  const { ids } = await lojasDaTelaDoShowroom(persona)
  assert.deepEqual(ids, [b.base.lojaId])
  const motos = await motosDaTela({}, persona, ids)
  assert.deepEqual(motos.map(m => m.id), [dB1])
})

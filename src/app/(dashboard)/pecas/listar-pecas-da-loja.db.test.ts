// Balcão com a loja escolhida (#645): a Server Action devolve as peças da loja pedida só quando ela está no grupo
// ativo da sessão, e só para quem vende peça. Loja de outra Conta e id inexistente recebem a mesma frase, e a lista
// não traz peça da outra Conta. Fronteira mockada: login, cookie do grupo e revalidatePath.
import { after, before, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { sessaoDe, type Sessao } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let sessao: Sessao
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => undefined } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let listarPecasDaLojaAction: typeof import('./actions')['listarPecasDaLojaAction']

const PREFIXO = 'LOJAPECAS'
const ID_INEXISTENTE = '00000000-0000-4000-8000-000000000645'
const FRASE_LOJA = 'Sem permissão para esta loja'
type Papel = 'aux_adm' | 'vendedor' | 'mecanico' | 'admin_socio'
type Cenario = Base & { aux: string; vendedor: string; mecanico: string; socio: string; peca: string }
let A: Cenario
let B: Cenario

async function semear(nome: string, cnpj: string): Promise<Cenario> {
  const base = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj }))
  return db.transaction(async tx => {
    const peca = await idDoInsert(tx, sql`insert into pecas_catalogo (nome, valor, conta_id) values (${`Retrovisor ${nome}`}, 100, ${base.contaId}) returning id`)
    await tx.execute(sql`insert into pecas_estoque_loja (peca_id, loja_id, quantidade) values (${peca}, ${base.lojaId}, 3)`)
    return {
      ...base,
      aux: await semearUsuario(tx, base, { papel: 'aux_adm' }),
      vendedor: await semearUsuario(tx, base, { papel: 'vendedor' }),
      mecanico: await semearUsuario(tx, base, { papel: 'mecanico' }),
      socio: await semearUsuario(tx, base, { papel: 'admin_socio', semLoja: true, comGrupo: true }),
      peca,
    }
  })
}

const idDoPapel = (c: Cenario, papel: Papel): string =>
  ({ aux_adm: c.aux, vendedor: c.vendedor, mecanico: c.mecanico, admin_socio: c.socio })[papel]

function como(c: Cenario, papel: Papel) {
  sessao = papel === 'admin_socio'
    ? sessaoDe(c, papel, c.socio, { lojaId: null, gruposAcesso: [c.grupoId] })
    : sessaoDe(c, papel, idDoPapel(c, papel))
}

const nomesDaLoja = async (lojaId: string) => (await listarPecasDaLojaAction(lojaId)).map(p => p.nome)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarPecasDaLojaAction } = await import('./actions'))
  A = await semear('A', '00000000000761')
  B = await semear('B', '00000000000762')
})

after(async () => {
  const contaIds = [A.contaId, B.contaId]
  await db.execute(sql`delete from pecas_estoque_loja where peca_id in (select id from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[]))`)
  await db.execute(sql`delete from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[])`)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds, prefixo: PREFIXO }))
  mocks.forEach(m => m.restore())
})

describe('listarPecasDaLojaAction: loja escolhida no balcão (#645)', () => {
  test('admin_socio pede a loja do grupo dele e recebe as peças dessa loja, sem as da outra Conta', async () => {
    como(A, 'admin_socio')
    const nomes = await nomesDaLoja(A.lojaId)
    assert.ok(nomes.includes('Retrovisor A'))
    assert.ok(!nomes.includes('Retrovisor B'))
  })

  test('aux_adm e vendedor pedem a própria loja e recebem as peças dela', async () => {
    for (const papel of ['aux_adm', 'vendedor'] as const) {
      como(A, papel)
      const nomes = await nomesDaLoja(A.lojaId)
      assert.ok(nomes.includes('Retrovisor A'), papel)
      assert.ok(!nomes.includes('Retrovisor B'), papel)
    }
  })

  test('aux_adm e vendedor pedindo a loja de outra Conta, ou id inexistente, recebem a mesma recusa', async () => {
    for (const papel of ['aux_adm', 'vendedor'] as const) {
      como(A, papel)
      await assert.rejects(listarPecasDaLojaAction(B.lojaId), { message: FRASE_LOJA }, papel)
      await assert.rejects(listarPecasDaLojaAction(ID_INEXISTENTE), { message: FRASE_LOJA }, papel)
    }
  })

  test('admin_socio pedindo a loja de outra Conta recebe a mesma recusa que id inexistente', async () => {
    como(A, 'admin_socio')
    await assert.rejects(listarPecasDaLojaAction(B.lojaId), { message: FRASE_LOJA })
    await assert.rejects(listarPecasDaLojaAction(ID_INEXISTENTE), { message: FRASE_LOJA })
  })

  test('mecânico não passa da guarda de venda, mesmo pedindo a própria loja', async () => {
    como(A, 'mecanico')
    await assert.rejects(listarPecasDaLojaAction(A.lojaId), { message: 'Sem permissão' })
  })
})

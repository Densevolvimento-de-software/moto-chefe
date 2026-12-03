// A lista da aba Orçamentos e o reabrir (#421, 3b-1): quem vê quais orçamentos, a vigência de 7 dias pela última
// alteração, busca, página, total e a leitura de um orçamento gravado. Fronteira mockada: login e cookie do grupo. A liberação é gravada só por semear-liberacao, com a trava
// da chave. Os orçamentos são semeados direto no banco (a gravação tem teste próprio); as contagens são filtradas pelo
// prefixo que o próprio teste escreve no nome do cliente.
import { after, before, beforeEach, describe, mock, test } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert, semearContaBase, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { sessaoDe, type Sessao } from '@/test/sessao'
import { hojeBrt } from '@/lib/data-venda'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let sessao: Sessao
let semLogin = false
// Gestor sem grupo escolhido cai no grupo padrão entre TODOS os grupos ativos do banco: o teste escolhe o da Conta pelo cookie.
let grupoDoCookie: string | undefined
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => { if (semLogin) throw new Error('sem login'); return sessao } } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && grupoDoCookie ? { value: grupoDoCookie } : undefined) }) } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let listarOrcamentosPecasAction: typeof import('./orcamento-actions')['listarOrcamentosPecasAction']
let lerOrcamentoPecasAction: typeof import('./orcamento-actions')['lerOrcamentoPecasAction']
let soltarTrava: () => Promise<void>

const CHAVE = 'orcamento_pecas'
const PREFIXO = 'ORCLISTA421'
type Cenario = Base & {
  aux: string; vendedor: string; vendedorOutraLoja: string; mecanico: string; socio: string; adminGeral: string; peca: string; outraLoja: string
}
let A: Cenario
let B: Cenario
const ids: Record<string, string> = {}

async function semear(nome: string, cnpj: string): Promise<Cenario> {
  const base = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj }))
  return db.transaction(async tx => {
    const outraLoja = await semearLoja(tx, base.grupoId, `Loja 2 ${nome}`)
    return {
      ...base,
      aux: await semearUsuario(tx, base, { papel: 'aux_adm' }),
      vendedor: await semearUsuario(tx, base, { papel: 'vendedor' }),
      vendedorOutraLoja: await semearUsuario(tx, { ...base, lojaId: outraLoja }, { papel: 'vendedor', rotulo: 'vendedor-outra' }),
      mecanico: await semearUsuario(tx, base, { papel: 'mecanico' }),
      socio: await semearUsuario(tx, base, { papel: 'admin_socio', semLoja: true, comGrupo: true }),
      adminGeral: await semearUsuario(tx, base, { papel: 'admin_geral', semLoja: true, comGrupo: true }),
      peca: await idDoInsert(tx, sql`insert into pecas_catalogo (nome, valor, conta_id) values ('Retrovisor', 100, ${base.contaId}) returning id`),
      outraLoja,
    }
  })
}

type Papel = 'aux_adm' | 'vendedor' | 'vendedorOutraLoja' | 'mecanico' | 'admin_socio' | 'admin_geral'
const como = (c: Cenario, papel: Papel) => {
  const id = { aux_adm: c.aux, vendedor: c.vendedor, vendedorOutraLoja: c.vendedorOutraLoja, mecanico: c.mecanico, admin_socio: c.socio, admin_geral: c.adminGeral }[papel]
  const lojaId = papel === 'vendedorOutraLoja' ? c.outraLoja : c.lojaId
  const papelReal = papel === 'vendedorOutraLoja' ? 'vendedor' : papel
  const gestorDoGrupo = papel === 'admin_socio' || papel === 'admin_geral'
  grupoDoCookie = gestorDoGrupo ? c.grupoId : undefined
  sessao = sessaoDe({ lojaId, contaId: c.contaId }, papelReal, id, gestorDoGrupo ? { lojaId: null, gruposAcesso: [c.grupoId] } : {})
}

/** Semeia um orçamento. `alteradoDias` é a idade da última alteração; `criadoDias` pode ser maior (editado recentemente). */
async function semearOrcamento(
  c: Cenario,
  o: { numero: number; cliente: string; lojaId?: string; alteradoDias: number; criadoDias?: number; item?: { quantidade: number; valor: number } },
): Promise<string> {
  const id = await idDoInsert(db, sql`insert into orcamentos_pecas
      (grupo_id, loja_id, numero, cliente_nome, razao_social, loja_nome, loja_endereco, criado_em, criado_por, alterado_em, alterado_por)
    values (${c.grupoId}, ${o.lojaId ?? c.lojaId}, ${o.numero}, ${`${PREFIXO} ${o.cliente}`}, 'Grupo de teste', 'Loja de teste', 'Rua de teste, 1',
      now() - make_interval(days => ${o.criadoDias ?? o.alteradoDias}), ${c.aux}, now() - make_interval(days => ${o.alteradoDias}), ${c.aux})
    returning id`)
  if (o.item) {
    await db.execute(sql`insert into orcamentos_pecas_itens (orcamento_id, grupo_id, peca_id, posicao, descricao, quantidade, valor_unitario)
      values (${id}, ${c.grupoId}, ${c.peca}, 0, 'Retrovisor', ${o.item.quantidade}, ${o.item.valor})`)
  }
  return id
}

const lista = async (filtros: { q?: string; pagina?: number } = {}) => {
  const r = await listarOrcamentosPecasAction(filtros)
  assert.ok(r.ok, r.ok ? '' : r.erro)
  return r.dados
}
const nomesDe = (itens: { clienteNome: string | null }[]) => itens.map(i => (i.clienteNome ?? '').replace(`${PREFIXO} `, '')).sort()

const DESLIGADA = 'Esta função não está disponível'

before(async () => {
  ;({ db } = await import('@/lib/db'))
  soltarTrava = await travarChaveDeTeste()
  ;({ listarOrcamentosPecasAction } = await import('./orcamento-actions'))
  ;({ lerOrcamentoPecasAction } = await import('./orcamento-actions'))
  A = await semear('A', '00000000000801')
  B = await semear('B', '00000000000802')
  // Grupo A, loja 1: Maria (número 1, 2 x R$ 100), João, Rever (criado há 30 dias, editado hoje), Limite (7 dias: "Some hoje").
  ids.maria = await semearOrcamento(A, { numero: 1, cliente: 'Maria', alteradoDias: 0, item: { quantidade: 2, valor: 100 } })
  ids.joao = await semearOrcamento(A, { numero: 2, cliente: 'João', alteradoDias: 6 })
  await semearOrcamento(A, { numero: 3, cliente: 'Rever', alteradoDias: 0, criadoDias: 30 })
  await semearOrcamento(A, { numero: 4, cliente: 'Limite', alteradoDias: 7 })
  // Vencido: 8 dias desde a última alteração. Fica fora de toda consulta, mesmo antes da rotina de exclusão (3d).
  ids.velho = await semearOrcamento(A, { numero: 5, cliente: 'Velho', alteradoDias: 8 })
  // Grupo A, loja 2: só o gestor (admin_socio) e a vendedora da loja 2 veem.
  ids.carla = await semearOrcamento(A, { numero: 6, cliente: 'Carla', lojaId: A.outraLoja, alteradoDias: 1 })
  // Conta B: um orçamento só dela, com número 9 (o número 1 da A não existe aqui).
  ids.bia = await semearOrcamento(B, { numero: 9, cliente: 'Bia', alteradoDias: 0 })
})

beforeEach(async () => {
  await desligarLiberacao(db, CHAVE)
  await ligarLiberacao(db, CHAVE, 'escolhidos', [A.grupoId, B.grupoId])
})

after(async () => {
  try {
    if (!A || !B) return
    await desligarLiberacao(db, CHAVE)
    const contaIds = [A.contaId, B.contaId]
  const grupos = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
  await db.execute(sql`delete from orcamentos_pecas_itens where grupo_id in ${grupos}`)
  await db.execute(sql`delete from orcamentos_pecas where grupo_id in ${grupos}`)
  await db.execute(sql`delete from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[])`)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds, prefixo: PREFIXO }))
  } finally {
    mocks.forEach(m => m.restore())
    await soltarTrava?.()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

describe('listarOrcamentosPecasAction', () => {
  test('vendedor vê só os da própria loja, inclui o de 7 dias e a editado hoje, e não mostra o de 8 dias', async () => {
    como(A, 'vendedor')
    const d = await lista({ q: PREFIXO })
    assert.deepEqual(nomesDe(d.itens), ['João', 'Limite', 'Maria', 'Rever'])
    assert.equal(d.total, 4)
  })

  test('aux_adm vê só a própria loja, como a aba Vendas', async () => {
    como(A, 'aux_adm')
    assert.deepEqual(nomesDe((await lista({ q: PREFIXO })).itens), ['João', 'Limite', 'Maria', 'Rever'])
  })

  test('admin_socio vê as lojas do grupo inteiro (loja 1 e loja 2)', async () => {
    como(A, 'admin_socio')
    const d = await lista({ q: PREFIXO })
    assert.deepEqual(nomesDe(d.itens), ['Carla', 'João', 'Limite', 'Maria', 'Rever'])
    assert.equal(d.total, 5)
  })

  test('vendedora da loja 2 vê só a Carla, não os da loja 1', async () => {
    como(A, 'vendedorOutraLoja')
    assert.deepEqual(nomesDe((await lista({ q: PREFIXO })).itens), ['Carla'])
  })

  test('admin_geral vê as lojas do grupo inteiro, como o admin_socio, e nenhum orçamento da Conta B', async () => {
    como(A, 'admin_geral')
    assert.deepEqual(nomesDe((await lista({ q: PREFIXO })).itens), ['Carla', 'João', 'Limite', 'Maria', 'Rever'])
  })

  test('pedido forjado: lojaId, grupoId e contaId de outra Conta no pedido não mudam o que aparece', async () => {
    como(A, 'aux_adm')
    const forjado = { q: PREFIXO, lojaId: B.lojaId, grupoId: B.grupoId, contaId: B.contaId }
    const d = await lista(forjado)
    assert.deepEqual(nomesDe(d.itens), ['João', 'Limite', 'Maria', 'Rever'])
    assert.equal(d.total, 4)
  })

  test('número acima do limite do banco não derruba a lista: a busca vira só por nome', async () => {
    como(A, 'aux_adm')
    assert.equal((await lista({ q: '99999999999' })).total, 0)
  })

  test('página que não cabe no banco, ou não é página, volta para a 1 sem erro', async () => {
    como(A, 'aux_adm')
    for (const pagina of [0, -1, 1.5, Number.NaN, 2 ** 31, 1e300]) {
      const d = await lista({ q: PREFIXO, pagina })
      assert.equal(d.pagina, 1, `pagina ${pagina}`)
      assert.equal(d.total, 4)
    }
  })

  test('Conta B não vê nenhum orçamento da Conta A, nem pelo nome nem pelo número', async () => {
    como(B, 'aux_adm')
    assert.deepEqual(nomesDe((await lista({ q: PREFIXO })).itens), ['Bia'])
    assert.deepEqual((await lista({ q: '#1' })).itens, [])
    assert.deepEqual((await lista({ q: '#6' })).itens, [])
  })

  test('busca por número: "#1" devolve só a Maria', async () => {
    como(A, 'vendedor')
    assert.deepEqual(nomesDe((await lista({ q: '#1' })).itens), ['Maria'])
  })

  test('total do orçamento soma os itens gravados (2 x R$ 100 = R$ 200)', async () => {
    como(A, 'vendedor')
    const maria = (await lista({ q: '#1' })).itens[0]
    assert.equal(Number(maria.total), 200)
  })

  test('paginação: 15 por página; o 16º vai para a página 2, sem repetir', async () => {
    const lote = []
    for (let n = 0; n < 12; n++) lote.push(await semearOrcamento(A, { numero: 100 + n, cliente: `Lote ${n}`, alteradoDias: 0 }))
    try {
      como(A, 'aux_adm')
      const p1 = await lista({ q: PREFIXO, pagina: 1 })
      const p2 = await lista({ q: PREFIXO, pagina: 2 })
      assert.equal(p1.total, 16)
      assert.equal(p1.itens.length, 15)
      assert.equal(p2.itens.length, 1)
      const ids = [...p1.itens, ...p2.itens].map(i => i.id)
      assert.equal(new Set(ids).size, 16)
    } finally {
      await db.execute(sql`delete from orcamentos_pecas where id = any(${sql.param(lote)}::uuid[])`)
    }
  })

  test('liberação desligada: recusa com a frase única, para qualquer papel', async () => {
    await desligarLiberacao(db, CHAVE)
    for (const papel of ['aux_adm', 'vendedor', 'admin_socio'] as const) {
      como(A, papel)
      assert.deepEqual(await listarOrcamentosPecasAction({ q: PREFIXO }), { ok: false, erro: DESLIGADA }, papel)
    }
  })

  test('mecânico não lista: "Sem permissão"', async () => {
    como(A, 'mecanico')
    assert.deepEqual(await listarOrcamentosPecasAction({ q: PREFIXO }), { ok: false, erro: 'Sem permissão' })
  })

  test('sem login: a ação não responde', async () => {
    semLogin = true
    try {
      await assert.rejects(listarOrcamentosPecasAction({ q: PREFIXO }), /sem login/)
    } finally { semLogin = false }
  })
})

describe('lerOrcamentoPecasAction (reabrir)', () => {
  const NAO_ENCONTRADO = 'Orçamento não encontrado'

  test('reabrir devolve o que foi gravado, mesmo que o catálogo tenha mudado depois', async () => {
    como(A, 'vendedor')
    await db.execute(sql`update pecas_catalogo set valor = 999 where id = ${A.peca}`)
    try {
      const r = await lerOrcamentoPecasAction(ids.maria)
      assert.ok(r.ok, r.ok ? '' : r.erro)
      assert.equal(r.dados.numero, 1)
      assert.equal(r.dados.razaoSocial, 'Grupo de teste')
      assert.equal(r.dados.loja?.nome, 'Loja de teste')
      assert.equal(r.dados.loja?.endereco, 'Rua de teste, 1')
      assert.equal(r.dados.cliente, `${PREFIXO} Maria`)
      assert.deepEqual(r.dados.linhas.map(l => [l.nome, l.quantidade, l.unitario]), [['Retrovisor', 2, 100]])
      assert.equal(r.dados.hoje, hojeBrt())
    } finally {
      await db.execute(sql`update pecas_catalogo set valor = 100 where id = ${A.peca}`)
    }
  })

  test('outra Conta, id inexistente, id vencido e id que não é UUID: a mesma frase', async () => {
    como(A, 'admin_socio')
    for (const id of [ids.bia, randomUUID(), ids.velho, 'nao-e-um-uuid']) {
      assert.deepEqual(await lerOrcamentoPecasAction(id), { ok: false, erro: NAO_ENCONTRADO }, id)
    }
    como(A, 'vendedor')
    assert.deepEqual(await lerOrcamentoPecasAction(ids.velho), { ok: false, erro: NAO_ENCONTRADO })
  })

  test('vendedora da loja 2 não reabre o da loja 1; o gestor do grupo reabre', async () => {
    como(A, 'vendedorOutraLoja')
    assert.deepEqual(await lerOrcamentoPecasAction(ids.maria), { ok: false, erro: NAO_ENCONTRADO })
    como(A, 'admin_socio')
    assert.equal((await lerOrcamentoPecasAction(ids.maria)).ok, true)
  })

  test('liberação desligada: recusa com a frase única, para qualquer papel', async () => {
    await desligarLiberacao(db, CHAVE)
    for (const papel of ['aux_adm', 'vendedor', 'admin_socio'] as const) {
      como(A, papel)
      assert.deepEqual(await lerOrcamentoPecasAction(ids.maria), { ok: false, erro: DESLIGADA }, papel)
    }
  })

  test('mecânico não reabre: "Sem permissão"', async () => {
    como(A, 'mecanico')
    assert.deepEqual(await lerOrcamentoPecasAction(ids.maria), { ok: false, erro: 'Sem permissão' })
  })
})

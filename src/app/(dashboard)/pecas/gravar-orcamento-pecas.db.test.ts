// Gravar o orçamento de peças (#424): Conta A x Conta B, pedido forjado, preço, número por grupo com gravações
// simultâneas de verdade (conexões do pool em paralelo, dados commitados). Contagem sempre filtrada pelo que o teste criou.
import { after, before, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import {
  apagarContasSemeadas, cnpjDeTeste, idDoInsert, semearContaBase, semearDoisCnpjs, semearGrupo, semearLoja, semearUsuario, type Base,
} from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const mocks = [mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })]

type Db = typeof import('@/lib/db')
let db: Db['db']
let gravarOrcamentoPecas: typeof import('./gravar-orcamento-pecas')['gravarOrcamentoPecas']
const PREFIXO = 'ORCPEC424'
const bases: Base[] = []

type Cenario = Base & { aux: string; vendedor: string; mecanico: string; socio: string; peca: string; outraLoja: string }
async function semear(nome: string, cnpj: string): Promise<Cenario> {
  const base = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj }))
  bases.push(base)
  return db.transaction(async tx => ({
    ...base,
    aux: await semearUsuario(tx, base, { papel: 'aux_adm' }),
    vendedor: await semearUsuario(tx, base, { papel: 'vendedor' }),
    mecanico: await semearUsuario(tx, base, { papel: 'mecanico' }),
    socio: await semearUsuario(tx, base, { papel: 'admin_socio', semLoja: true, comGrupo: true }),
    peca: await idDoInsert(tx, sql`insert into pecas_catalogo (nome, valor, conta_id) values ('Retrovisor', 100, ${base.contaId}) returning id`),
    outraLoja: await semearLoja(tx, base.grupoId, `Loja 2 ${nome}`),
  }))
}
const como = (c: Cenario, papel: 'aux_adm' | 'vendedor' | 'mecanico' | 'admin_socio') => {
  const id = { aux_adm: c.aux, vendedor: c.vendedor, mecanico: c.mecanico, admin_socio: c.socio }[papel]
  return sessaoDe(c, papel, id, papel === 'admin_socio' ? { lojaId: null, gruposAcesso: [c.grupoId] } : {})
}
const gravar = (c: Cenario, papel: Parameters<typeof como>[1], pedido: Parameters<typeof gravarOrcamentoPecas>[1]) =>
  gravarOrcamentoPecas(como(c, papel) as never, pedido)
const item = (c: Cenario, extra: Record<string, unknown> = {}) => ({ pecaId: c.peca, quantidade: 1, ...extra })
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows
const doGrupo = (grupoId: string) => linhas(sql`select * from orcamentos_pecas where grupo_id = ${grupoId} order by numero`)
const recusado = (p: Promise<unknown>, msg: string) => assert.rejects(p, (e: Error) => e.message === msg)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ gravarOrcamentoPecas } = await import('./gravar-orcamento-pecas'))
})

after(async () => {
  const contaIds = bases.map(b => b.contaId)
  const grupos = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
  await db.execute(sql`delete from orcamentos_pecas_itens where grupo_id in ${grupos}`)
  await db.execute(sql`delete from orcamentos_pecas where grupo_id in ${grupos}`)
  await db.execute(sql`delete from orcamentos_pecas_numeracao where grupo_id in ${grupos}`)
  await db.execute(sql`delete from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[])`)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds, prefixo: PREFIXO }))
  mocks.forEach(m => m.restore())
})

describe('gravar orçamento de peças', () => {
  test('grava com grupo, loja, número, autor e datas do servidor; campos a mais no pedido são ignorados', async () => {
    const A = await semear('A1', '00000000000601')
    const B = await semear('B1', '00000000000602')
    await db.execute(sql`update grupos set razao_social = 'Razão da Conta A Ltda' where id = ${A.grupoId}`)
    const forjado = { cliente: ' Maria ', itens: [item(A, { valorUnitario: 80, descricao: 'x', grupoId: B.grupoId })], grupoId: B.grupoId, numero: 99, criadoPor: B.aux, alteradoEm: '2000-01-01', lojaNome: 'Falsa' }
    const r = await gravar(A, 'aux_adm', forjado as never)

    assert.equal(r.numero, 1)
    const [o] = await doGrupo(A.grupoId)
    assert.equal(o.id, r.id)
    assert.equal(o.loja_id, A.lojaId)
    assert.equal(o.numero, 1)
    assert.equal(o.cliente_nome, 'Maria')
    assert.equal(o.razao_social, 'Razão da Conta A Ltda')
    assert.equal(o.loja_nome, `Loja ${PREFIXO} A1`)
    assert.equal(o.criado_por, A.aux)
    assert.equal(o.alterado_por, A.aux)
    assert.equal(new Date(o.criado_em).getTime(), new Date(o.alterado_em).getTime())
    assert.ok(new Date(o.alterado_em).getFullYear() >= 2026)
    assert.equal((await doGrupo(B.grupoId)).length, 0)
    const its = await linhas(sql`select * from orcamentos_pecas_itens where orcamento_id = ${r.id}`)
    assert.deepEqual(its.map(i => [i.grupo_id, i.descricao, i.quantidade, i.valor_unitario, i.posicao]), [[A.grupoId, 'Retrovisor', 1, '80.00', 0]])
    assert.equal(r.folha.razaoSocial, 'Razão da Conta A Ltda')
    assert.deepEqual(r.folha.linhas, [{ nome: 'Retrovisor', quantidade: 1, unitario: 80, subtotal: 80 }])
  })

  test('sem razão social a folha usa o nome do grupo; o preço gravado não muda se o catálogo mudar depois', async () => {
    const A = await semear('A2', '00000000000603')
    const r = await gravar(A, 'vendedor', { cliente: '', itens: [item(A, { quantidade: 2 })] })
    assert.equal(r.folha.razaoSocial, `${PREFIXO} A2`)
    await db.execute(sql`update pecas_catalogo set valor = 250 where id = ${A.peca}`)
    const [i] = await linhas(sql`select valor_unitario, quantidade from orcamentos_pecas_itens where orcamento_id = ${r.id}`)
    assert.deepEqual([i.valor_unitario, i.quantidade], ['100.00', 2])
  })

  test('preço: vendedor que forja valor fica no catálogo; gestor ajusta; 3 casas é recusado', async () => {
    const A = await semear('A3', '00000000000604')
    const doVendedor = await gravar(A, 'vendedor', { cliente: '', itens: [item(A, { valorUnitario: 0.01 })] })
    assert.equal(doVendedor.folha.linhas[0].unitario, 100)
    const doGestor = await gravar(A, 'aux_adm', { cliente: '', itens: [item(A, { valorUnitario: 80 })] })
    assert.equal(doGestor.folha.linhas[0].unitario, 80)
    for (const v of [12.5, 1234.56, 999999.99]) {
      assert.equal((await gravar(A, 'aux_adm', { cliente: '', itens: [item(A, { valorUnitario: v })] })).folha.linhas[0].unitario, v)
    }
    await recusado(gravar(A, 'aux_adm', { cliente: '', itens: [item(A, { valorUnitario: 80.005 })] }), 'Valor unitário inválido')
    assert.equal((await doGrupo(A.grupoId)).length, 5)
  })

  test('peça de outra Conta e peça inexistente recebem a mesma frase, e nada é gravado nem consome número', async () => {
    const A = await semear('A4', '00000000000605')
    const B = await semear('B4', '00000000000606')
    await recusado(gravar(A, 'aux_adm', { cliente: '', itens: [{ pecaId: B.peca, quantidade: 1 }] }), 'Peça não encontrada')
    await recusado(gravar(A, 'aux_adm', { cliente: '', itens: [{ pecaId: randomUUID(), quantidade: 1 }] }), 'Peça não encontrada')
    await recusado(gravar(A, 'aux_adm', { cliente: '', itens: [item(A), { pecaId: B.peca, quantidade: 1 }] }), 'Peça não encontrada')
    assert.equal((await doGrupo(A.grupoId)).length, 0)
    assert.equal((await gravar(A, 'aux_adm', { cliente: '', itens: [item(A)] })).numero, 1)
  })

  test('loja: quem é de loja grava sempre na própria; quem opera várias lojas manda uma do grupo; sem escolha ou fora do grupo recusa', async () => {
    const A = await semear('A5', '00000000000607')
    const B = await semear('B5', '00000000000608')
    const lojaDe = async (id: string) => (await doGrupo(A.grupoId)).find(o => o.id === id).loja_id
    // aux_adm e vendedor: o lojaId do pedido (de outra Conta ou de loja irmã) é ignorado.
    assert.equal(await lojaDe((await gravar(A, 'aux_adm', { lojaId: B.lojaId, cliente: '', itens: [item(A)] })).id), A.lojaId)
    assert.equal(await lojaDe((await gravar(A, 'aux_adm', { lojaId: A.outraLoja, cliente: '', itens: [item(A)] })).id), A.lojaId)
    assert.equal(await lojaDe((await gravar(A, 'vendedor', { cliente: '', itens: [item(A)] })).id), A.lojaId)
    // admin_socio: grava na loja que mandou, em qualquer loja do grupo.
    assert.equal(await lojaDe((await gravar(A, 'admin_socio', { lojaId: A.outraLoja, cliente: '', itens: [item(A)] })).id), A.outraLoja)
    assert.equal(await lojaDe((await gravar(A, 'admin_socio', { lojaId: A.lojaId, cliente: '', itens: [item(A)] })).id), A.lojaId)
    // Sem loja o servidor não adivinha; loja de outra Conta é recusada e não revela que existe.
    await recusado(gravar(A, 'admin_socio', { cliente: '', itens: [item(A)] }), 'Escolha a loja')
    await recusado(gravar(A, 'admin_socio', { lojaId: null, cliente: '', itens: [item(A)] }), 'Escolha a loja')
    await recusado(gravar(A, 'admin_socio', { lojaId: B.lojaId, cliente: '', itens: [item(A)] }), 'Sem permissão para esta loja')
    assert.equal((await doGrupo(A.grupoId)).length, 5)
    assert.equal((await doGrupo(B.grupoId)).length, 0)
  })

  test('mecânico não grava', async () => {
    const A = await semear('A6', '00000000000609')
    await recusado(gravar(A, 'mecanico', { cliente: '', itens: [item(A)] }), 'Sem permissão')
    assert.equal((await doGrupo(A.grupoId)).length, 0)
  })

  test('número por grupo: cada grupo começa do 1 e avança sozinho', async () => {
    const A = await semear('A7', '00000000000610')
    const B = await semear('B7', '00000000000611')
    for (let i = 0; i < 3; i++) await gravar(A, 'aux_adm', { cliente: '', itens: [item(A)] })
    assert.equal((await gravar(B, 'aux_adm', { cliente: '', itens: [item(B)] })).numero, 1)
    assert.deepEqual((await doGrupo(A.grupoId)).map(o => o.numero), [1, 2, 3])
  })

  test('gravações simultâneas no mesmo grupo não repetem nem pulam número', async () => {
    const A = await semear('A8', '00000000000612')
    const B = await semear('B8', '00000000000613')
    const todos = await Promise.all([
      ...Array.from({ length: 8 }, () => gravar(A, 'aux_adm', { cliente: '', itens: [item(A)] })),
      ...Array.from({ length: 4 }, () => gravar(B, 'vendedor', { cliente: '', itens: [item(B)] })),
    ])
    assert.equal(todos.length, 12)
    assert.deepEqual((await doGrupo(A.grupoId)).map(o => o.numero), [1, 2, 3, 4, 5, 6, 7, 8])
    assert.deepEqual((await doGrupo(B.grupoId)).map(o => o.numero), [1, 2, 3, 4])
  })

  test('apagar o último orçamento não devolve o número: o seguinte é o próximo, não o repetido', async () => {
    const A = await semear('A9', '00000000000614')
    await gravar(A, 'aux_adm', { cliente: '', itens: [item(A)] })
    const segundo = await gravar(A, 'aux_adm', { cliente: '', itens: [item(A)] })
    await db.execute(sql`delete from orcamentos_pecas where id = ${segundo.id}`)
    assert.equal((await gravar(A, 'aux_adm', { cliente: '', itens: [item(A)] })).numero, 3)
  })

  test('gravação que falha depois de pegar o número não consome número', async () => {
    const A = await semear('A11', cnpjDeTeste())
    const falha = await idDoInsert(db as never, sql`insert into pecas_catalogo (nome, valor, conta_id) values ('FALHA424', 10, ${A.contaId}) returning id`)
    // A falha acontece no insert dos itens, já com o número tirado do contador (a validação e a peça passaram).
    await db.execute(sql`create or replace function falha_item_424() returns trigger language plpgsql as $$
      begin if new.descricao = 'FALHA424' then raise exception 'falha de teste 424'; end if; return new; end $$`)
    await db.execute(sql`create trigger falha_item_424 before insert on orcamentos_pecas_itens for each row execute function falha_item_424()`)
    try {
      await assert.rejects(gravar(A, 'aux_adm', { cliente: '', itens: [item(A), { pecaId: falha, quantidade: 1 }] }), /Failed query: insert into "orcamentos_pecas_itens"/)
    } finally {
      await db.execute(sql`drop trigger falha_item_424 on orcamentos_pecas_itens`)
      await db.execute(sql`drop function falha_item_424()`)
    }
    assert.equal((await doGrupo(A.grupoId)).length, 0)
    assert.equal((await gravar(A, 'aux_adm', { cliente: '', itens: [item(A)] })).numero, 1)
  })

  test('peça do catálogo com preço acima do limite do orçamento: recusa com frase clara, sem erro cru nem número consumido', async () => {
    const A = await semear('A12', '00000000000618')
    await db.execute(sql`update pecas_catalogo set valor = 1500000, nome = 'Peça cara' where id = ${A.peca}`)
    for (const papel of ['vendedor', 'aux_adm'] as const) {
      await recusado(gravar(A, papel, { cliente: '', itens: [item(A)] }), 'Valor de "Peça cara" acima do limite do orçamento')
    }
    assert.equal((await doGrupo(A.grupoId)).length, 0)
    await db.execute(sql`update pecas_catalogo set valor = 999999.99 where id = ${A.peca}`)
    assert.equal((await gravar(A, 'vendedor', { cliente: '', itens: [item(A)] })).numero, 1)
  })

  test('o banco barra item de outro grupo no orçamento, mais de 100 itens e valor fora da faixa', async () => {
    const A = await semear('A10', '00000000000615')
    const B = await semear('B10', '00000000000616')
    const r = await gravar(A, 'aux_adm', { cliente: '', itens: [item(A)] })
    const inserir = (grupoId: string, posicao: number, valor = 1) => db.execute(sql`insert into orcamentos_pecas_itens
      (orcamento_id, grupo_id, peca_id, posicao, descricao, quantidade, valor_unitario) values (${r.id}, ${grupoId}, ${A.peca}, ${posicao}, 'x', 1, ${valor})`)
    await assert.rejects(inserir(B.grupoId, 1))
    await assert.rejects(inserir(A.grupoId, 100))
    await assert.rejects(inserir(A.grupoId, 1, -1))
    await inserir(A.grupoId, 1)
  })

  test('orçamento da loja de 2 CNPJs sai com a razão do CNPJ da loja, mesmo com a loja marcada com outro grupo', async () => {
    const s = await db.transaction(tx => semearDoisCnpjs(tx, { prefixo: PREFIXO, nome: 'C1' }))
    bases.push(s)
    const c = await db.transaction(async tx => {
      const aux = await semearUsuario(tx, s, { papel: 'aux_adm' })
      const peca = await idDoInsert(tx, sql`insert into pecas_catalogo (nome, valor, conta_id) values ('Retrovisor', 100, ${s.contaId}) returning id`)
      const voe = await semearGrupo(tx, s.contaId, { prefixo: PREFIXO, nome: 'Voe', cnpj: cnpjDeTeste() })
      await tx.execute(sql`update grupos set razao_social = 'EMPRESA VOE' where id = ${voe.grupoId}`)
      await tx.execute(sql`update lojas set grupo_contrato_id = ${voe.grupoId} where id = ${s.lojaId}`)
      return { ...s, aux, vendedor: aux, mecanico: aux, socio: aux, peca, outraLoja: s.lojaBId }
    })
    const r = await gravar(c, 'aux_adm', { cliente: 'Maria', itens: [item(c)] } as never)
    const [o] = await doGrupo(s.grupoId)
    assert.equal(o.razao_social, 'EMPRESA A')
    assert.equal(r.folha.razaoSocial, 'EMPRESA A')
  })
})

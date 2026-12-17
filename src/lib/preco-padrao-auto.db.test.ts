// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/pedido-venda.db.test.ts.
// O preço padrão entra em cada loja ativa do grupo, uma a uma, nunca no CD (#882).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearCd, semearContaBase, semearLoja } from '@/test/semear-conta'
import { semearPrecoPadrao } from '@/test/semear-preco-padrao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Tabela = typeof import('@/lib/tabela-preco-padrao')
let db: typeof import('@/lib/db')['db']
let preencherGrupos: Tabela['preencherGruposComPrecoPadrao']
let preencherConta: Tabela['preencherContaComPrecoPadrao']
let preencherLojas: Tabela['preencherLojasComPrecoPadrao']
let travarPrecificacaoDaLoja: Tabela['travarPrecificacaoDaLoja']
let ocultarModelo: typeof import('@/lib/modelos-da-conta')['ocultarModelo']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ preencherGruposComPrecoPadrao: preencherGrupos, preencherContaComPrecoPadrao: preencherConta, preencherLojasComPrecoPadrao: preencherLojas, travarPrecificacaoDaLoja } = await import('@/lib/tabela-preco-padrao'))
  ;({ ocultarModelo } = await import('@/lib/modelos-da-conta'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Conta A com duas lojas ativas, uma desativada e um CD no grupo A; Conta B com uma loja. */
async function cenario(tx: Tx) {
  const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
  const modelo = (marca: string, nome: string) => linha(sql`
    insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values (${marca}, ${nome}, 'autopropelido', '1000', 'M', '32') returning id`)
  const conta = async (nome: string, marcas: string[]) => {
    const c = await linha(sql`insert into contas (nome) values (${nome}) returning id`)
    for (const m of marcas) await tx.execute(sql`insert into conta_marcas (conta_id, marca) values (${c.id}, ${m})`)
    return c
  }
  const grupo = (nome: string, cnpj: string, contaId: string) =>
    linha(sql`insert into grupos (nome, cnpj, conta_id) values (${nome}, ${cnpj}, ${contaId}) returning id`)

  const fabrica = 'Fabrica522'
  const giga = await modelo(fabrica, 'GIGAAUTO522')
  const bob = await modelo(fabrica, 'BOBAUTO522')
  const outra = await modelo('Outra522', 'OUTRAAUTO522')
  for (const [m, p] of [[giga, '10000.00'], [bob, '12000.00'], [outra, '5000.00']] as const) {
    await tx.execute(sql`insert into tabela_preco_padrao (modelo_id, preco, competencia) values (${m.id}, ${p}, '2026-10')`)
  }
  const contaA = await conta('Auto 522 A', [fabrica])
  const contaB = await conta('Auto 522 B', ['Outra522'])
  const grupoA = await grupo('Auto 522 A', '00000000052211', contaA.id)
  const grupoB = await grupo('Auto 522 B', '00000000052212', contaB.id)
  const lojas = {
    a1: await semearLoja(tx, grupoA.id, 'Auto 522 A1'),
    a2: await semearLoja(tx, grupoA.id, 'Auto 522 A2'),
    aFechada: await semearLoja(tx, grupoA.id, 'Auto 522 A fechada'),
    cd: await semearCd(tx, grupoA.id, 'Auto 522 CD'),
    b1: await semearLoja(tx, grupoB.id, 'Auto 522 B1'),
  }
  await tx.execute(sql`update lojas set ativa = false where id = ${lojas.aFechada}`)
  return { giga, bob, outra, contaA, contaB, grupoA, grupoB, lojas }
}

const precos = async (tx: Tx, lojaId: string) => Object.fromEntries(
  ((await tx.execute(sql`select nome, valor_minimo from precificacao_loja where loja_id = ${lojaId} and nome like '%AUTO522' order by nome`)) as unknown as
    { rows: { nome: string; valor_minimo: string }[] }).rows.map(r => [r.nome, r.valor_minimo]))

const DO_PADRAO = { BOBAUTO522: '12000.00', GIGAAUTO522: '10000.00' }

test('preço padrão: cada loja ativa do grupo recebe só o que falta, sem trocar o que existe, e só de marca que a Conta tem', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo) values (${c.lojas.a1}, 'BOBAUTO522', '11111.00')`)

    // A1 só recebe o GIGA; A2 recebe os dois. OUTRAAUTO522 é de marca que a Conta A não tem: ninguém recebe.
    assert.equal(await preencherGrupos([c.grupoA.id], tx), 3)
    assert.deepEqual(await precos(tx, c.lojas.a1), { BOBAUTO522: '11111.00', GIGAAUTO522: '10000.00' })
    assert.deepEqual(await precos(tx, c.lojas.a2), DO_PADRAO)

    // Rodar de novo não muda nada (nunca atualiza linha existente).
    assert.equal(await preencherGrupos([c.grupoA.id], tx), 0)
    throw new Desfazer()
  }), Desfazer)
})

test('preço padrão: o CD e a loja desativada do grupo não recebem nenhuma linha', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await preencherGrupos([c.grupoA.id], tx)
    await preencherConta(c.contaA.id, tx)
    assert.deepEqual(await precos(tx, c.lojas.cd), {})
    assert.deepEqual(await precos(tx, c.lojas.aFechada), {})
    // Pedir a loja pelo id também não abre exceção para o CD nem para a desativada.
    assert.equal(await preencherLojas([c.lojas.cd, c.lojas.aFechada], tx), 0)
    assert.deepEqual(await precos(tx, c.lojas.a1), DO_PADRAO)
    throw new Desfazer()
  }), Desfazer)
})

test('preço padrão: preencher a Conta A não cria nada na loja da B, e a B só recebe a marca dela', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await preencherConta(c.contaA.id, tx)
    assert.deepEqual(await precos(tx, c.lojas.b1), {})

    await preencherConta(c.contaB.id, tx)
    assert.deepEqual(await precos(tx, c.lojas.b1), { OUTRAAUTO522: '5000.00' })
    assert.deepEqual(await precos(tx, c.lojas.a1), DO_PADRAO)
    assert.deepEqual(await precos(tx, c.lojas.a2), DO_PADRAO)
    throw new Desfazer()
  }), Desfazer)
})

test('preço padrão: modelo oculto não recebe; ao voltar a ficar visível, recebe', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await ocultarModelo(c.contaA.id, c.giga.id, true, tx)
    await preencherConta(c.contaA.id, tx)
    assert.deepEqual(await precos(tx, c.lojas.a1), { BOBAUTO522: '12000.00' })

    await ocultarModelo(c.contaA.id, c.giga.id, false, tx)
    await preencherConta(c.contaA.id, tx)
    assert.deepEqual(await precos(tx, c.lojas.a1), DO_PADRAO)
    throw new Desfazer()
  }), Desfazer)
})

test('preço padrão: preencher um grupo (Entrada) não mexe nas lojas de outro grupo da mesma Conta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const outro = ((await tx.execute(sql`insert into grupos (nome, cnpj, conta_id) values ('Auto 522 A2', '00000000052213', ${c.contaA.id}) returning id`)) as unknown as { rows: { id: string }[] }).rows[0]
    const lojaDoOutro = await semearLoja(tx, outro.id, 'Auto 522 A2 loja')
    await preencherGrupos([outro.id], tx)
    assert.deepEqual(await precos(tx, lojaDoOutro), DO_PADRAO)
    assert.deepEqual(await precos(tx, c.lojas.a1), {})
    throw new Desfazer()
  }), Desfazer)
})

test('preço padrão: Conta sem nenhuma marca marcada não recebe; ao marcar a marca do modelo, recebe', async () => {
  await assert.rejects(db.transaction(async tx => {
    await cenario(tx)
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const contaC = await linha(sql`insert into contas (nome) values ('Auto 522 C') returning id`)
    const grupoC = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Auto 522 C', '00000000052214', ${contaC.id}) returning id`)
    const lojaC = await semearLoja(tx, grupoC.id, 'Auto 522 C1')

    // Sem conta_marcas a Conta vê o catálogo inteiro (#287), mas não recebe a tabela padrão.
    assert.equal(await preencherConta(contaC.id, tx), 0)
    assert.deepEqual(await precos(tx, lojaC), {})

    await tx.execute(sql`insert into conta_marcas (conta_id, marca) values (${contaC.id}, 'Fabrica522')`)
    await preencherConta(contaC.id, tx)
    assert.deepEqual(await precos(tx, lojaC), DO_PADRAO)
    throw new Desfazer()
  }), Desfazer)
})

// Sem índice único em (loja, nome): quem confere "já tem preço?" e depois insere segura a trava da loja (N3 da revisão do PR1).
// Outra gravação que já tem a trava (uma transação aberta) faz a preenchida esperar e, ao entrar, ver a linha que ela criou: sem a
// trava, a preenchida terminaria antes e o modelo ficaria repetido. Dados gravados de verdade e apagados no fim: a marca é só
// deste teste, então nenhum outro teste de banco recebe o preço padrão dele.
test('preço padrão: com outra gravação segurando a trava da loja, a preenchida espera e não repete o modelo', async () => {
  const base = await semearContaBase(db, { prefixo: 'PA522', nome: 'trava', cnpj: cnpjDeTeste() })
  const padrao = await semearPrecoPadrao(db, base.contaId, '9000.00')
  try {
    let travou!: () => void
    const trava = new Promise<void>(r => { travou = r })
    const dono = db.transaction(async tx => {
      await travarPrecificacaoDaLoja(tx, base.lojaId)
      travou()
      await new Promise(r => setTimeout(r, 400))
      await tx.execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo) values (${base.lojaId}, ${padrao.nome}, '1.00')`)
    })
    await trava
    const inseridos = await preencherLojas([base.lojaId])
    await dono
    assert.equal(inseridos, 0)
    const [{ n }] = ((await db.execute(sql`select count(*)::int as n from precificacao_loja where loja_id = ${base.lojaId} and nome = ${padrao.nome}`)) as unknown as { rows: { n: number }[] }).rows
    assert.equal(n, 1)
  } finally {
    await padrao.apagar()
    await apagarContasSemeadas(db, { contaIds: [base.contaId], prefixo: 'PA522' })
  }
})

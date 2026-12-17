// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/pedido-venda.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearContaVazia, semearGrupo, semearLoja } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Prec = typeof import('@/lib/precificacao-modelos')
let db: Db['db']
let catalogoDePrecificacao: Prec['catalogoDePrecificacao']
let modeloPrecificavel: Prec['modeloPrecificavel']
let salvarPrecoDoModelo: Prec['salvarPrecoDoModelo']
let salvarPadraoSimulador: Prec['salvarPadraoSimulador']
let ocultarModelo: typeof import('@/lib/modelos-da-conta')['ocultarModelo']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ catalogoDePrecificacao, modeloPrecificavel, salvarPrecoDoModelo, salvarPadraoSimulador } = await import('@/lib/precificacao-modelos'))
  ;({ ocultarModelo } = await import('@/lib/modelos-da-conta'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

test('precificação: a Conta B não vê nem precifica o modelo próprio da A, e o estoque é por modelo e loja', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const contaA = await linha(sql`insert into contas (nome) values ('Prec 496 A') returning id`)
    const contaB = await linha(sql`insert into contas (nome) values ('Prec 496 B') returning id`)
    const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Prec 496 A', '00000000049601', ${contaA.id}) returning id`)
    const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Prec 496 B', '00000000049602', ${contaB.id}) returning id`)
    const lojaA = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja 496 A', 'C', 'R', ${grupoA.id}) returning id`)
    const lojaB = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja 496 B', 'C', 'R', ${grupoB.id}) returning id`)
    const plataforma = await linha(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('TESTE-496', 'P496', 'autopropelido', '1000', '', '') returning id`)
    const oculto = await linha(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('TESTE-496', 'OCULTO496', 'autopropelido', '1000', '', '') returning id`)
    // Mesmo nome do da plataforma com outra grafia: era o que casava o estoque errado.
    const daA = await linha(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max, conta_id) values ('TESTE-496', 'p496 a', 'autopropelido', '1000', '', '', ${contaA.id}) returning id`)
    await ocultarModelo(contaB.id, oculto.id, true, tx)
    for (const [loja, modelo, n] of [[lojaA, plataforma, 2], [lojaB, plataforma, 1], [lojaA, daA, 1]] as const) {
      for (let i = 0; i < n; i++) {
        await tx.execute(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
          values (${`PREC496${loja.id.slice(0, 4)}${modelo.id.slice(0, 4)}${i}`}, ${modelo.id}, ${loja.id}, 'CINZA', '1', 'disponivel', 'disponivel')`)
      }
    }

    const doTeste = <T extends { marca: string }>(l: T[]) => l.filter(m => m.marca === 'TESTE-496')
    const deB = doTeste(await catalogoDePrecificacao(contaB.id, [lojaB.id], tx))
    assert.deepEqual(deB.map(m => [m.modelo, m.estoqueDisponivel]), [['P496', 1]], 'B: sem o modelo da A nem o oculto; só o estoque de B')

    const deA = doTeste(await catalogoDePrecificacao(contaA.id, [lojaA.id], tx))
    assert.deepEqual(
      deA.map(m => [m.modelo, m.estoqueDisponivel]).sort(),
      [['OCULTO496', 0], ['P496', 2], ['p496 a', 1]],
      'A: plataforma + o dela, cada um com o próprio estoque',
    )

    assert.equal(await modeloPrecificavel(contaB.id, 'P496 A', tx), false, 'B não precifica o modelo da A')
    assert.equal(await modeloPrecificavel(contaB.id, 'OCULTO496', tx), false, 'nem o que ocultou')
    assert.equal(await modeloPrecificavel(contaB.id, 'NAOEXISTE496', tx), false)
    assert.equal(await modeloPrecificavel(contaB.id, ' p496 ', tx), true)
    assert.equal(await modeloPrecificavel(contaA.id, 'P496 A', tx), true)
    throw new Desfazer()
  }), Desfazer)
})

type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]

async function duasContas(tx: Tx) {
  const grupoDaConta = async (nome: string, cnpj: string) => {
    const contaId = await semearContaVazia(tx, { prefixo: 'PR683', nome })
    const { grupoId, lojaId } = await semearGrupo(tx, contaId, { prefixo: 'PR683', nome, cnpj })
    // O preço é da loja (#882): `loja` é o que o servidor passa depois de conferir a loja, `id` segue sendo o do grupo.
    return { id: grupoId, contaId, lojaId, loja: { id: lojaId, contaId } }
  }
  const a = await grupoDaConta('A', '00000000068301')
  const b = await grupoDaConta('B', '00000000068302')
  await tx.execute(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('TESTE-12X', 'M12X', 'autopropelido', '1000', '', '')`)
  return { a, b }
}

async function precoDaLoja(tx: Tx, lojaId: string) {
  const r = (await tx.execute(sql`select id, valor_minimo, valor_12x from precificacao_loja where loja_id = ${lojaId} and nome = 'M12X'`)) as unknown as {
    rows: { id: string; valor_minimo: string; valor_12x: string | null }[]
  }
  return r.rows[0] ?? null
}

test('valor em 12x: grava, mantém quando não vem e limpa quando vem vazio', async () => {
  await assert.rejects(db.transaction(async tx => {
    const { a } = await duasContas(tx)
    await salvarPrecoDoModelo(a.loja, { nome: 'm12x', valorMinimo: '12990', valor12x: '15600' }, tx)
    const criado = (await precoDaLoja(tx, a.lojaId))!
    assert.deepEqual([criado.valor_minimo, criado.valor_12x], ['12990.00', '15600.00'])

    await salvarPrecoDoModelo(a.loja, { precId: criado.id, nome: 'M12X', valorMinimo: '12500', valor12x: '15600.00' }, tx)
    const editado = (await precoDaLoja(tx, a.lojaId))!
    assert.deepEqual([editado.valor_minimo, editado.valor_12x], ['12500.00', '15600.00'])

    // Sem o campo (diálogo no padrão 'taxas', que esconde o 12x): o 12x fica como estava.
    await salvarPrecoDoModelo(a.loja, { precId: criado.id, nome: 'M12X', valorMinimo: '12400' }, tx)
    assert.equal((await precoDaLoja(tx, a.lojaId))!.valor_12x, '15600.00')

    await salvarPrecoDoModelo(a.loja, { precId: criado.id, nome: 'M12X', valorMinimo: '12500', valor12x: '' }, tx)
    assert.equal((await precoDaLoja(tx, a.lojaId))!.valor_12x, null)

    // O campo de moeda devolve "0.00" quando o administrador apaga o valor: também limpa, sem erro.
    for (const zero of ['0', '0.00']) {
      await salvarPrecoDoModelo(a.loja, { precId: criado.id, nome: 'M12X', valorMinimo: '12500', valor12x: '15600' }, tx)
      await salvarPrecoDoModelo(a.loja, { precId: criado.id, nome: 'M12X', valorMinimo: '12500', valor12x: zero }, tx)
      assert.equal((await precoDaLoja(tx, a.lojaId))!.valor_12x, null, zero)
    }

    await assert.rejects(salvarPrecoDoModelo(a.loja, { precId: criado.id, nome: 'M12X', valorMinimo: '12500', valor12x: '-1' }, tx), /Valor em 12x inválido/)
    throw new Desfazer()
  }), Desfazer)
})

test('preço do modelo: o id de preço de outra Conta ou de outra loja do grupo é recusado, igual ao id inexistente, e nada muda', async () => {
  await assert.rejects(db.transaction(async tx => {
    const { a, b } = await duasContas(tx)
    const irmaDeA = await semearLoja(tx, a.id, 'PR683 irmã de A')
    await salvarPrecoDoModelo(a.loja, { nome: 'M12X', valorMinimo: '12990', valor12x: '15600' }, tx)
    const daA = (await precoDaLoja(tx, a.lojaId))!

    // O id de A procurado como se fosse da loja de B, ou da irmã de A, não acha linha: recusa e nada muda, em nenhuma loja.
    const frase = { message: 'Preço não encontrado' }
    await assert.rejects(salvarPrecoDoModelo(b.loja, { precId: daA.id, nome: 'M12X', valorMinimo: '1', valor12x: '2' }, tx), frase)
    await assert.rejects(salvarPrecoDoModelo({ id: irmaDeA, contaId: a.contaId }, { precId: daA.id, nome: 'M12X', valorMinimo: '1', valor12x: '2' }, tx), frase)
    await assert.rejects(salvarPrecoDoModelo(a.loja, { precId: '00000000-0000-4000-8000-000000000001', nome: 'M12X', valorMinimo: '1' }, tx), frase)
    await assert.rejects(salvarPrecoDoModelo(a.loja, { precId: 'nao-e-uuid', nome: 'M12X', valorMinimo: '1' }, tx), frase)
    assert.deepEqual(await precoDaLoja(tx, a.lojaId), daA, 'o preço da A ficou igual')
    assert.equal(await precoDaLoja(tx, b.lojaId), null)
    assert.equal(await precoDaLoja(tx, irmaDeA), null)

    // O de B e o da irmã nascem pelo caminho de modelo novo, cada um na sua loja, sem tocar no da A.
    await salvarPrecoDoModelo(b.loja, { nome: 'M12X', valorMinimo: '1', valor12x: '2' }, tx)
    await salvarPrecoDoModelo({ id: irmaDeA, contaId: a.contaId }, { nome: 'M12X', valorMinimo: '3', valor12x: '4' }, tx)
    const deB = (await precoDaLoja(tx, b.lojaId))!
    const daIrma = (await precoDaLoja(tx, irmaDeA))!
    assert.deepEqual([deB.valor_minimo, deB.valor_12x], ['1.00', '2.00'])
    assert.deepEqual([daIrma.valor_minimo, daIrma.valor_12x], ['3.00', '4.00'])
    assert.deepEqual(await precoDaLoja(tx, a.lojaId), daA)
    throw new Desfazer()
  }), Desfazer)
})

test('padrão do simulador é por loja e não mexe nas taxas nem nas outras lojas', async () => {
  await assert.rejects(db.transaction(async tx => {
    const { a, b } = await duasContas(tx)
    const irmaDeA = await semearLoja(tx, a.id, 'PR683 irmã de A')
    await tx.execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao) values (${a.lojaId}, '{"12": 0.1}'), (${irmaDeA}, '{"12": 0.1}')`)
    const padrao = async (lojaId: string) => ((await tx.execute(sql`select padrao_simulador, taxas_cartao from configuracao_taxas_loja where loja_id = ${lojaId}`)) as unknown as {
      rows: { padrao_simulador: string; taxas_cartao: Record<string, number> }[]
    }).rows[0] ?? null
    assert.equal((await padrao(a.lojaId))!.padrao_simulador, 'taxas', 'quem já existe fica no padrão de hoje')

    await salvarPadraoSimulador(a.lojaId, 'avista_12x', tx)
    assert.deepEqual(await padrao(a.lojaId), { padrao_simulador: 'avista_12x', taxas_cartao: { 12: 0.1 } })
    assert.equal((await padrao(irmaDeA))!.padrao_simulador, 'taxas', 'a outra loja do grupo não mudou')
    assert.equal(await padrao(b.lojaId), null, 'a loja B não ganhou configuração')

    await salvarPadraoSimulador(b.lojaId, 'avista_12x', tx)
    await salvarPadraoSimulador(a.lojaId, 'taxas', tx)
    assert.equal((await padrao(b.lojaId))!.padrao_simulador, 'avista_12x')
    assert.equal((await padrao(a.lojaId))!.padrao_simulador, 'taxas')
    throw new Desfazer()
  }), Desfazer)
})

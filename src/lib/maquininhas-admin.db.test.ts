// Teste de banco: Postgres descartável, como src/lib/maquininhas.db.test.ts.
// Cadastro de maquininhas (#471): o sócio da Conta B não lista, não edita nem desativa as da Conta A.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, semearContaBase, semearDoisCnpjs } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let mod: typeof import('@/lib/maquininhas-admin')
let maquininhasDoGrupo: typeof import('@/lib/maquininhas')['maquininhasDoGrupo']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/maquininhas-admin')
  ;({ maquininhasDoGrupo } = await import('@/lib/maquininhas'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows

async function semearGrupo(tx: Tx, nome: string, cnpj: string) {
  const [conta] = await linhas(tx, sql`insert into contas (nome) values (${'MQ471 ' + nome}) returning id`)
  const [grupo] = await linhas(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${'MQ471 ' + nome}, ${cnpj}, ${conta.id}) returning id`)
  return grupo.id as string
}

// O grupo que o servidor entrega ao cadastro: id e Conta, lidos da linha do grupo.
async function doGestor(tx: Tx, grupoId: string) {
  const [g] = await linhas(tx, sql`select id, conta_id from grupos where id = ${grupoId}`)
  return { id: g.id as string, contaId: g.conta_id as string }
}

const gestorDe = (d: { grupoId: string; contaId: string }) => ({ id: d.grupoId, contaId: d.contaId })

test('grupo sem maquininha cadastra Rede e Outra; a venda passa a vê-las (#471)', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await semearGrupo(tx, 'Teresina', '71000000000101')
    await mod.criarMaquininha(tx, await doGestor(tx, g), { escolha: 'rede', nome: 'Rede Itaú' })
    await mod.criarMaquininha(tx, await doGestor(tx, g), { escolha: 'outra', nome: 'Sicredi' })
    assert.deepEqual(await maquininhasDoGrupo(tx, g), [
      { operadora: 'rede', nome: 'Rede Itaú' }, { operadora: 'sicredi', nome: 'Sicredi' },
    ])
    await assert.rejects(mod.criarMaquininha(tx, await doGestor(tx, g), { escolha: 'rede', nome: 'Outra Rede' }),
      { message: 'Essa operadora já está cadastrada no grupo' })
    await assert.rejects(mod.criarMaquininha(tx, await doGestor(tx, g), { escolha: 'outra', nome: '  ' }),
      { message: 'Informe o nome da maquininha' })
  })
})

test('desativar tira da venda e mantém na lista do cadastro; reativar volta (#471)', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await semearGrupo(tx, 'Desativa', '71000000000202')
    await mod.criarMaquininha(tx, await doGestor(tx, g), { escolha: 'stone', nome: 'Stone' })
    const [m] = await mod.listarMaquininhasDoCadastro(tx, g)
    await mod.definirMaquininhaAtiva(tx, g, m.id, false)
    assert.deepEqual(await maquininhasDoGrupo(tx, g), [])
    assert.equal((await mod.listarMaquininhasDoCadastro(tx, g))[0].ativo, false)
    await mod.definirMaquininhaAtiva(tx, g, m.id, true)
    assert.equal((await maquininhasDoGrupo(tx, g)).length, 1)
  })
})

test('Conta B não lista, não edita nem desativa maquininha da Conta A; mesma frase de inexistente (#471)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupo(tx, 'A', '71000000000303')
    const b = await semearGrupo(tx, 'B', '71000000000404')
    await mod.criarMaquininha(tx, await doGestor(tx, a), { escolha: 'stone', nome: 'Stone A' })
    const [daA] = await mod.listarMaquininhasDoCadastro(tx, a)

    assert.deepEqual(await mod.listarMaquininhasDoCadastro(tx, b), [])
    const naoEncontrada = { message: 'Maquininha não encontrada' }
    await assert.rejects(mod.editarMaquininha(tx, await doGestor(tx, b), daA.id, { escolha: 'rede', nome: 'Tomada' }), naoEncontrada)
    await assert.rejects(mod.definirMaquininhaAtiva(tx, b, daA.id, false), naoEncontrada)
    await assert.rejects(mod.editarMaquininha(tx, await doGestor(tx, b), '00000000-0000-0000-0000-000000000000', { escolha: 'rede', nome: 'X' }), naoEncontrada)

    // B pode cadastrar a mesma operadora no próprio grupo; a da A segue intacta.
    await mod.criarMaquininha(tx, await doGestor(tx, b), { escolha: 'stone', nome: 'Stone B' })
    assert.deepEqual(await maquininhasDoGrupo(tx, a), [{ operadora: 'stone', nome: 'Stone A' }])
  })
})

test('editar troca nome e operadora; não pode virar operadora já cadastrada no grupo (#471)', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await semearGrupo(tx, 'Edita', '71000000000505')
    await mod.criarMaquininha(tx, await doGestor(tx, g), { escolha: 'stone', nome: 'Stone' })
    await mod.criarMaquininha(tx, await doGestor(tx, g), { escolha: 'cielo', nome: 'Cielo' })
    const lista = await mod.listarMaquininhasDoCadastro(tx, g)
    const cielo = lista.find(m => m.operadora === 'cielo')!
    await assert.rejects(mod.editarMaquininha(tx, await doGestor(tx, g), cielo.id, { escolha: 'stone', nome: 'Cielo' }),
      { message: 'Essa operadora já está cadastrada no grupo' })
    await mod.editarMaquininha(tx, await doGestor(tx, g), cielo.id, { escolha: 'rede', nome: 'Rede da loja' })
    assert.deepEqual(await maquininhasDoGrupo(tx, g), [
      { operadora: 'rede', nome: 'Rede da loja' }, { operadora: 'stone', nome: 'Stone' },
    ])
  })
})

test('grupo de 2 CNPJs sem escolha: recusa com a frase do CNPJ e nada grava (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Varios' })
    await assert.rejects(mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone' }),
      { message: 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da maquininha.' })
    assert.deepEqual(await mod.listarMaquininhasDoCadastro(tx, d.grupoId), [])
  })
})

test('grupo de 1 CNPJ sem escolha: grava com o CNPJ único do grupo (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await semearGrupo(tx, 'Unico', '71000000000606')
    await mod.criarMaquininha(tx, await doGestor(tx, g), { escolha: 'stone', nome: 'Stone' })
    const [m] = await linhas(tx, sql`select cnpj_grupo_id from maquininhas where grupo_id = ${g}`)
    assert.equal(m.cnpj_grupo_id, await cnpjIdDoGrupo(tx, g))
  })
})

test('grupo de 2 CNPJs com escolha: grava a maquininha no CNPJ escolhido (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Escolhe' })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone B', cnpjGrupoId: d.cnpjBId })
    const [m] = await linhas(tx, sql`select cnpj_grupo_id from maquininhas where grupo_id = ${d.grupoId}`)
    assert.equal(m.cnpj_grupo_id, d.cnpjBId)
  })
})

test('CNPJ de fora do grupo (outra Conta, outro grupo da mesma Conta, inexistente ou não-uuid): mesma frase e nada grava (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Dono' })
    const [irmao] = await linhas(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('MQ633 Irmao', ${cnpjDeTeste()}, ${d.contaId}) returning id`)
    const outra = await semearContaBase(tx, { prefixo: 'MQ633A', nome: 'Outra', cnpj: cnpjDeTeste() })
    const frase = { message: 'CNPJ não encontrado neste grupo.' }
    const fora = [await cnpjIdDoGrupo(tx, outra.grupoId), await cnpjIdDoGrupo(tx, irmao.id), '00000000-0000-0000-0000-000000000000', 'nao-e-uuid']
    for (const cnpjGrupoId of fora) {
      await assert.rejects(mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone', cnpjGrupoId }), frase)
    }
    assert.deepEqual(await mod.listarMaquininhasDoCadastro(tx, d.grupoId), [])
    assert.deepEqual(await mod.listarMaquininhasDoCadastro(tx, irmao.id), [])
  })
})

test('Conta B não grava maquininha com o id do CNPJ da Conta A (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Dono A' })
    const b = await semearContaBase(tx, { prefixo: 'MQ633A', nome: 'Conta B', cnpj: cnpjDeTeste() })
    await assert.rejects(mod.criarMaquininha(tx, gestorDe(b), { escolha: 'stone', nome: 'Stone', cnpjGrupoId: a.cnpjAId }),
      { message: 'CNPJ não encontrado neste grupo.' })
    assert.deepEqual(await mod.listarMaquininhasDoCadastro(tx, b.grupoId), [])
  })
})

test('pedido forjado com grupo, Conta e CNPJ de outra Conta não muda a Conta A e grava no grupo da sessão (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Forja A' })
    await mod.criarMaquininha(tx, gestorDe(a), { escolha: 'stone', nome: 'Stone A', cnpjGrupoId: a.cnpjAId })
    const antes = await mod.listarMaquininhasDoCadastro(tx, a.grupoId)
    const b = await semearContaBase(tx, { prefixo: 'MQ633A', nome: 'Forja B', cnpj: cnpjDeTeste() })
    const sessaoB = gestorDe(b)

    // Campos a mais do navegador: grupo, Conta e CNPJ de A. O CNPJ de A não existe no grupo da sessão: recusa.
    const comCnpjDeA = { escolha: 'pagueveloz', nome: 'Pague Forjada', grupoId: a.grupoId, contaId: a.contaId, cnpjGrupoId: a.cnpjAId }
    await assert.rejects(mod.criarMaquininha(tx, sessaoB, comCnpjDeA), { message: 'CNPJ não encontrado neste grupo.' })

    // Sem o CNPJ de A, grava no grupo da sessão (B), com o CNPJ único de B; a lista de A não muda.
    const semCnpjDeA = { escolha: 'pagueveloz', nome: 'Pague Forjada', grupoId: a.grupoId, contaId: a.contaId }
    await mod.criarMaquininha(tx, sessaoB, semCnpjDeA)
    assert.deepEqual(await mod.listarMaquininhasDoCadastro(tx, a.grupoId), antes)
    const [m] = await linhas(tx, sql`select cnpj_grupo_id from maquininhas where nome = 'Pague Forjada' and grupo_id = ${b.grupoId}`)
    assert.equal(m.cnpj_grupo_id, await cnpjIdDoGrupo(tx, b.grupoId))
  })
})

test('a lista do cadastro traz o CNPJ de cada maquininha (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Lista' })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone A', cnpjGrupoId: d.cnpjAId })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'rede', nome: 'Rede B', cnpjGrupoId: d.cnpjBId })
    const lista = await mod.listarMaquininhasDoCadastro(tx, d.grupoId)
    assert.deepEqual(lista.map(m => [m.nome, m.cnpjGrupoId]), [['Rede B', d.cnpjBId], ['Stone A', d.cnpjAId]])
  })
})

test('editar não troca o CNPJ da maquininha, mesmo com outro CNPJ do grupo no pedido (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Edita CNPJ' })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone A', cnpjGrupoId: d.cnpjAId })
    const [stone] = await mod.listarMaquininhasDoCadastro(tx, d.grupoId)
    await mod.editarMaquininha(tx, gestorDe(d), stone.id, { escolha: 'stone', nome: 'Stone renomeada', cnpjGrupoId: d.cnpjBId })
    const [depois] = await linhas(tx, sql`select nome, cnpj_grupo_id from maquininhas where id = ${stone.id}`)
    assert.deepEqual([depois.nome, depois.cnpj_grupo_id], ['Stone renomeada', d.cnpjAId])
  })
})

// Com 2 CNPJs a operadora é única por CNPJ (0247): cada um cadastra a sua, e repetir dentro do CNPJ é recusado com a frase do CNPJ.
const comoLista = (lista: { nome: string; operadora: string; cnpjGrupoId: string | null }[]) => lista.map(m => [m.nome, m.operadora, m.cnpjGrupoId])

test('grupo de 2 CNPJs: cada CNPJ cadastra a mesma operadora (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Mesma operadora' })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone A', cnpjGrupoId: d.cnpjAId })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone B', cnpjGrupoId: d.cnpjBId })
    assert.deepEqual(comoLista(await mod.listarMaquininhasDoCadastro(tx, d.grupoId)),
      [['Stone A', 'stone', d.cnpjAId], ['Stone B', 'stone', d.cnpjBId]])
  })
})

test('grupo de 2 CNPJs: a mesma operadora de novo no mesmo CNPJ é recusada com a frase do CNPJ (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Repete no CNPJ' })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone A', cnpjGrupoId: d.cnpjAId })
    await assert.rejects(mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone A de novo', cnpjGrupoId: d.cnpjAId }),
      { message: 'Essa operadora já está cadastrada neste CNPJ.' })
    assert.deepEqual(comoLista(await mod.listarMaquininhasDoCadastro(tx, d.grupoId)), [['Stone A', 'stone', d.cnpjAId]])
  })
})

test('grupo de 2 CNPJs: editar a maquininha de B para uma operadora que só o CNPJ A tem é aceito (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Edita para a de A' })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone A', cnpjGrupoId: d.cnpjAId })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'rede', nome: 'Rede B', cnpjGrupoId: d.cnpjBId })
    const redeB = (await mod.listarMaquininhasDoCadastro(tx, d.grupoId)).find(m => m.operadora === 'rede')!
    await mod.editarMaquininha(tx, gestorDe(d), redeB.id, { escolha: 'stone', nome: 'Stone B' })
    assert.deepEqual(comoLista(await mod.listarMaquininhasDoCadastro(tx, d.grupoId)),
      [['Stone A', 'stone', d.cnpjAId], ['Stone B', 'stone', d.cnpjBId]])
  })
})

test('grupo de 2 CNPJs: editar para uma operadora que o próprio CNPJ já tem é recusado com a frase do CNPJ, e a maquininha não muda (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: 'MQ633A', nome: 'Edita para a do CNPJ' })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'stone', nome: 'Stone A', cnpjGrupoId: d.cnpjAId })
    await mod.criarMaquininha(tx, gestorDe(d), { escolha: 'rede', nome: 'Rede A', cnpjGrupoId: d.cnpjAId })
    const redeA = (await mod.listarMaquininhasDoCadastro(tx, d.grupoId)).find(m => m.operadora === 'rede')!
    await assert.rejects(mod.editarMaquininha(tx, gestorDe(d), redeA.id, { escolha: 'stone', nome: 'Rede A' }),
      { message: 'Essa operadora já está cadastrada neste CNPJ.' })
    assert.deepEqual(comoLista(await mod.listarMaquininhasDoCadastro(tx, d.grupoId)),
      [['Rede A', 'rede', d.cnpjAId], ['Stone A', 'stone', d.cnpjAId]])
  })
})

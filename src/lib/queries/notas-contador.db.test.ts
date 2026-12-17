// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/pedido-venda.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, semearContaBase, semearDoisCnpjs } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Q = typeof import('@/lib/queries/notas-contador')
let db: Db['db']
let q: Q
let registrarAcaoSensivel: typeof import('@/lib/log-acoes')['registrarAcaoSensivel']
let HOJE: { de: string; ate: string }

before(async () => {
  ;({ db } = await import('@/lib/db'))
  q = await import('@/lib/queries/notas-contador')
  ;({ registrarAcaoSensivel } = await import('@/lib/log-acoes'))
  const hoje = (await import('@/lib/data-venda')).hojeBrt()
  HOJE = { de: hoje, ate: hoje }
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

test('Envio ao contador: a Conta B não lê, não grava e não envia nada da Conta A (#402)', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (s: ReturnType<typeof sql>) => ((await tx.execute(s)) as unknown as { rows: { id: string }[] }).rows[0]
    const ids: Record<string, { conta: string; grupo: string }> = {}
    for (const [nome, cnpj] of [['A', '00000000040211'], ['B', '00000000040212']] as const) {
      const conta = await linha(sql`insert into contas (nome) values (${'Contador 402 ' + nome}) returning id`)
      const grupo = await linha(sql`insert into grupos (nome, cnpj, conta_id) values (${'Contador 402 ' + nome}, ${cnpj}, ${conta.id}) returning id`)
      ids[nome] = { conta: conta.id, grupo: grupo.id }
    }
    const notas: [string, string, string, string][] = [
      ['A', 'Autorizada', 'Producao', 'A1'], ['A', 'Cancelada', 'Producao', 'A2'], ['A', 'Negada', 'Producao', 'A3'],
      ['A', 'Autorizada', 'Homologacao', 'A4'], ['B', 'Autorizada', 'Producao', 'B1'],
    ]
    // venda_id nulo: a nota sobrevive à venda cancelada (0144).
    for (const [dono, status, ambiente, numero] of notas) {
      await tx.execute(sql`insert into notas_fiscais_saida (grupo_id, venda_numero, id_externo, ambiente, status, numero, serie, payload)
        values (${ids[dono].grupo}, 1, ${'ext402c' + numero}, ${ambiente}, ${status}, ${numero}, '1', '{}'::jsonb)`)
    }
    const A = { grupoId: ids.A.grupo, contaId: ids.A.conta }
    const BnoGrupoDaA = { grupoId: ids.A.grupo, contaId: ids.B.conta }
    const cnpjA = await cnpjIdDoGrupo(tx, ids.A.grupo)
    const cnpjDaB = await cnpjIdDoGrupo(tx, ids.B.grupo)

    // Só produção, autorizadas e canceladas.
    assert.deepEqual((await q.notasParaContador({ ...A, ...HOJE }, tx)).map(n => n.numero).sort(), ['A1', 'A2'])
    assert.deepEqual(await q.notasParaContador({ ...BnoGrupoDaA, ...HOJE }, tx), [])

    // E-mail: a B não grava nem lê o da A; a A grava e lê o seu.
    assert.equal(await q.salvarEmailDoContador({ ...BnoGrupoDaA, cnpjGrupoId: cnpjA, email: 'intruso@x.com' }, tx), false)
    assert.deepEqual(await q.emailsDoContador(A, tx), { [cnpjA]: null })
    assert.equal(await q.salvarEmailDoContador({ ...A, cnpjGrupoId: cnpjA, email: 'contador@a.com' }, tx), true)
    assert.deepEqual(await q.emailsDoContador(A, tx), { [cnpjA]: 'contador@a.com' })
    assert.deepEqual(await q.emailsDoContador(BnoGrupoDaA, tx), {})
    assert.deepEqual(await q.emailsDoContador({ grupoId: ids.B.grupo, contaId: ids.B.conta }, tx), { [cnpjDaB]: null })
    // Id de CNPJ do grupo da B pedido no grupo da A (mesma Conta ou não): nada grava, nem no CNPJ da B.
    assert.equal(await q.salvarEmailDoContador({ ...A, cnpjGrupoId: cnpjDaB, email: 'intruso@x.com' }, tx), false)
    assert.deepEqual(await q.emailsDoContador({ grupoId: ids.B.grupo, contaId: ids.B.conta }, tx), { [cnpjDaB]: null })

    // Último envio: o da A não aparece para a B, nem no grupo da B.
    assert.deepEqual(await q.enviosAoContador(A, tx), { porCnpj: {}, antigo: null })
    await registrarAcaoSensivel({ tipo: 'notas_enviadas_contador', usuarioId: randomUUID(), grupoId: ids.A.grupo,
      detalhe: { para: 'contador@a.com', cnpjGrupoId: cnpjA, de: HOJE.de, ate: HOJE.ate, notas: 2, modo: 'anexo' } }, tx)
    const { porCnpj } = await q.enviosAoContador(A, tx)
    assert.deepEqual(porCnpj[cnpjA] && { para: porCnpj[cnpjA].para, notas: porCnpj[cnpjA].notas }, { para: 'contador@a.com', notas: 2 })
    assert.deepEqual(await q.enviosAoContador(BnoGrupoDaA, tx), { porCnpj: {}, antigo: null })
    assert.deepEqual(await q.enviosAoContador({ grupoId: ids.B.grupo, contaId: ids.B.conta }, tx), { porCnpj: {}, antigo: null })
    // admin_geral (sem Conta) continua preso ao grupo pedido.
    assert.equal((await q.enviosAoContador({ grupoId: ids.A.grupo, contaId: null }, tx)).porCnpj[cnpjA]?.para, 'contador@a.com')
    throw new Desfazer()
  }), Desfazer)
})

type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
const P = 'CT629'
let sequencia = 0
const nota = (tx: Tx, grupoId: string, cnpjGrupoId: string, status: string, ambiente: 'Producao' | 'Homologacao', numero: string) =>
  tx.execute(sql`insert into notas_fiscais_saida (grupo_id, cnpj_grupo_id, venda_numero, id_externo, ambiente, status, numero, serie, payload)
    values (${grupoId}, ${cnpjGrupoId}, 1, ${`ext629${numero}${++sequencia}`}, ${ambiente}, ${status}, ${numero}, '1', '{}'::jsonb)`)
// Com criado_em explícito: dois logs da mesma transação teriam a mesma hora e a ordem do "mais recente" ficaria ao acaso.
const envio = (tx: Tx, g: { grupoId: string; contaId: string }, quando: string, detalhe: Record<string, unknown>) =>
  tx.execute(sql`insert into log_acoes (conta_id, grupo_id, usuario_id, tipo, detalhe, dia, criado_em)
    values (${g.contaId}, ${g.grupoId}, ${randomUUID()}, 'notas_enviadas_contador', ${JSON.stringify(detalhe)}::jsonb, ${quando.slice(0, 10)}, ${quando}::timestamptz)`)
const linhas = async (tx: Tx, tabela: 'grupos' | 'cnpjs_grupo', onde: 'id' | 'grupo_id', valor: string) =>
  ((await tx.execute(sql`select to_jsonb(t) as linha from ${sql.raw(tabela)} t where t.${sql.raw(onde)} = ${valor} order by t.id`)) as unknown as { rows: { linha: Record<string, unknown> }[] }).rows.map(r => r.linha)
const ESCOPO = (s: { grupoId: string; contaId: string }) => ({ grupoId: s.grupoId, contaId: s.contaId })

test('C1: com 2 CNPJs, as notas ao contador são só as de produção do CNPJ escolhido; sem escolha, as do grupo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const s = await semearDoisCnpjs(tx, { prefixo: P, nome: 'C1' })
    for (const [cnpj, status, ambiente, numero] of [
      [s.cnpjAId, 'Autorizada', 'Producao', 'A1'], [s.cnpjAId, 'Cancelada', 'Producao', 'A2'], [s.cnpjAId, 'Negada', 'Producao', 'A3'],
      [s.cnpjBId, 'Autorizada', 'Producao', 'B1'], [s.cnpjBId, 'Autorizada', 'Homologacao', 'B2'],
    ] as const) await nota(tx, s.grupoId, cnpj, status, ambiente, numero)
    const numeros = async (cnpjGrupoId?: string) => (await q.notasParaContador({ ...ESCOPO(s), ...HOJE, cnpjGrupoId }, tx)).map(n => n.numero).sort()
    assert.deepEqual(await numeros(s.cnpjAId), ['A1', 'A2'])
    assert.deepEqual(await numeros(s.cnpjBId), ['B1'])
    assert.deepEqual(await numeros(), ['A1', 'A2', 'B1'])
    throw new Desfazer()
  }), Desfazer)
})

test('C2: o e-mail do contador é lido da linha de cada CNPJ, com a Conta na consulta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const s = await semearDoisCnpjs(tx, { prefixo: P, nome: 'C2' })
    await tx.execute(sql`update cnpjs_grupo set email_contador = 'a@escritorio.test' where id = ${s.cnpjAId}`)
    await tx.execute(sql`update cnpjs_grupo set email_contador = 'b@assessoria.test' where id = ${s.cnpjBId}`)
    // O cadastro do grupo (legado) tem um terceiro e-mail: com 2 CNPJs ele não vale para nenhum.
    await tx.execute(sql`update grupos set email_contador = 'grupo@legado.test' where id = ${s.grupoId}`)
    assert.deepEqual(await q.emailsDoContador(ESCOPO(s), tx), { [s.cnpjAId]: 'a@escritorio.test', [s.cnpjBId]: 'b@assessoria.test' })
    assert.deepEqual(await q.emailsDoContador({ grupoId: s.grupoId, contaId: null }, tx), { [s.cnpjAId]: 'a@escritorio.test', [s.cnpjBId]: 'b@assessoria.test' })
    const outra = await semearContaBase(tx, { prefixo: P, nome: 'C2 outra', cnpj: cnpjDeTeste() })
    assert.deepEqual(await q.emailsDoContador({ grupoId: s.grupoId, contaId: outra.contaId }, tx), {})
    throw new Desfazer()
  }), Desfazer)
})

test('C3: com 2 CNPJs, gravar o e-mail de B não muda A, nem o grupo, nem CNPJ e razão de nenhuma linha', async () => {
  await assert.rejects(db.transaction(async tx => {
    const s = await semearDoisCnpjs(tx, { prefixo: P, nome: 'C3' })
    await tx.execute(sql`update cnpjs_grupo set email_contador = 'a@escritorio.test' where id = ${s.cnpjAId}`)
    const [grupoAntes, linhasAntes] = [await linhas(tx, 'grupos', 'id', s.grupoId), await linhas(tx, 'cnpjs_grupo', 'grupo_id', s.grupoId)]

    assert.equal(await q.salvarEmailDoContador({ ...ESCOPO(s), cnpjGrupoId: s.cnpjBId, email: 'b@assessoria.test' }, tx), true)

    assert.deepEqual(await linhas(tx, 'grupos', 'id', s.grupoId), grupoAntes)
    const depois = await linhas(tx, 'cnpjs_grupo', 'grupo_id', s.grupoId)
    assert.deepEqual(depois, linhasAntes.map(l => (l.id === s.cnpjBId ? { ...l, email_contador: 'b@assessoria.test' } : l)))
    throw new Desfazer()
  }), Desfazer)
})

test('C5: com 1 CNPJ, o e-mail vai para a linha e para o grupo, e nenhum outro campo muda', async () => {
  await assert.rejects(db.transaction(async tx => {
    const s = await semearContaBase(tx, { prefixo: P, nome: 'C5', cnpj: cnpjDeTeste() })
    const cnpjGrupoId = await cnpjIdDoGrupo(tx, s.grupoId)
    await tx.execute(sql`update grupos set razao_social = 'EMPRESA UNICA', cidade_sede = 'Cidade', email_contador = 'velho@escritorio.test' where id = ${s.grupoId}`)
    const [grupoAntes, linhaAntes] = [(await linhas(tx, 'grupos', 'id', s.grupoId))[0], (await linhas(tx, 'cnpjs_grupo', 'id', cnpjGrupoId))[0]]
    assert.equal(linhaAntes.email_contador, 'velho@escritorio.test', 'o espelho da 0253 levou o e-mail velho para a linha')

    assert.equal(await q.salvarEmailDoContador({ ...ESCOPO(s), cnpjGrupoId, email: 'novo@escritorio.test' }, tx), true)

    assert.deepEqual((await linhas(tx, 'grupos', 'id', s.grupoId))[0], { ...grupoAntes, email_contador: 'novo@escritorio.test' })
    assert.deepEqual((await linhas(tx, 'cnpjs_grupo', 'id', cnpjGrupoId))[0], { ...linhaAntes, email_contador: 'novo@escritorio.test' })
    assert.deepEqual(await q.emailsDoContador(ESCOPO(s), tx), { [cnpjGrupoId]: 'novo@escritorio.test' })
    throw new Desfazer()
  }), Desfazer)
})

test('C7: último envio de cada CNPJ e o do grupo inteiro (log sem CNPJ), sem a Conta B ver nada da A', async () => {
  await assert.rejects(db.transaction(async tx => {
    const s = await semearDoisCnpjs(tx, { prefixo: P, nome: 'C7' })
    const doEnvio = (para: string, notas: number, extra: Record<string, unknown> = {}) => ({ para, notas, de: '2026-11-01', ate: '2026-11-30', modo: 'anexo', ...extra })
    await envio(tx, s, '2026-12-01T12:00:00Z', doEnvio('a@escritorio.test', 5, { cnpjGrupoId: s.cnpjAId }))
    await envio(tx, s, '2026-12-03T12:00:00Z', doEnvio('a@escritorio.test', 7, { cnpjGrupoId: s.cnpjAId }))
    await envio(tx, s, '2026-12-02T12:00:00Z', doEnvio('b@assessoria.test', 3, { cnpjGrupoId: s.cnpjBId }))
    // Anterior à separação por CNPJ: sem cnpjGrupoId no detalhe.
    await envio(tx, s, '2026-11-15T12:00:00Z', doEnvio('velho@escritorio.test', 40))
    await envio(tx, s, '2026-11-10T12:00:00Z', doEnvio('mais-velho@escritorio.test', 1))

    const { porCnpj, antigo } = await q.enviosAoContador(ESCOPO(s), tx)
    assert.deepEqual(Object.keys(porCnpj).sort(), [s.cnpjAId, s.cnpjBId].sort())
    assert.deepEqual([porCnpj[s.cnpjAId].para, porCnpj[s.cnpjAId].notas, porCnpj[s.cnpjAId].em], ['a@escritorio.test', 7, '2026-12-03T12:00:00.000Z'])
    assert.deepEqual([porCnpj[s.cnpjBId].para, porCnpj[s.cnpjBId].notas], ['b@assessoria.test', 3])
    assert.deepEqual(antigo && [antigo.para, antigo.notas], ['velho@escritorio.test', 40])

    const outra = await semearContaBase(tx, { prefixo: P, nome: 'C7 outra', cnpj: cnpjDeTeste() })
    assert.deepEqual(await q.enviosAoContador({ grupoId: s.grupoId, contaId: outra.contaId }, tx), { porCnpj: {}, antigo: null })
    assert.equal(Object.keys((await q.enviosAoContador({ grupoId: s.grupoId, contaId: null }, tx)).porCnpj).length, 2)
    throw new Desfazer()
  }), Desfazer)
})

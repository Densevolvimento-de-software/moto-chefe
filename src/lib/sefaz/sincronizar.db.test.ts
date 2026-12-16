import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { eq, inArray, sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, idDoInsert, semearContaBase, semearContaVazia, semearGrupo } from '@/test/semear-conta'
import { createTestPfx } from '@/test/certificado-pfx'
import { sefazHttpsFalsa } from '@/test/sefaz-https-falsa'
import { nfeRecebidas, nfeDfeSync } from '@/lib/db/schema'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use Postgres descartável em loopback')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'b'.repeat(64)
let db: typeof import('@/lib/db')['db']
let sync: typeof import('./sincronizar')['sincronizarCnpj']
let save: typeof import('./certificado')['salvarCertificado']
let load: typeof import('./certificado')['carregarCertificado']
// A fronteira HTTPS devolve documentos distintos conforme o CNPJ que o XML realmente pediu; `falhas` são os CNPJs cuja consulta perde a conexão.
const { requests, documents, falhas, restaurar } = sefazHttpsFalsa()

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ sincronizarCnpj: sync } = await import('./sincronizar'))
  ;({ salvarCertificado: save, carregarCertificado: load } = await import('./certificado'))
})
after(async () => {
  restaurar()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})
const runId = randomUUID()
let sequence = 0
async function fixture(kind: 'parent' | 'own' | 'foreign' | 'absent' | 'different') {
  sequence += 1
  // Raiz sorteada: o CNPJ é único no banco e o arquivo não apaga a semente, então raiz fixa quebra na 2ª execução no mesmo banco.
  const root = String(randomInt(10 ** 7, 10 ** 8))
  const parentCnpj = `${root}000195`
  const branchCnpj = `${root}000276`
  const target = await semearContaBase(db, { prefixo: 'RAD819', nome: `filial-${runId}-${sequence}`, cnpj: branchCnpj })
  const other = await semearContaBase(db, { prefixo: 'RAD819', nome: `outra-${runId}-${sequence}`, cnpj: kind === 'foreign' ? parentCnpj : cnpjDeTeste() })
  const parent = kind === 'parent' ? await semearGrupo(db, target.contaId, { prefixo: 'RAD819', nome: `matriz-${runId}-${sequence}`, cnpj: parentCnpj }) : null
  if (kind === 'different') await semearGrupo(db, target.contaId, { prefixo: 'RAD819', nome: `matriz-outra-raiz-${runId}-${sequence}`, cnpj: cnpjDeTeste() })
  const key = `${sequence}`.padStart(44, '0')
  documents.clear()
  documents.set(branchCnpj, key)
  documents.set(parentCnpj, '9'.repeat(44))
  const pfx = createTestPfx(kind === 'own' ? branchCnpj : parentCnpj)
  const targetCnpjId = await cnpjIdDoGrupo(db, target.grupoId)
  const otherCnpjId = await cnpjIdDoGrupo(db, other.grupoId)
  await save(target.grupoId, targetCnpjId, pfx, 'senha-a1', 'MG')
  await db.insert(nfeRecebidas).values({ grupoId: other.grupoId, cnpjGrupoId: otherCnpjId, chave: key, nsu: '4', emitenteCnpj: '11111111000191', emitenteNome: 'OUTRA CONTA', valor: '999', dataEmissao: new Date('2026-01-01'), situacao: 'resumo' })
  await db.insert(nfeDfeSync).values({ grupoId: other.grupoId, cnpjGrupoId: otherCnpjId, ultNsu: '4', maxNsu: '8' })
  await db.insert(nfeDfeSync).values({ grupoId: target.grupoId, cnpjGrupoId: targetCnpjId, ultNsu: '7', maxNsu: '9' })
  requests.length = 0
  return { target, other, parent, parentCnpj, branchCnpj, key, pfx, targetCnpjId, otherCnpjId }
}
const snapshot = async (groupId: string) => ({
  notes: await db.select().from(nfeRecebidas).where(eq(nfeRecebidas.grupoId, groupId)),
  state: await db.select().from(nfeDfeSync).where(eq(nfeDfeSync.grupoId, groupId)),
})
// Grupo de 2 CNPJs, o A (o do cadastro do grupo) e o B, com o A1 só do B. A raiz do B é a do A ou outra: por isso o 2º CNPJ entra por insert
// direto, com o número escolhido, e não por `semearSegundoCnpj` (que sorteia um CNPJ sem raiz em comum).
async function doisCnpjsComA1SoDoB(raiz: 'outra' | 'mesma') {
  const raizDoA = cnpjDeTeste().slice(0, 8)
  const cnpjA = `${raizDoA}000195`
  const cnpjB = raiz === 'mesma' ? `${raizDoA}000276` : cnpjDeTeste()
  const base = await semearContaBase(db, { prefixo: 'RAD819', nome: `dois-${raiz}-${runId}-${++sequence}`, cnpj: cnpjA })
  const idA = await cnpjIdDoGrupo(db, base.grupoId) // antes de semear o 2º: o helper só serve a grupo de 1 CNPJ
  const idB = await idDoInsert(db, sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${base.grupoId}, ${cnpjB}) returning id`)
  const pfxB = createTestPfx(cnpjB)
  await save(base.grupoId, idB, pfxB, 'senha-a1', 'MG')
  const key = `${sequence}`.padStart(44, '0')
  documents.clear()
  documents.set(cnpjB, key)
  documents.set(cnpjA, '9'.repeat(44))
  requests.length = 0
  return { grupo: { id: base.grupoId, contaId: base.contaId }, idA, idB, cnpjA, cnpjB, pfxB, key }
}

// Cada CNPJ tem o seu A1 (0239): grava o do CNPJ pedido sem tirar o dos outros do grupo.
async function passarA1Para(grupoId: string, cnpjGrupoId: string, cnpj: string) {
  const pfx = createTestPfx(cnpj)
  await save(grupoId, cnpjGrupoId, pfx, 'senha-a1', 'MG')
  return pfx
}
const estadoDoCnpj = async (cnpjGrupoId: string) => (await db.select().from(nfeDfeSync).where(eq(nfeDfeSync.cnpjGrupoId, cnpjGrupoId)))[0]
const nsuPedido = (ultNsu: string) => new RegExp(`<ultNSU>${ultNsu.padStart(15, '0')}</ultNSU>`)

for (const kind of ['parent', 'own'] as const) {
  test(`Radar ${kind}: consulta o CNPJ do grupo, grava nota e estado nele, mantém A1 e não altera outra Conta`, async () => {
    const f = await fixture(kind)
    const previousOther = await snapshot(f.other.grupoId)
    const result = await sync({ id: f.target.grupoId, contaId: f.target.contaId }, undefined)
    assert.equal(result.status, 'ok')
    assert.equal(result.documentos, 1)
    const target = await snapshot(f.target.grupoId)
    assert.deepEqual(target.notes.map(n => ({ key: n.chave, supplier: n.emitenteNome, cnpjGrupoId: n.cnpjGrupoId })), [{ key: f.key, supplier: 'FORNECEDOR TESTE', cnpjGrupoId: f.targetCnpjId }])
    assert.equal(target.state[0].ultNsu, '9')
    assert.equal(target.state[0].cnpjGrupoId, f.targetCnpjId)
    assert.match(requests[0].body, new RegExp(`<CNPJ>${f.branchCnpj}</CNPJ>`))
    assert.match(requests[0].body, /<ultNSU>000000000000007<\/ultNSU>/)
    assert.ok(requests[0].pfx.equals(f.pfx), 'A1 do CNPJ consultado')
    assert.equal((await load(f.target.grupoId, f.targetCnpjId))?.cnpj, kind === 'own' ? f.branchCnpj : f.parentCnpj)
    assert.deepEqual(await snapshot(f.other.grupoId), previousOther)
    if (f.parent) assert.deepEqual(await snapshot(f.parent.grupoId), { notes: [], state: [] })
  })
}

test('Radar recusa A1 de outra Conta ou sem grupo titular sem revelar existência', async () => {
  const errors = []
  for (const kind of ['foreign', 'absent', 'different'] as const) {
    const f = await fixture(kind)
    const beforeOther = await snapshot(f.other.grupoId)
    const result = await sync({ id: f.target.grupoId, contaId: f.target.contaId }, undefined)
    assert.equal(result.status, 'erro')
    errors.push(result.erro)
    assert.equal(requests.length, 0, 'nenhum pedido externo com vínculo inválido')
    assert.deepEqual((await snapshot(f.target.grupoId)).notes, [])
    assert.equal((await snapshot(f.target.grupoId)).state[0].ultNsu, '7')
    assert.deepEqual(await snapshot(f.other.grupoId), beforeOther)
    const notes = await db.select().from(nfeRecebidas).where(inArray(nfeRecebidas.grupoId, [f.target.grupoId, f.other.grupoId]))
    assert.equal(notes.length, 1)
  }
  assert.deepEqual(new Set(errors), new Set(['Certificado incompatível com o grupo. Envie o certificado em /admin/notas-fiscais, no painel do CNPJ.']))
})

test('Radar: o 2º Atualizar do mesmo CNPJ dentro da janela de 1 hora devolve esperando, sem pedido à SEFAZ', async () => {
  const f = await fixture('own')
  assert.equal((await sync({ id: f.target.grupoId, contaId: f.target.contaId }, undefined)).status, 'ok')
  assert.equal(requests.length, 1)
  const segunda = await sync({ id: f.target.grupoId, contaId: f.target.contaId }, undefined)
  assert.equal(segunda.status, 'esperando')
  assert.equal(requests.length, 1)
  assert.equal((await snapshot(f.target.grupoId)).state.length, 1)
})

// Dois cliques ao mesmo tempo no mesmo CNPJ (duas abas, duas pessoas): só um chega à SEFAZ e os outros esperam. A janela é o que impede
// o consumo indevido (656). Duas variantes: com a linha de estado já criada (a janela se decide no UPDATE) e sem ela (no INSERT da linha).
for (const comLinha of [true, false]) {
  test(`Radar: vários Atualizar ao mesmo tempo no mesmo CNPJ, ${comLinha ? 'com' : 'sem'} linha de estado${comLinha ? '' : ' (e o outro CNPJ já lido)'}: um consulta e os outros esperam`, async () => {
    let grupo: { id: string; contaId: string }
    let cnpjGrupoId: string | undefined
    if (comLinha) {
      const f = await fixture('own')
      grupo = { id: f.target.grupoId, contaId: f.target.contaId }
    } else {
      const d = await doisCnpjsComA1SoDoB('outra')
      grupo = d.grupo
      cnpjGrupoId = d.idB
      // O A já foi lido e está dentro da janela: a linha dele não pode impedir o B de criar a sua.
      await db.insert(nfeDfeSync).values({ grupoId: d.grupo.id, cnpjGrupoId: d.idA, ultNsu: '4', maxNsu: '8', proximaConsultaEm: new Date(Date.now() + 3600_000) })
    }
    // Conexões abertas de antemão, para as quatro chamadas chegarem juntas ao banco (com o pool frio, abrir cada conexão as escalona).
    await Promise.all(Array.from({ length: 8 }, () => db.execute(sql`select pg_sleep(0.05)`)))
    const resultados = await Promise.all(Array.from({ length: 4 }, () => sync(grupo, cnpjGrupoId)))
    assert.deepEqual(resultados.map(r => r.status).sort(), ['esperando', 'esperando', 'esperando', 'ok'])
    assert.equal(requests.length, 1)
    assert.equal((await snapshot(grupo.id)).state.length, comLinha ? 1 : 2, 'uma linha por CNPJ: o B criou a dele uma vez só')
  })
}

// A falha de rede registra o motivo na linha do CNPJ (a janela a criou) e não avança o NSU, para a tela não ficar muda.
test('Radar: falha ao falar com a SEFAZ grava o erro na linha de estado do CNPJ e não avança o NSU', async () => {
  const f = await fixture('own')
  falhas.add(f.branchCnpj)
  try {
    const result = await sync({ id: f.target.grupoId, contaId: f.target.contaId }, undefined)
    assert.equal(result.status, 'erro')
    assert.equal(result.erro, 'Falha de rede de teste')
  } finally {
    falhas.delete(f.branchCnpj)
  }
  const gravado = await snapshot(f.target.grupoId)
  assert.deepEqual(gravado.state.map(e => ({ cnpjGrupoId: e.cnpjGrupoId, ultNsu: e.ultNsu, ultimoErro: e.ultimoErro })), [{ cnpjGrupoId: f.targetCnpjId, ultNsu: '7', ultimoErro: 'Falha de rede de teste' }])
  assert.deepEqual(gravado.notes, [])
})

for (const raiz of ['outra', 'mesma'] as const) {
  test(`Radar com 2 CNPJs e o A1 só do B (raiz ${raiz}): o Atualizar do B consulta o B com o A1 dele e grava a nota e o estado no B`, async () => {
    const d = await doisCnpjsComA1SoDoB(raiz)
    const result = await sync(d.grupo, d.idB)
    assert.equal(result.status, 'ok')
    assert.equal(result.documentos, 1)
    assert.equal(requests.length, 1)
    assert.match(requests[0].body, new RegExp(`<CNPJ>${d.cnpjB}</CNPJ>`))
    assert.ok(requests[0].pfx.equals(d.pfxB), 'A1 do B')
    const gravado = await snapshot(d.grupo.id)
    assert.deepEqual(gravado.notes.map(n => ({ key: n.chave, cnpjGrupoId: n.cnpjGrupoId })), [{ key: d.key, cnpjGrupoId: d.idB }])
    assert.deepEqual(gravado.state.map(e => ({ cnpjGrupoId: e.cnpjGrupoId, ultNsu: e.ultNsu })), [{ cnpjGrupoId: d.idB, ultNsu: '9' }])
  })

  // O Atualizar do A (o CNPJ do cadastro) não usa o A1 do B, seja a raiz do B diferente da do A (o titular não serviria ao A) ou a mesma.
  test(`Radar com 2 CNPJs e o A1 só do B (raiz ${raiz}): o Atualizar do A devolve sem_certificado e não consulta a SEFAZ`, async () => {
    const d = await doisCnpjsComA1SoDoB(raiz)
    const result = await sync(d.grupo, d.idA)
    assert.equal(result.status, 'sem_certificado')
    assert.equal(requests.length, 0)
    const gravado = await snapshot(d.grupo.id)
    assert.deepEqual(gravado.notes, [])
    assert.deepEqual(gravado.state.map(e => e.cnpjGrupoId), [d.idA], 'só o A ganha linha de estado; o B segue sem')
  })
}

// Os dois CNPJs do grupo têm o seu A1, com o do B gravado antes: o Radar usa o do CNPJ consultado, não o primeiro gravado.
for (const consultado of ['A', 'B'] as const) {
  test(`Radar com 2 CNPJs e um A1 em cada: o Atualizar do ${consultado} consulta o ${consultado} com o A1 dele`, async () => {
    const raiz = cnpjDeTeste().slice(0, 8)
    const cnpjA = `${raiz}000195`
    const cnpjB = `${raiz}000276`
    const base = await semearContaBase(db, { prefixo: 'RAD819', nome: `um-a1-cada-${consultado}-${runId}-${++sequence}`, cnpj: cnpjA })
    const idA = await cnpjIdDoGrupo(db, base.grupoId)
    const idB = await idDoInsert(db, sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${base.grupoId}, ${cnpjB}) returning id`)
    const pfxA = createTestPfx(cnpjA)
    const pfxB = createTestPfx(cnpjB)
    await save(base.grupoId, idB, pfxB, 'senha-a1', 'MG')
    await save(base.grupoId, idA, pfxA, 'senha-a1', 'MG')
    const key = `${sequence}`.padStart(44, '0')
    documents.clear()
    documents.set(cnpjA, consultado === 'A' ? key : '9'.repeat(44))
    documents.set(cnpjB, consultado === 'B' ? key : '9'.repeat(44))
    requests.length = 0
    const result = await sync({ id: base.grupoId, contaId: base.contaId }, consultado === 'A' ? idA : idB)
    assert.equal(result.status, 'ok')
    assert.equal(requests.length, 1)
    assert.match(requests[0].body, new RegExp(`<CNPJ>${consultado === 'A' ? cnpjA : cnpjB}</CNPJ>`))
    assert.ok(requests[0].pfx.equals(consultado === 'A' ? pfxA : pfxB), `A1 do ${consultado}`)
    assert.deepEqual((await snapshot(base.grupoId)).notes.map(n => ({ key: n.chave, cnpjGrupoId: n.cnpjGrupoId })), [{ key, cnpjGrupoId: consultado === 'A' ? idA : idB }])
  })
}

// Cada CNPJ lê com o próprio NSU e a própria janela de 1 hora (0259: a PK de nfe_dfe_sync é o CNPJ). O A foi lido e a janela dele está
// fechada; o B, que ainda não tinha linha, lê do zero com o A1 dele e cria a sua. A leitura do B não mexe em nada da linha do A.
test('Radar com 2 CNPJs: o B lê com a janela do A fechada, cada um guarda o seu NSU e a leitura de um não mexe na linha do outro', async () => {
  const d = await doisCnpjsComA1SoDoB('outra')
  await db.insert(nfeDfeSync).values({ grupoId: d.grupo.id, cnpjGrupoId: d.idA, ultNsu: '4', maxNsu: '8' })

  await passarA1Para(d.grupo.id, d.idA, d.cnpjA)
  assert.equal((await sync(d.grupo, d.idA)).status, 'ok')
  assert.match(requests[0].body, new RegExp(`<CNPJ>${d.cnpjA}</CNPJ>`))
  assert.match(requests[0].body, nsuPedido('4'))
  const doAdepois = await estadoDoCnpj(d.idA)
  assert.equal(doAdepois.ultNsu, '9')
  assert.ok(doAdepois.proximaConsultaEm && doAdepois.proximaConsultaEm > new Date(), 'a janela do A está fechada')

  const pfxB = await passarA1Para(d.grupo.id, d.idB, d.cnpjB)
  requests.length = 0
  assert.equal((await sync(d.grupo, d.idB)).status, 'ok')
  assert.equal(requests.length, 1)
  assert.match(requests[0].body, new RegExp(`<CNPJ>${d.cnpjB}</CNPJ>`))
  assert.match(requests[0].body, nsuPedido('0'), 'o B começa do NSU dele, não do NSU 9 que o A guardou')
  assert.ok(requests[0].pfx.equals(pfxB), 'A1 do B')

  assert.deepEqual(await estadoDoCnpj(d.idA), doAdepois, 'a linha do A não mudou com a leitura do B')
  assert.equal((await estadoDoCnpj(d.idB)).ultNsu, '9')
  const gravado = await snapshot(d.grupo.id)
  assert.deepEqual(gravado.state.map(e => e.cnpjGrupoId).sort(), [d.idA, d.idB].sort())
  assert.deepEqual(new Set(gravado.notes.map(n => n.cnpjGrupoId)), new Set([d.idA, d.idB]), 'cada nota fica no CNPJ que a leu')

  // A janela do A segue fechada depois da leitura do B: o 2º pedido do A não chega à SEFAZ.
  requests.length = 0
  assert.equal((await sync(d.grupo, d.idA)).status, 'esperando')
  assert.equal(requests.length, 0)
})

// Junção de grupos (#637): o CNPJ passa para outro grupo da mesma Conta levando a loja, a linha de estado e o A1 (o que o script de junção
// faz, numa instrução só: as FKs compostas conferem no fim). O destino já tem um CNPJ com linha de estado, e a PK por grupo recusaria a
// 2ª linha. O CNPJ que chegou continua do NSU em que parou, e o que já estava lá segue com o dele.
test('Radar: CNPJ que muda de grupo leva a linha de estado e continua do NSU em que parou, sem mexer na linha do CNPJ que já estava lá', async () => {
  const [cnpjX, cnpjY] = [cnpjDeTeste(), cnpjDeTeste()]
  const origem = await semearContaBase(db, { prefixo: 'RAD819', nome: `juncao-origem-${runId}-${++sequence}`, cnpj: cnpjX })
  const destino = await semearGrupo(db, origem.contaId, { prefixo: 'RAD819', nome: `juncao-destino-${runId}-${sequence}`, cnpj: cnpjY })
  const [idX, idY] = [await cnpjIdDoGrupo(db, origem.grupoId), await cnpjIdDoGrupo(db, destino.grupoId)]
  const pfxX = createTestPfx(cnpjX)
  await save(origem.grupoId, idX, pfxX, 'senha-a1', 'MG')
  const janelaDoY = new Date(Date.now() + 3600_000)
  await db.insert(nfeDfeSync).values([
    { grupoId: origem.grupoId, cnpjGrupoId: idX, ultNsu: '7', maxNsu: '9' },
    { grupoId: destino.grupoId, cnpjGrupoId: idY, ultNsu: '4', maxNsu: '8', proximaConsultaEm: janelaDoY },
  ])
  const doYantes = await estadoDoCnpj(idY)
  documents.clear()
  documents.set(cnpjX, `${sequence}`.padStart(44, '0'))
  requests.length = 0

  await db.execute(sql`with c as (update cnpjs_grupo set grupo_id = ${destino.grupoId} where id = ${idX} returning id),
      e as (update nfe_dfe_sync set grupo_id = ${destino.grupoId} where cnpj_grupo_id = ${idX} returning 1),
      k as (update certificados_digitais set grupo_id = ${destino.grupoId} where cnpj_grupo_id = ${idX} returning 1),
      l as (update lojas set grupo_id = ${destino.grupoId} where cnpj_grupo_id = ${idX} returning 1)
    select (select count(*) from c) + (select count(*) from e) + (select count(*) from k) + (select count(*) from l)`)

  const grupoJuntado = { id: destino.grupoId, contaId: origem.contaId }
  assert.equal((await sync(grupoJuntado, idX)).status, 'ok')
  assert.equal(requests.length, 1)
  assert.match(requests[0].body, new RegExp(`<CNPJ>${cnpjX}</CNPJ>`))
  assert.match(requests[0].body, nsuPedido('7'), 'o CNPJ que chegou continua do NSU em que parou')
  assert.ok(requests[0].pfx.equals(pfxX), 'o A1 foi junto')
  assert.equal((await estadoDoCnpj(idX)).ultNsu, '9')
  assert.deepEqual(await estadoDoCnpj(idY), doYantes, 'a linha do CNPJ que já estava no grupo não mudou')
  assert.deepEqual((await snapshot(destino.grupoId)).state.map(e => e.cnpjGrupoId).sort(), [idX, idY].sort())
  assert.deepEqual((await snapshot(origem.grupoId)).state, [])
})

// O Radar consulta o CNPJ da linha de cnpjs_grupo (ADR-0026: a linha é a verdade), não o do cadastro (`grupos.cnpj`).
test('Radar em grupo de 1 CNPJ cujo cadastro difere da linha de cnpjs_grupo: consulta o CNPJ da linha com o A1 dela', async () => {
  const cnpjDaLinha = cnpjDeTeste()
  const base = await semearContaBase(db, { prefixo: 'RAD819', nome: `cadastro-${runId}-${++sequence}`, cnpj: cnpjDeTeste() })
  const idUnico = await cnpjIdDoGrupo(db, base.grupoId)
  await db.execute(sql`update cnpjs_grupo set cnpj = ${cnpjDaLinha} where id = ${idUnico}`)
  const pfx = createTestPfx(cnpjDaLinha)
  await save(base.grupoId, idUnico, pfx, 'senha-a1', 'MG')
  const key = `${sequence}`.padStart(44, '0')
  documents.clear()
  documents.set(cnpjDaLinha, key)
  requests.length = 0
  const result = await sync({ id: base.grupoId, contaId: base.contaId }, undefined)
  assert.equal(result.status, 'ok')
  assert.equal(result.documentos, 1)
  assert.equal(requests.length, 1)
  assert.match(requests[0].body, new RegExp(`<CNPJ>${cnpjDaLinha}</CNPJ>`))
  assert.ok(requests[0].pfx.equals(pfx), 'A1 da linha')
  assert.deepEqual((await snapshot(base.grupoId)).notes.map(n => ({ key: n.chave, cnpjGrupoId: n.cnpjGrupoId })), [{ key, cnpjGrupoId: idUnico }])
})

// CNPJ inativo não é lido na SEFAZ (decisão do Luis, 15/12). A recusa vem antes da janela: nada é pedido e o estado não é criado
// nem mudado. O CNPJ inativo tem A1 válido nos dois casos, então sem a recusa o Radar consultaria.
test('Radar: CNPJ inativo sozinho no grupo não é consultado: sem pedido à SEFAZ e sem linha de estado', async () => {
  const cnpj = cnpjDeTeste()
  const base = await semearContaBase(db, { prefixo: 'RAD819', nome: `inativo-${runId}-${++sequence}`, cnpj })
  const id = await cnpjIdDoGrupo(db, base.grupoId)
  await save(base.grupoId, id, createTestPfx(cnpj), 'senha-a1', 'MG')
  await db.execute(sql`update cnpjs_grupo set ativo = false where id = ${id}`)
  documents.clear()
  documents.set(cnpj, `${sequence}`.padStart(44, '0'))
  requests.length = 0
  assert.deepEqual(await sync({ id: base.grupoId, contaId: base.contaId }, undefined), { status: 'cnpj_inativo', documentos: 0, descartados: 0 })
  assert.equal(requests.length, 0)
  assert.deepEqual(await snapshot(base.grupoId), { notes: [], state: [] })
})

test('Radar: CNPJ inativo escolhido num grupo de 2 não é consultado: sem pedido à SEFAZ e com a linha de estado dele intacta', async () => {
  const d = await doisCnpjsComA1SoDoB('outra')
  await db.insert(nfeDfeSync).values({ grupoId: d.grupo.id, cnpjGrupoId: d.idB, ultNsu: '5', maxNsu: '9' })
  await db.execute(sql`update cnpjs_grupo set ativo = false where id = ${d.idB}`)
  const antes = await snapshot(d.grupo.id)
  assert.deepEqual(await sync(d.grupo, d.idB), { status: 'cnpj_inativo', documentos: 0, descartados: 0 })
  assert.equal(requests.length, 0)
  assert.deepEqual(await snapshot(d.grupo.id), antes)
})

// Sem escolha, o Radar não adivinha: o grupo de 2 CNPJs pede a escolha e o grupo sem CNPJ não tem o que ler. Nos dois casos a
// recusa vem antes da janela: nada é pedido à SEFAZ e nenhuma linha de estado nasce.
test('Radar sem CNPJ escolhido: grupo de 2 CNPJs e grupo sem CNPJ são recusados, sem pedido à SEFAZ e sem estado', async () => {
  const dois = await doisCnpjsComA1SoDoB('outra')
  const contaSemCnpj = await semearContaVazia(db, { prefixo: 'RAD819', nome: `sem-cnpj-${runId}-${++sequence}` })
  const grupoSemCnpj = await idDoInsert(db, sql`insert into grupos (nome, cnpj, conta_id) values (${`RAD819 sem-cnpj-${runId}-${sequence}`}, ${cnpjDeTeste()}, ${contaSemCnpj}) returning id`)
  await db.execute(sql`delete from cnpjs_grupo where grupo_id = ${grupoSemCnpj}`)
  for (const [grupo, motivo] of [[dois.grupo, 'varios'], [{ id: grupoSemCnpj, contaId: contaSemCnpj }, 'nenhum']] as const) {
    assert.deepEqual(await sync(grupo, undefined), { status: 'cnpj_recusado', motivo, documentos: 0, descartados: 0 })
    assert.equal(requests.length, 0)
    assert.deepEqual(await snapshot(grupo.id), { notes: [], state: [] })
  }
})

// Pedido forjado: o id do CNPJ vem do navegador. Id de CNPJ de outra Conta, de outro grupo da mesma Conta, inexistente ou que nem
// é UUID recebem a mesma recusa, antes de qualquer pedido à SEFAZ e de qualquer escrita. O grupo consultado tem A1 válido, então sem
// a recusa ele consultaria.
test('Radar: id de CNPJ de outra Conta, de outro grupo ou inexistente tem a mesma recusa, sem pedido à SEFAZ e sem mexer em nada', async () => {
  const f = await fixture('parent')
  const grupo = { id: f.target.grupoId, contaId: f.target.contaId }
  const outroGrupoDaConta = await cnpjIdDoGrupo(db, f.parent!.grupoId)
  await db.insert(nfeDfeSync).values({ grupoId: f.parent!.grupoId, cnpjGrupoId: outroGrupoDaConta, ultNsu: '3', maxNsu: '6' })
  const antes = { target: await snapshot(f.target.grupoId), other: await snapshot(f.other.grupoId), parent: await snapshot(f.parent!.grupoId) }
  const inexistente = await sync(grupo, randomUUID())
  assert.equal(requests.length, 0, 'pedido à SEFAZ com id de CNPJ que o grupo não tem')
  assert.deepEqual(inexistente, { status: 'cnpj_recusado', motivo: 'fora', documentos: 0, descartados: 0 })
  for (const forjado of [f.otherCnpjId, outroGrupoDaConta, 'nao-e-um-uuid']) {
    assert.deepEqual(await sync(grupo, forjado), inexistente)
    assert.equal(requests.length, 0)
  }
  assert.deepEqual({ target: await snapshot(f.target.grupoId), other: await snapshot(f.other.grupoId), parent: await snapshot(f.parent!.grupoId) }, antes)
})

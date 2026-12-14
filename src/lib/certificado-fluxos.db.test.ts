import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray, sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, idDoInsert, semearContaBase, semearGrupo, semearUsuario, semearAdesao } from '@/test/semear-conta'
import { createTestPfx } from '@/test/certificado-pfx'
import { adesoesMova, certificadosDigitais, grupos, usuarios } from '@/lib/db/schema'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use Postgres descartável em loopback')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'b'.repeat(64)
let session: typeof usuarios.$inferSelect
let activeGroup: string
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => session } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: (name: string) => name === 'grupoAtivo' ? { value: activeGroup } : undefined }) } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
]
let db: typeof import('@/lib/db')['db']
let upload: typeof import('@/app/(dashboard)/admin/certificados/actions')['enviarCertificado']
let apply: typeof import('@/app/(dashboard)/admin/adesoes/actions')['aplicarCertificadoAction']
let encrypt: typeof import('@/lib/cripto')['cifrar']
let decrypt: typeof import('@/lib/cripto')['decifrar']
let save: typeof import('@/lib/sefaz/certificado')['salvarCertificado']
let certificadoPodeParaCnpj: typeof import('@/lib/certificado-conta')['certificateIsAllowedForCnpj']
let faltas: typeof import('@/lib/notagateway/grupo-emissor')['faltasParaEmitir']
before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ faltasParaEmitir: faltas } = await import('@/lib/notagateway/grupo-emissor'))
  ;({ certificateIsAllowedForCnpj: certificadoPodeParaCnpj } = await import('@/lib/certificado-conta'))
  ;({ enviarCertificado: upload } = await import('@/app/(dashboard)/admin/certificados/actions'))
  ;({ aplicarCertificadoAction: apply } = await import('@/app/(dashboard)/admin/adesoes/actions'))
  ;({ cifrar: encrypt, decifrar: decrypt } = await import('@/lib/cripto'))
  ;({ salvarCertificado: save } = await import('@/lib/sefaz/certificado'))
})
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const runId = randomUUID()
let sequence = 0
async function fixture(kind: 'same' | 'other' | 'absent' | 'different' | 'equal') {
  const root = `8190${String(++sequence).padStart(4, '0')}`
  const parentCnpj = `${root}000195`
  const branchCnpj = kind === 'equal' ? parentCnpj : kind === 'different' ? cnpjDeTeste() : `${root}000276`
  const target = await semearContaBase(db, { prefixo: 'CERT819', nome: `filial-${runId}-${sequence}`, cnpj: branchCnpj })
  // CNPJ sorteado: o banco não aceita dois grupos com o mesmo. No caso 'other' o cadastro é o da matriz.
  const cnpjDaOutra = cnpjDeTeste()
  const foreign = await semearContaBase(db, { prefixo: 'CERT819', nome: `outra-${runId}-${sequence}`, cnpj: kind === 'other' ? parentCnpj : cnpjDaOutra })
  const parent = kind === 'same' || kind === 'different'
    ? await semearGrupo(db, target.contaId, { prefixo: 'CERT819', nome: `matriz-${runId}-${sequence}`, cnpj: parentCnpj })
    : null
  const userId = await semearUsuario(db, target, { papel: 'admin_geral' })
  ;[session] = await db.select().from(usuarios).where(eq(usuarios.id, userId))
  activeGroup = target.grupoId
  const pfx = createTestPfx(parentCnpj)
  const enrollmentId = await semearAdesao(db, target, { versao: 2 })
  await db.update(adesoesMova).set({ certArquivo: encrypt(pfx), certSenha: encrypt('senha-a1'), cnpj: branchCnpj }).where(eq(adesoesMova.id, enrollmentId))
  if (parent) await save(parent.grupoId, await cnpjIdDoGrupo(db, parent.grupoId), createTestPfx(parentCnpj), 'senha-a1', 'MG')
  await save(target.grupoId, await cnpjIdDoGrupo(db, target.grupoId), createTestPfx(branchCnpj), 'senha-a1', 'MG')
  await save(foreign.grupoId, await cnpjIdDoGrupo(db, foreign.grupoId), createTestPfx(kind === 'other' ? '88888888000191' : cnpjDaOutra), 'senha-a1', 'MG')
  return { target, foreign, parent, parentCnpj, branchCnpj, pfx, enrollmentId }
}
function form(pfx: Buffer, password = 'senha-a1', uf = 'MG', cnpjGrupoId?: string) {
  const data = new FormData()
  data.set('arquivo', new File([new Uint8Array(pfx)], 'teste.pfx'))
  data.set('senha', password)
  data.set('uf', uf)
  if (cnpjGrupoId) data.set('cnpjGrupoId', cnpjGrupoId)
  return data
}
const certificates = (ids: string[]) => db.select().from(certificadosDigitais).where(inArray(certificadosDigitais.grupoId, ids)).orderBy(certificadosDigitais.grupoId)
const enrollment = async (id: string) => (await db.select().from(adesoesMova).where(eq(adesoesMova.id, id)))[0]

for (const flow of ['upload', 'adesao'] as const) {
  for (const kind of ['same', 'other', 'absent', 'different', 'equal'] as const) {
    test(`${flow}: certificado ${kind} respeita Conta, mensagem e gravação`, async () => {
      const f = await fixture(kind)
      const ids = [f.target.grupoId, f.foreign.grupoId, ...(f.parent ? [f.parent.grupoId] : [])]
      if (flow === 'adesao' && kind === 'same') activeGroup = f.foreign.grupoId
      const previous = await certificates(ids)
      const previousEnrollment = await enrollment(f.enrollmentId)
      const result = flow === 'upload' ? await upload(form(f.pfx)) : await apply(f.enrollmentId, 'MG')
      if (kind === 'same' || kind === 'equal') {
        if (flow === 'adesao' && kind === 'same') assert.equal(activeGroup, f.foreign.grupoId)
        assert.deepEqual(result, { ok: true, titular: 'EMPRESA TESTE' })
        const current = await certificates(ids)
        assert.equal(current.length, ids.length)
        const target = current.find(c => c.grupoId === f.target.grupoId)!
        assert.equal(target.cnpj, f.parentCnpj)
        assert.deepEqual(decrypt(target.arquivo), f.pfx)
        assert.equal(decrypt(target.senha).toString(), 'senha-a1')
        assert.notEqual(target.arquivo, f.pfx.toString('base64'))
        for (const otherGroup of ids.filter(id => id !== f.target.grupoId)) {
          assert.deepEqual(current.find(c => c.grupoId === otherGroup), previous.find(c => c.grupoId === otherGroup))
        }
        if (flow === 'adesao') {
          const a = await enrollment(f.enrollmentId)
          assert.equal(a.certArquivo, null)
          assert.equal(a.certSenha, null)
          assert.ok(a.certificadoAplicadoEm)
        } else {
          assert.deepEqual(await upload(form(f.pfx)), result)
          assert.equal((await certificates(ids)).length, ids.length)
        }
      } else {
        const [group] = await db.select().from(grupos).where(eq(grupos.id, f.target.grupoId))
        const message = flow === 'upload'
          ? `Este certificado é de EMPRESA TESTE (CNPJ ${f.parentCnpj}), e o grupo ativo é ${group.nome} (CNPJ ${f.branchCnpj}). Troque de grupo no topo da tela ou envie o certificado certo.`
          : `O certificado da adesão é de EMPRESA TESTE (CNPJ ${f.parentCnpj}), e o contrato é do CNPJ ${f.branchCnpj}.`
        assert.deepEqual(result, { ok: false, erro: message })
        assert.deepEqual(await certificates(ids), previous)
        assert.deepEqual(await enrollment(f.enrollmentId), previousEnrollment)
      }
    })
  }
}

test('ações recusam personas não admin_geral antes de gravar', async () => {
  const f = await fixture('same')
  const previous = await certificates([f.target.grupoId, f.foreign.grupoId])
  const previousEnrollment = await enrollment(f.enrollmentId)
  for (const role of ['admin_socio', 'admin_rede', 'aux_adm', 'vendedor', 'mecanico']) {
    const id = await semearUsuario(db, f.target, { papel: role, comConta: true, comGrupo: true })
    ;[session] = await db.select().from(usuarios).where(eq(usuarios.id, id))
    assert.deepEqual(await upload(form(f.pfx)), { ok: false, erro: 'Sem permissão' })
    await assert.rejects(apply(f.enrollmentId, 'MG'), /Acesso restrito ao Admin Geral/)
  }
  assert.deepEqual(await certificates([f.target.grupoId, f.foreign.grupoId]), previous)
  assert.deepEqual(await enrollment(f.enrollmentId), previousEnrollment)
})

test('senha, arquivo e UF inválidos não substituem certificado', async () => {
  const f = await fixture('equal')
  const previous = await certificates([f.target.grupoId])
  for (const data of [form(f.pfx, 'errada'), form(Buffer.from('inválido')), form(f.pfx, 'senha-a1', 'XX'), form(Buffer.alloc(0))]) {
    const result = await upload(data)
    assert.equal(result.ok, false)
    assert.deepEqual(await certificates([f.target.grupoId]), previous)
  }
})

test('certificado do CNPJ da Conta A não serve a um alvo de outra Conta com a mesma raiz', async () => {
  const raiz = cnpjDeTeste().slice(0, 8)
  const contaA = await semearContaBase(db, { prefixo: 'CERT819', nome: `guarda-a-${runId}`, cnpj: `${raiz}000195` })
  const contaB = await semearContaBase(db, { prefixo: 'CERT819', nome: `guarda-b-${runId}`, cnpj: `${raiz}000276` })
  assert.equal(await certificadoPodeParaCnpj(`${raiz}000195`, `${raiz}000195`, contaA.contaId), true)
  assert.equal(await certificadoPodeParaCnpj(`${raiz}000195`, `${raiz}000276`, contaA.contaId), false)
})

/** Grupo de 2 CNPJs com a mesma raiz: o 1º é o do cadastro; o 2º entra direto, porque semearSegundoCnpj sorteia a raiz. */
async function grupoDeDoisCnpjs() {
  const raiz = cnpjDeTeste().slice(0, 8)
  const cnpjA = `${raiz}000195`
  const cnpjB = `${raiz}000276`
  const base = await semearContaBase(db, { prefixo: 'CERT819', nome: `dois-${runId}-${++sequence}`, cnpj: cnpjA })
  const idA = await cnpjIdDoGrupo(db, base.grupoId)
  const idB = await idDoInsert(db, sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${base.grupoId}, ${cnpjB}) returning id`)
  const userId = await semearUsuario(db, base, { papel: 'admin_geral' })
  ;[session] = await db.select().from(usuarios).where(eq(usuarios.id, userId))
  activeGroup = base.grupoId
  return { base, cnpjA, cnpjB, idA, idB }
}

class Desfazer extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

// Uma falha dentro de `fn` sai como ela mesma, não como "esperava Desfazer".
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  let falha: { erro: unknown } | null = null
  await db.transaction(async tx => {
    try { await fn(tx) } catch (e) { falha = { erro: e } }
    throw new Desfazer()
  }).catch((e: unknown) => { if (!(e instanceof Desfazer)) throw e })
  if (falha) throw (falha as { erro: unknown }).erro
}

/** A1 do grupo em `schema.certificados_digitais` (`public` = a tabela real, `pg_temp` = a temporária da transação). */
async function a1sDoGrupo(tx: Tx, schema: 'public' | 'pg_temp', grupoId: string) {
  const r = (await tx.execute(sql`select cnpj_grupo_id, uf from ${sql.raw(`${schema}.certificados_digitais`)}
    where grupo_id = ${grupoId} order by uf, cnpj_grupo_id`)) as unknown as { rows: { cnpj_grupo_id: string; uf: string }[] }
  return r.rows
}

// A etapa B do #628 troca o unique do A1 de `grupo_id` para `cnpj_grupo_id`. Aqui uma temporária com o nome da real e o
// unique novo faz esse papel, e o gravador roda na MESMA transação (a temporária só existe nessa conexão): ele não pode
// depender de qual índice único existe. A tabela real tem de ficar sem a linha, senão o teste não provaria nada.
test('com o unique por CNPJ numa tabela temporária, o A1 de cada CNPJ do grupo grava, regravar muda só o do CNPJ e o de A fica', async () => {
  await emTransacaoDesfeita(async tx => {
    await tx.execute(sql`create temp table certificados_digitais (like public.certificados_digitais including all) on commit drop`)
    await tx.execute(sql`alter table pg_temp.certificados_digitais drop constraint certificados_digitais_grupo_id_key,
      add constraint certificados_digitais_cnpj_grupo_id_key unique (cnpj_grupo_id)`)
    const raiz = cnpjDeTeste().slice(0, 8)
    const base = await semearContaBase(tx, { prefixo: 'CERT819', nome: `unique-por-cnpj-${runId}`, cnpj: `${raiz}000195` })
    const idA = await cnpjIdDoGrupo(tx, base.grupoId)
    const idB = await idDoInsert(tx, sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${base.grupoId}, ${`${raiz}000276`}) returning id`)
    // A fica em MG, B começa em MG e é regravado em SP: a UF é o que mostra qual linha mudou.
    assert.equal((await save(base.grupoId, idA, createTestPfx(`${raiz}000195`), 'senha-a1', 'MG', tx)).ok, true)
    assert.equal((await save(base.grupoId, idB, createTestPfx(`${raiz}000276`), 'senha-a1', 'MG', tx)).ok, true)
    assert.equal((await save(base.grupoId, idB, createTestPfx(`${raiz}000276`), 'senha-a1', 'SP', tx)).ok, true)
    assert.deepEqual(await a1sDoGrupo(tx, 'pg_temp', base.grupoId), [
      { cnpj_grupo_id: idA, uf: 'MG' },
      { cnpj_grupo_id: idB, uf: 'SP' },
    ])
    assert.deepEqual(await a1sDoGrupo(tx, 'public', base.grupoId), [])
  })
})

test('upload: A1 do CNPJ A serve ao CNPJ B do mesmo grupo: aceito, a linha grava o CNPJ B, e só o CNPJ B deixa de ter a falta do A1', async () => {
  const g = await grupoDeDoisCnpjs()
  assert.deepEqual(await upload(form(createTestPfx(g.cnpjA), 'senha-a1', 'MG', g.idB)), { ok: true, titular: 'EMPRESA TESTE' })
  const [linha] = await certificates([g.base.grupoId])
  assert.equal(linha.cnpjGrupoId, g.idB)
  assert.deepEqual(await faltas(g.base.grupoId, g.idB), ['sem empresa na Nota Gateway', 'sem regra fiscal'])
  assert.deepEqual(await faltas(g.base.grupoId, g.idA), ['sem certificado A1 válido', 'sem empresa na Nota Gateway', 'sem regra fiscal'])
})

test('upload: A1 do CNPJ B, titular de outro CNPJ da Conta, serve ao CNPJ A com a mesma raiz: aceito, e a linha grava o CNPJ A', async () => {
  const g = await grupoDeDoisCnpjs()
  assert.deepEqual(await upload(form(createTestPfx(g.cnpjB), 'senha-a1', 'MG', g.idA)), { ok: true, titular: 'EMPRESA TESTE' })
  const [linha] = await certificates([g.base.grupoId])
  assert.equal(linha.cnpjGrupoId, g.idA)
})

test('upload: A1 de outro CNPJ não troca o A1 que o grupo já tem: recusa, e a linha fica como estava', async () => {
  const g = await grupoDeDoisCnpjs()
  assert.deepEqual(await upload(form(createTestPfx(g.cnpjA), 'senha-a1', 'MG', g.idA)), { ok: true, titular: 'EMPRESA TESTE' })
  const [antes] = await certificates([g.base.grupoId])
  assert.deepEqual(await upload(form(createTestPfx(g.cnpjB), 'senha-a1', 'MG', g.idB)),
    { ok: false, erro: 'Este grupo já tem o certificado A1 de outro CNPJ. Por enquanto, cada grupo guarda só um.' })
  const [depois] = await certificates([g.base.grupoId])
  assert.deepEqual(
    { cnpj: depois.cnpj, titular: depois.titular, validoAte: depois.validoAte, cnpjGrupoId: depois.cnpjGrupoId, arquivo: depois.arquivo },
    { cnpj: antes.cnpj, titular: antes.titular, validoAte: antes.validoAte, cnpjGrupoId: antes.cnpjGrupoId, arquivo: antes.arquivo },
  )
})

test('upload: grupo de 2 CNPJs sem CNPJ escolhido: recusa com a frase de escolha, e nada é gravado', async () => {
  const g = await grupoDeDoisCnpjs()
  assert.deepEqual(await upload(form(createTestPfx(g.cnpjA))),
    { ok: false, erro: 'Este grupo tem mais de um CNPJ. Escolha o CNPJ do certificado A1.' })
  assert.deepEqual(await certificates([g.base.grupoId]), [])
})

test('upload: CNPJ escolhido de outro grupo da Conta, de outra Conta ou inexistente recebe a mesma frase, e nada é gravado', async () => {
  const g = await grupoDeDoisCnpjs()
  const outroGrupo = await semearGrupo(db, g.base.contaId, { prefixo: 'CERT819', nome: `outro-${runId}-${sequence}`, cnpj: cnpjDeTeste() })
  const idOutroGrupo = await cnpjIdDoGrupo(db, outroGrupo.grupoId)
  const outraConta = await semearContaBase(db, { prefixo: 'CERT819', nome: `forjado-${runId}-${sequence}`, cnpj: cnpjDeTeste() })
  const idOutraConta = await cnpjIdDoGrupo(db, outraConta.grupoId)
  const ids = [g.base.grupoId, outroGrupo.grupoId, outraConta.grupoId]
  const antes = await certificates(ids)
  for (const cnpjGrupoId of [idOutroGrupo, idOutraConta, randomUUID()]) {
    const data = form(createTestPfx(g.cnpjA), 'senha-a1', 'MG', cnpjGrupoId)
    data.set('grupoId', outraConta.grupoId)
    assert.deepEqual(await upload(data), { ok: false, erro: 'CNPJ não encontrado neste grupo.' })
  }
  assert.deepEqual(await certificates(ids), antes)
})

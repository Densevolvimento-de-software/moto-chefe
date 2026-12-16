import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray, sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, idDoInsert, semearContaBase, semearGrupo, semearUsuario, semearAdesao } from '@/test/semear-conta'
import { createTestPfx } from '@/test/certificado-pfx'
import { falharInsertQuando, MENSAGEM_DA_FALHA } from '@/test/falhar-insert'
import { adesoesMova, certificadosDigitais, usuarios } from '@/lib/db/schema'
import { formatarCpfCnpj } from '@/lib/documento'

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
let upload: typeof import('@/app/(dashboard)/admin/notas-fiscais/actions')['enviarA1Action']
let apply: typeof import('@/app/(dashboard)/admin/adesoes/actions')['aplicarCertificadoAction']
let encrypt: typeof import('@/lib/cripto')['cifrar']
let decrypt: typeof import('@/lib/cripto')['decifrar']
let save: typeof import('@/lib/sefaz/certificado')['salvarCertificado']
let certificadoPodeParaCnpj: typeof import('@/lib/certificado-conta')['certificateIsAllowedForCnpj']
let faltas: typeof import('@/lib/notagateway/grupo-emissor')['faltasParaEmitir']
let estadoDoCnpj: typeof import('@/lib/notagateway/grupo-emissor')['estadoDoCnpjParaEmitir']
before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ faltasParaEmitir: faltas, estadoDoCnpjParaEmitir: estadoDoCnpj } = await import('@/lib/notagateway/grupo-emissor'))
  ;({ certificateIsAllowedForCnpj: certificadoPodeParaCnpj } = await import('@/lib/certificado-conta'))
  ;({ enviarA1Action: upload } = await import('@/app/(dashboard)/admin/notas-fiscais/actions'))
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
/** O formulário do painel: o grupo e o CNPJ do painel aberto, nunca o cookie do grupo ativo. */
function form(grupoId: string, pfx: Buffer, { senha = 'senha-a1', uf = 'MG', cnpjGrupoId, nome = 'teste.pfx' }: { senha?: string; uf?: string; cnpjGrupoId?: string; nome?: string } = {}) {
  const data = new FormData()
  data.set('grupoId', grupoId)
  data.set('arquivo', new File([new Uint8Array(pfx)], nome))
  data.set('senha', senha)
  data.set('uf', uf)
  if (cnpjGrupoId) data.set('cnpjGrupoId', cnpjGrupoId)
  return data
}
const certificates = (ids: string[]) => db.select().from(certificadosDigitais).where(inArray(certificadosDigitais.grupoId, ids)).orderBy(certificadosDigitais.grupoId, certificadosDigitais.cnpj)
const enrollment = async (id: string) => (await db.select().from(adesoesMova).where(eq(adesoesMova.id, id)))[0]

for (const flow of ['upload', 'adesao'] as const) {
  for (const kind of ['same', 'other', 'absent', 'different', 'equal'] as const) {
    test(`${flow}: certificado ${kind} respeita Conta, mensagem e gravação`, async () => {
      const f = await fixture(kind)
      const ids = [f.target.grupoId, f.foreign.grupoId, ...(f.parent ? [f.parent.grupoId] : [])]
      if (flow === 'adesao' && kind === 'same') activeGroup = f.foreign.grupoId
      const previous = await certificates(ids)
      const previousEnrollment = await enrollment(f.enrollmentId)
      const result = flow === 'upload' ? await upload(form(f.target.grupoId, f.pfx)) : await apply(f.enrollmentId, 'MG')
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
          assert.deepEqual(await upload(form(f.target.grupoId, f.pfx)), result)
          assert.equal((await certificates(ids)).length, ids.length)
        }
      } else {
        const message = flow === 'upload'
          ? `Este certificado é de EMPRESA TESTE (CNPJ ${formatarCpfCnpj(f.parentCnpj)}) e não serve para o CNPJ ${formatarCpfCnpj(f.branchCnpj)}. Envie o certificado deste CNPJ ou o de outro CNPJ da mesma empresa.`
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
    assert.deepEqual(await upload(form(f.target.grupoId, f.pfx)), { ok: false, erro: 'Sem permissão' })
    assert.deepEqual(await upload(form(f.foreign.grupoId, f.pfx)), { ok: false, erro: 'Sem permissão' })
    await assert.rejects(apply(f.enrollmentId, 'MG'), /Acesso restrito ao Admin Geral/)
  }
  assert.deepEqual(await certificates([f.target.grupoId, f.foreign.grupoId]), previous)
  assert.deepEqual(await enrollment(f.enrollmentId), previousEnrollment)
})

test('senha, arquivo e UF inválidos não substituem certificado', async () => {
  const f = await fixture('equal')
  const previous = await certificates([f.target.grupoId])
  const grupoId = f.target.grupoId
  for (const data of [form(grupoId, f.pfx, { senha: 'errada' }), form(grupoId, Buffer.from('inválido')), form(grupoId, f.pfx, { uf: 'XX' }), form(grupoId, Buffer.alloc(0)), form(grupoId, f.pfx, { nome: 'teste.txt' })]) {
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

/** A1 do grupo, um por CNPJ, em ordem fixa de UF. */
async function a1sDoGrupo(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select cnpj_grupo_id, uf from certificados_digitais
    where grupo_id = ${grupoId} order by uf, cnpj_grupo_id`)) as unknown as { rows: { cnpj_grupo_id: string; uf: string }[] }
  return r.rows
}

test('o A1 de cada CNPJ do grupo grava, e regravar muda só o do CNPJ: o do outro fica como estava', async () => {
  await emTransacaoDesfeita(async tx => {
    const raiz = cnpjDeTeste().slice(0, 8)
    const base = await semearContaBase(tx, { prefixo: 'CERT819', nome: `unique-por-cnpj-${runId}`, cnpj: `${raiz}000195` })
    const idA = await cnpjIdDoGrupo(tx, base.grupoId)
    const idB = await idDoInsert(tx, sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${base.grupoId}, ${`${raiz}000276`}) returning id`)
    // A fica em MG, B começa em MG e é regravado em SP: a UF é o que mostra qual linha mudou.
    await save(base.grupoId, idA, createTestPfx(`${raiz}000195`), 'senha-a1', 'MG', tx)
    await save(base.grupoId, idB, createTestPfx(`${raiz}000276`), 'senha-a1', 'MG', tx)
    await save(base.grupoId, idB, createTestPfx(`${raiz}000276`), 'senha-a1', 'SP', tx)
    assert.deepEqual(await a1sDoGrupo(tx, base.grupoId), [
      { cnpj_grupo_id: idA, uf: 'MG' },
      { cnpj_grupo_id: idB, uf: 'SP' },
    ])
  })
})

test('upload: A1 do CNPJ A serve ao CNPJ B do mesmo grupo: aceito, a linha grava o CNPJ B, e só o CNPJ B deixa de ter a falta do A1', async () => {
  const g = await grupoDeDoisCnpjs()
  assert.deepEqual(await upload(form(g.base.grupoId, createTestPfx(g.cnpjA), { cnpjGrupoId: g.idB })), { ok: true, titular: 'EMPRESA TESTE' })
  const [linha] = await certificates([g.base.grupoId])
  assert.equal(linha.cnpjGrupoId, g.idB)
  assert.deepEqual(await faltas(g.base.grupoId, g.idB), ['sem empresa na Nota Gateway', 'sem regra fiscal'])
  assert.deepEqual(await faltas(g.base.grupoId, g.idA), ['sem certificado A1 válido', 'sem empresa na Nota Gateway', 'sem regra fiscal'])
})

test('upload: A1 do CNPJ B, titular de outro CNPJ da Conta, serve ao CNPJ A com a mesma raiz: aceito, e a linha grava o CNPJ A', async () => {
  const g = await grupoDeDoisCnpjs()
  assert.deepEqual(await upload(form(g.base.grupoId, createTestPfx(g.cnpjB), { cnpjGrupoId: g.idA })), { ok: true, titular: 'EMPRESA TESTE' })
  const [linha] = await certificates([g.base.grupoId])
  assert.equal(linha.cnpjGrupoId, g.idA)
})

test('upload pelo painel do 2º CNPJ: o A1 dele grava ao lado do A1 do 1º, que fica como estava, e cada CNPJ fica pronto pelo seu', async () => {
  const g = await grupoDeDoisCnpjs()
  assert.deepEqual(await upload(form(g.base.grupoId, createTestPfx(g.cnpjA), { cnpjGrupoId: g.idA })), { ok: true, titular: 'EMPRESA TESTE' })
  const [antes] = await certificates([g.base.grupoId])
  assert.deepEqual(await upload(form(g.base.grupoId, createTestPfx(g.cnpjB), { cnpjGrupoId: g.idB })), { ok: true, titular: 'EMPRESA TESTE' })
  const linhas = await certificates([g.base.grupoId])
  assert.deepEqual(linhas.map(l => ({ cnpjGrupoId: l.cnpjGrupoId, cnpj: l.cnpj })).sort((a, b) => a.cnpj.localeCompare(b.cnpj)), [
    { cnpjGrupoId: g.idA, cnpj: g.cnpjA },
    { cnpjGrupoId: g.idB, cnpj: g.cnpjB },
  ])
  const depoisDeA = linhas.find(l => l.cnpjGrupoId === g.idA)!
  assert.deepEqual(
    { cnpj: depoisDeA.cnpj, titular: depoisDeA.titular, validoAte: depoisDeA.validoAte, arquivo: depoisDeA.arquivo, uf: depoisDeA.uf },
    { cnpj: antes.cnpj, titular: antes.titular, validoAte: antes.validoAte, arquivo: antes.arquivo, uf: antes.uf },
  )
  // Sem empresa e sem regra, mas com o A1: a falta do A1 sumiu dos dois CNPJs, cada um pela sua linha.
  assert.deepEqual(await faltas(g.base.grupoId, g.idA), ['sem empresa na Nota Gateway', 'sem regra fiscal'])
  assert.deepEqual(await faltas(g.base.grupoId, g.idB), ['sem empresa na Nota Gateway', 'sem regra fiscal'])
})

test('upload do mesmo A1 para os dois CNPJs do grupo (mesma raiz): cada CNPJ guarda a sua cópia, e regravar um não mexe no outro', async () => {
  const g = await grupoDeDoisCnpjs()
  const pfx = createTestPfx(g.cnpjA)
  assert.deepEqual(await upload(form(g.base.grupoId, pfx, { cnpjGrupoId: g.idA })), { ok: true, titular: 'EMPRESA TESTE' })
  assert.deepEqual(await upload(form(g.base.grupoId, pfx, { cnpjGrupoId: g.idB })), { ok: true, titular: 'EMPRESA TESTE' })
  assert.deepEqual(await upload(form(g.base.grupoId, pfx, { cnpjGrupoId: g.idB, uf: 'SP' })), { ok: true, titular: 'EMPRESA TESTE' })
  const linhas = await certificates([g.base.grupoId])
  assert.deepEqual(linhas.map(l => ({ cnpjGrupoId: l.cnpjGrupoId, uf: l.uf })).sort((a, b) => a.uf.localeCompare(b.uf)), [
    { cnpjGrupoId: g.idA, uf: 'MG' },
    { cnpjGrupoId: g.idB, uf: 'SP' },
  ])
})

test('upload: grupo de 2 CNPJs sem CNPJ escolhido: recusa com a frase de escolha, e nada é gravado', async () => {
  const g = await grupoDeDoisCnpjs()
  assert.deepEqual(await upload(form(g.base.grupoId, createTestPfx(g.cnpjA))),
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
    assert.deepEqual(await upload(form(g.base.grupoId, createTestPfx(g.cnpjA), { cnpjGrupoId })), { ok: false, erro: 'CNPJ não encontrado neste grupo.' })
  }
  assert.deepEqual(await certificates(ids), antes)
})

/** Conta com um grupo de um CNPJ só, sem A1, e o admin_geral na sessão. */
async function grupoSemA1() {
  const cnpj = cnpjDeTeste()
  const base = await semearContaBase(db, { prefixo: 'CERT819', nome: `sem-a1-${runId}-${++sequence}`, cnpj })
  const userId = await semearUsuario(db, base, { papel: 'admin_geral' })
  ;[session] = await db.select().from(usuarios).where(eq(usuarios.id, userId))
  activeGroup = base.grupoId
  return { base, cnpj, cnpjGrupoId: await cnpjIdDoGrupo(db, base.grupoId) }
}

test('upload: com o cookie do grupo ativo em outro grupo da Conta, o A1 grava no grupo e no CNPJ do pedido, e nada grava no grupo do cookie', async () => {
  const raiz = cnpjDeTeste().slice(0, 8)
  const doPedido = await semearContaBase(db, { prefixo: 'CERT819', nome: `pedido-${runId}-${++sequence}`, cnpj: `${raiz}000195` })
  const doCookie = await semearGrupo(db, doPedido.contaId, { prefixo: 'CERT819', nome: `cookie-${runId}-${sequence}`, cnpj: `${raiz}000276` })
  const userId = await semearUsuario(db, doPedido, { papel: 'admin_geral' })
  ;[session] = await db.select().from(usuarios).where(eq(usuarios.id, userId))
  activeGroup = doCookie.grupoId
  assert.deepEqual(await upload(form(doPedido.grupoId, createTestPfx(`${raiz}000195`))), { ok: true, titular: 'EMPRESA TESTE' })
  const gravados = await certificates([doPedido.grupoId])
  assert.equal(gravados.length, 1)
  assert.equal(gravados[0].cnpjGrupoId, await cnpjIdDoGrupo(db, doPedido.grupoId))
  assert.deepEqual(await certificates([doCookie.grupoId]), [])
})

test('upload: trocar o A1 no mesmo CNPJ deixa uma linha só, com o arquivo, a validade e a UF novos', async () => {
  const g = await grupoSemA1()
  const dados = { cnpjGrupoId: g.cnpjGrupoId }
  assert.equal((await upload(form(g.base.grupoId, createTestPfx(g.cnpj), dados))).ok, true)
  const novo = createTestPfx(g.cnpj, 'senha-a1', { desde: new Date('2026-06-01T00:00:00Z'), ate: new Date('2037-06-01T12:00:00Z') })
  assert.equal((await upload(form(g.base.grupoId, novo, { ...dados, uf: 'SP' }))).ok, true)
  const linhas = await certificates([g.base.grupoId])
  assert.equal(linhas.length, 1)
  assert.deepEqual(decrypt(linhas[0].arquivo), novo)
  assert.equal(linhas[0].uf, 'SP')
  assert.equal(linhas[0].validoAte.toISOString(), '2037-06-01T12:00:00.000Z')
})

test('upload: grupo inexistente, vazio ou que não é uuid recebe "Grupo não encontrado", e nada é gravado', async () => {
  const f = await fixture('equal')
  const ids = [f.target.grupoId, f.foreign.grupoId]
  const antes = await certificates(ids)
  for (const grupoId of [randomUUID(), '', 'nao-e-uuid']) {
    assert.deepEqual(await upload(form(grupoId, f.pfx)), { ok: false, erro: 'Grupo não encontrado' })
  }
  assert.deepEqual(await certificates(ids), antes)
})

test('upload: arquivo de 512 KB + 1 é recusado pelo tamanho, e o A1 que o CNPJ já tem fica; com 512 KB o tamanho passa', async () => {
  const f = await fixture('equal')
  const antes = await certificates([f.target.grupoId])
  const arquivo = (bytes: number) => { const b = Buffer.alloc(bytes); b[0] = 0x30; return b }
  assert.deepEqual(await upload(form(f.target.grupoId, arquivo(512 * 1024 + 1))), { ok: false, erro: 'Certificado maior que 512 KB' })
  const noLimite = await upload(form(f.target.grupoId, arquivo(512 * 1024)))
  assert.equal(noLimite.ok, false)
  assert.ok(!(noLimite as { erro: string }).erro.includes('512 KB'), 'no limite o tamanho não é o motivo')
  assert.deepEqual(await certificates([f.target.grupoId]), antes)
})

test('upload: A1 vencido é recusado com o dia de Brasília do vencimento, e o A1 válido que o CNPJ já tem fica', async () => {
  const f = await fixture('equal')
  const antes = await certificates([f.target.grupoId])
  // Vence às 02:30 UTC do dia 02: em Brasília ainda é dia 01.
  const vencido = createTestPfx(f.parentCnpj, 'senha-a1', { desde: new Date('2020-01-01T00:00:00Z'), ate: new Date('2021-01-02T02:30:00Z') })
  assert.deepEqual(await upload(form(f.target.grupoId, vencido)), { ok: false, erro: 'Este certificado venceu em 01/01/2021. Envie o atual.' })
  assert.deepEqual(await certificates([f.target.grupoId]), antes)
})

test('o dia de validade do A1 no estado do CNPJ é o de Brasília: vence às 02:30 UTC do dia 15, e o dia é 14', async () => {
  const g = await grupoSemA1()
  const pfx = createTestPfx(g.cnpj, 'senha-a1', { desde: new Date('2026-01-01T00:00:00Z'), ate: new Date('2035-10-15T02:30:00Z') })
  assert.deepEqual(await upload(form(g.base.grupoId, pfx, { cnpjGrupoId: g.cnpjGrupoId })), { ok: true, titular: 'EMPRESA TESTE' })
  assert.deepEqual((await estadoDoCnpj(g.base.grupoId, g.cnpjGrupoId)).a1, { titular: 'EMPRESA TESTE', validoAte: '2035-10-14', valido: true })
})

test('upload: falha do banco ao gravar devolve a frase fixa, sem o texto do erro, e o log leva só o nome do erro', async () => {
  const g = await grupoSemA1()
  const desfazer = await falharInsertQuando(db, 'certificados_digitais', `new.grupo_id = '${g.base.grupoId}'`)
  const log = mock.method(console, 'error', () => {})
  try {
    assert.deepEqual(await upload(form(g.base.grupoId, createTestPfx(g.cnpj), { cnpjGrupoId: g.cnpjGrupoId })),
      { ok: false, erro: 'Não foi possível guardar o certificado. Tente de novo.' })
    const chamadas = log.mock.calls.map(c => c.arguments)
    assert.equal(chamadas.length, 1)
    assert.ok(chamadas[0].length === 2 && typeof chamadas[0][1] === 'string' && !chamadas[0][1].includes(' '), 'só o nome do erro')
    assert.ok(!JSON.stringify(chamadas).includes(MENSAGEM_DA_FALHA))
  } finally {
    log.mock.restore()
    await desfazer()
  }
  assert.deepEqual(await certificates([g.base.grupoId]), [])
})

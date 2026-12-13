// Teste de banco: Postgres descartável. Entrada do lote (XML/planilha) confere o destinatário da nota (#674):
// moto de XML só entra se a nota foi emitida para um CNPJ de loja do grupo da loja de destino. A action é
// chamada direto, como faria quem abre o DevTools; sessão e next/cache são a fronteira de fora (mockados).
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearGrupo, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'ED674'
let usuarioDaSessao: Record<string, unknown> = {}

type Db = typeof import('@/lib/db')
let db: Db['db']
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuarioDaSessao } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
]

const CNPJ_A = cnpjDeTeste()
const CNPJ_B = cnpjDeTeste()
const CNPJ_IRMAO = cnpjDeTeste()
const semente = {
  contas: [] as string[], grupoA: '', lojaA: '', lojaB: '', irmaoGrupo: '', irmaoLoja: '', cd: '',
  modeloA: '', modeloB: '', socioA: {} as Record<string, unknown>, socioB: {} as Record<string, unknown>,
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows

const modeloDa = async (contaId: string, rotulo: string) =>
  (await linhas(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max, conta_id)
    values ('M', ${P + ' ' + rotulo}, 'autopropelido', '1000', 'hub', '32', ${contaId}) returning id`))[0].id as string

before(async () => {
  ;({ db } = await import('@/lib/db'))
  const a = await semearContaBase(db, { prefixo: P, nome: 'A', cnpj: CNPJ_A })
  const b = await semearContaBase(db, { prefixo: P, nome: 'B', cnpj: CNPJ_B })
  const irmao = await semearGrupo(db, a.contaId, { prefixo: P, nome: 'A irmao', cnpj: CNPJ_IRMAO })
  const [cd] = await linhas(sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo, cnpj_grupo_id)
    values (${P + ' CD'}, 'C', 'R', ${a.grupoId}, 'cd', null) returning id`)
  semente.contas = [a.contaId, b.contaId]
  Object.assign(semente, {
    grupoA: a.grupoId, lojaA: a.lojaId, lojaB: b.lojaId, irmaoGrupo: irmao.grupoId, irmaoLoja: irmao.lojaId, cd: cd.id as string,
    modeloA: await modeloDa(a.contaId, 'A'), modeloB: await modeloDa(b.contaId, 'B'),
  })
  semente.socioA = { id: await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true }), papel: 'admin_socio', lojaId: null, gruposAcesso: [a.grupoId], contaId: a.contaId, grupoLiberado: null }
  semente.socioB = { id: await semearUsuario(db, b, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true }), papel: 'admin_socio', lojaId: null, gruposAcesso: [b.grupoId], contaId: b.contaId, grupoLiberado: null }
})

after(async () => {
  const daSemente = sql`(select id from motos where chassi like ${P + '%'})`
  for (const t of ['historico_estoque', 'motos_fiscal']) await db.execute(sql`delete from ${sql.raw(t)} where moto_id in ${daSemente}`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await db.execute(sql`delete from modelos where modelo like ${P + '%'}`)
  for (const grupo of [semente.grupoA, semente.irmaoGrupo]) await db.execute(sql`delete from precificacao where grupo_id = ${grupo}`)
  await apagarContasSemeadas(db, { contaIds: semente.contas, prefixo: P })
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

type Entrada = typeof import('@/app/(dashboard)/entrada/actions')
const entrada = () => import('@/app/(dashboard)/entrada/actions') as Promise<Entrada>

const NF = '4674'
const emitente = { cnpj: '12345678000199', nome: 'Fabrica ' + P, nfNumero: NF, nfChave: '9'.repeat(44) }
const ficha = { codigo: 'GIGA', descricao: 'GIGA MOTO CHEFE', ncm: '87116000', cest: '2600100', cfopEntrada: '5405', unidade: 'UN', origem: '4', cstIcmsEntrada: '60', cstPis: '01', cstCofins: '01', classTribIbsCbs: '', tpPint: '', valorUnitario: '6400.00' }

// Moto de XML: traz o campo do destinatário da nota (é ele que o lote confere; a ficha não entra na conferência).
const motoDeXml = (chassi: string, destinatarioCnpj: string, modeloId = semente.modeloA) =>
  ({ chassi, cor: 'CINZA', motor: '', modeloId, precoCompra: '6400', notaFiscal: NF, destinatarioCnpj })
const fiscalDe = (chassi: string) => ({ chassi, emitente, ficha })

async function lote(motos: object[], p: { lojaId?: string; fiscais?: object[] } = {}) {
  const { registrarEntradaLote } = await entrada()
  return registrarEntradaLote({
    lojaId: p.lojaId ?? semente.lojaA,
    motos,
    fiscais: p.fiscais ?? (motos as { chassi: string }[]).map(m => fiscalDe(m.chassi)),
  } as Parameters<Entrada['registrarEntradaLote']>[0])
}

/** A frase aprovada da moto de nota emitida para CNPJ de fora do grupo (#674, seção 4 da caixa). */
const fraseFora = (chassi: string, cnpj: string) => {
  const f = cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  return `${chassi}: nota emitida para o CNPJ ${f}, que não é de loja deste grupo. Só entra moto de nota emitida para o CNPJ de uma loja do grupo. Se a compra foi de outro grupo da Rede, dê a entrada lá e transfira a moto para cá.`
}
const fraseSemCnpj = (chassi: string) =>
  `${chassi}: a nota não traz o CNPJ do destinatário. Só entra moto de nota emitida para o CNPJ de uma loja do grupo.`

/** Moto gravada, com o chassi e a loja. */
const motosGravadas = (chassis: string[]) => linhas(sql`
  select m.chassi, m.loja_id from motos m where m.chassi in (${sql.join(chassis.map(c => sql`${c}`), sql`, `)}) order by m.chassi`)

test('admin_socio da Conta B com destinatário de CNPJ da Conta A: o lote recusa a moto com a frase, e nada entra', async () => {
  usuarioDaSessao = semente.socioB
  const r = await lote([motoDeXml(P + 'L1', CNPJ_A, semente.modeloB)], { lojaId: semente.lojaB })
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${fraseFora(P + 'L1', CNPJ_A)}` })
  assert.deepEqual(await motosGravadas([P + 'L1']), [])
})

test('destinatário de outro grupo da mesma Conta: o lote recusa a moto com a frase, e nada entra', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([motoDeXml(P + 'L2', CNPJ_IRMAO)])
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${fraseFora(P + 'L2', CNPJ_IRMAO)}` })
  assert.deepEqual(await motosGravadas([P + 'L2']), [])
})

test('moto de XML com destinatário vazio e ficha da nota: o lote recusa com a frase sem CNPJ, e nada entra', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([motoDeXml(P + 'L3', '')])
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${fraseSemCnpj(P + 'L3')}` })
  assert.deepEqual(await motosGravadas([P + 'L3']), [])
})

test('lote com uma moto do grupo e uma de outro grupo: a do grupo grava e a de fora sai nos erros', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([motoDeXml(P + 'L4A', CNPJ_A), motoDeXml(P + 'L4B', CNPJ_IRMAO)])
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\)\. Erros:\n/)
  assert.ok(r.success?.includes(fraseFora(P + 'L4B', CNPJ_IRMAO)), r.success)
  assert.ok(r.success?.includes('\nFicha fiscal da nota de entrada gravada para 1 moto(s).'), r.success)
  assert.deepEqual(await motosGravadas([P + 'L4A', P + 'L4B']), [{ chassi: P + 'L4A', loja_id: semente.lojaA }])
})

test('moto de XML com destinatário do CNPJ do grupo da loja entra como antes', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([motoDeXml(P + 'L5', CNPJ_A)])
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.deepEqual(await motosGravadas([P + 'L5']), [{ chassi: P + 'L5', loja_id: semente.lojaA }])
})

test('planilha, sem destinatário e sem ficha da nota: a moto entra como antes', async () => {
  usuarioDaSessao = semente.socioA
  const planilha = { chassi: P + 'L6', cor: 'CINZA', motor: '', modeloId: semente.modeloA, precoCompra: '6400', notaFiscal: NF, destinatarioCnpj: undefined }
  const r = await lote([planilha], { fiscais: [] })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.deepEqual(await motosGravadas([P + 'L6']), [{ chassi: P + 'L6', loja_id: semente.lojaA }])
})

test('planilha com a ficha do XML e sem destinatário: a moto entra como antes', async () => {
  usuarioDaSessao = semente.socioA
  const planilha = { chassi: P + 'L10', cor: 'CINZA', motor: '', modeloId: semente.modeloA, precoCompra: '6400', notaFiscal: NF }
  const r = await lote([planilha])
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.deepEqual(await motosGravadas([P + 'L10']), [{ chassi: P + 'L10', loja_id: semente.lojaA }])
})

test('chassi que já é moto da Conta com destinatário de fora: mantém a frase de hoje, não a da nota', async () => {
  usuarioDaSessao = semente.socioA
  await lote([motoDeXml(P + 'L7', CNPJ_A)])
  const r = await lote([{ ...motoDeXml(P + 'L7', CNPJ_IRMAO), emitenteCnpj: emitente.cnpj }])
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${P}L7: chassi já existe no sistema` })
})

test('moto de XML na loja CD com destinatário do CNPJ do grupo entra como antes', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([motoDeXml(P + 'L8', CNPJ_A)], { lojaId: semente.cd })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.deepEqual(await motosGravadas([P + 'L8']), [{ chassi: P + 'L8', loja_id: semente.cd }])
})

test('Conta B com a loja da Conta A e destinatário da Conta A: mesma resposta da loja inexistente, e nada grava', async () => {
  usuarioDaSessao = semente.socioB
  const inexistente = '00000000-0000-0000-0000-000000000000'
  const naContaA = await lote([motoDeXml(P + 'L9', CNPJ_A)], { lojaId: semente.lojaA })
  const semLoja = await lote([motoDeXml(P + 'L9', CNPJ_A)], { lojaId: inexistente })
  assert.ok(naContaA.error)
  assert.deepEqual(naContaA, semLoja)
  assert.deepEqual(await motosGravadas([P + 'L9']), [])
})

test('leitura dos CNPJs do grupo não traz os de outra Conta', async () => {
  const { cnpjsDoGrupo } = await import('@/lib/grupo')
  assert.deepEqual(await cnpjsDoGrupo(semente.socioB.contaId as string, semente.grupoA), [])
})

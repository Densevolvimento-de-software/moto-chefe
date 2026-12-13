// Teste de banco: Postgres descartável. Entrada do lote (XML/planilha) confere o destinatário da nota (#674):
// moto de XML só entra se a nota foi emitida para um CNPJ de loja do grupo da loja de destino. A action é
// chamada direto, como faria quem abre o DevTools; sessão e next/cache são a fronteira de fora (mockados).
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, cnpjDoId, cnpjEntradaGravado, cnpjIdDoGrupo, semearContaBase, semearGrupo, semearSegundoCnpj, semearUsuario } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { CHAVE_MOVER_MOTO_OUTRO_CNPJ } from '@/lib/liberacao-gradual-lista'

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

let soltarTrava: (() => Promise<void>) | undefined

const CNPJ_A = cnpjDeTeste()
const CNPJ_B = cnpjDeTeste()
const CNPJ_IRMAO = cnpjDeTeste()
const CNPJ_D1 = cnpjDeTeste()
const semente = {
  contas: [] as string[], grupoA: '', lojaA: '', lojaB: '', irmaoGrupo: '', irmaoLoja: '', cd: '',
  modeloA: '', modeloB: '', socioA: {} as Record<string, unknown>, socioB: {} as Record<string, unknown>,
  // Grupo D tem 2 CNPJs: 1º (cnpjIdD1) do cadastro e 2º (cnpjIdD2 / cnpjD2) semeado depois.
  grupoD: '', lojaD: '', cdD: '', modeloD: '', socioD: {} as Record<string, unknown>,
  cnpjIdA: '', cnpjIdB: '', cnpjIdIrmao: '', cnpjIdD1: '', cnpjIdD2: '', cnpjD2: '',
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows

const modeloDa = async (contaId: string, rotulo: string) =>
  (await linhas(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max, conta_id)
    values ('M', ${P + ' ' + rotulo}, 'autopropelido', '1000', 'hub', '32', ${contaId}) returning id`))[0].id as string

before(async () => {
  ;({ db } = await import('@/lib/db'))
  soltarTrava = await travarChaveDeTeste()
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
  semente.cnpjIdA = await cnpjIdDoGrupo(db, a.grupoId)
  semente.cnpjIdB = await cnpjIdDoGrupo(db, b.grupoId)
  semente.cnpjIdIrmao = await cnpjIdDoGrupo(db, irmao.grupoId)

  // Grupo D com 2 CNPJs, em Conta própria (semearContaBase cria a Conta; não é a A). O 2º entra por insert direto: o espelho da 0227 não aceita update em grupos.
  const d = await semearContaBase(db, { prefixo: P, nome: 'D', cnpj: CNPJ_D1 })
  const cnpjIdD1 = await cnpjIdDoGrupo(db, d.grupoId)
  semente.cnpjIdD1 = cnpjIdD1
  semente.cnpjIdD2 = await semearSegundoCnpj(db, d.grupoId)
  semente.cnpjD2 = await cnpjDoId(db, semente.cnpjIdD2)
  await db.execute(sql`update lojas set cnpj_grupo_id = ${cnpjIdD1} where id = ${d.lojaId}`)
  const [cdD] = await linhas(sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo, cnpj_grupo_id)
    values (${P + ' CD D'}, 'C', 'R', ${d.grupoId}, 'cd', null) returning id`)
  semente.contas.push(d.contaId)
  Object.assign(semente, { grupoD: d.grupoId, lojaD: d.lojaId, cdD: cdD.id as string, modeloD: await modeloDa(d.contaId, 'D') })
  semente.socioD = { id: await semearUsuario(db, d, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true }), papel: 'admin_socio', lojaId: null, gruposAcesso: [d.grupoId], contaId: d.contaId, grupoLiberado: null }
})

after(async () => {
  await soltarTrava?.()
  const daSemente = sql`(select id from motos where chassi like ${P + '%'})`
  for (const t of ['historico_estoque', 'motos_fiscal']) await db.execute(sql`delete from ${sql.raw(t)} where moto_id in ${daSemente}`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await db.execute(sql`delete from modelos where modelo like ${P + '%'}`)
  for (const grupo of [semente.grupoA, semente.irmaoGrupo, semente.grupoD]) await db.execute(sql`delete from precificacao where grupo_id = ${grupo}`)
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

async function lote(motos: object[], p: { lojaId?: string; fiscais?: object[]; cnpjComprador?: string } = {}) {
  const { registrarEntradaLote } = await entrada()
  return registrarEntradaLote({
    lojaId: p.lojaId ?? semente.lojaA,
    motos,
    fiscais: p.fiscais ?? (motos as { chassi: string }[]).map(m => fiscalDe(m.chassi)),
    cnpjComprador: p.cnpjComprador,
  } as Parameters<Entrada['registrarEntradaLote']>[0])
}

/** Moto de planilha: sem o campo do destinatário, então não é de XML. */
const planilhaDe = (chassi: string, modeloId = semente.modeloA) =>
  ({ chassi, cor: 'CINZA', motor: '', modeloId, precoCompra: '6400', notaFiscal: NF })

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

test('moto de XML com destinatário do CNPJ do grupo da loja entra como antes, com o único CNPJ do grupo como de entrada', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([motoDeXml(P + 'L5', CNPJ_A)])
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.deepEqual(await motosGravadas([P + 'L5']), [{ chassi: P + 'L5', loja_id: semente.lojaA }])
  assert.equal(await cnpjEntradaGravado(db, P + 'L5'), CNPJ_A)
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

const FRASE_ESCOLHER = 'Escolha o CNPJ comprador.'
const FRASE_NAO_ENCONTRADO = 'CNPJ não encontrado neste grupo.'

test('grupo com 2 CNPJs: moto de XML do 2º CNPJ grava esse CNPJ como de entrada', async () => {
  usuarioDaSessao = semente.socioD
  const r = await lote([motoDeXml(P + 'D1', semente.cnpjD2, semente.modeloD)], { lojaId: semente.lojaD })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.equal(await cnpjEntradaGravado(db, P + 'D1'), semente.cnpjD2)
})

test('grupo com 2 CNPJs: planilha com o comprador do 2º CNPJ grava esse CNPJ como de entrada', async () => {
  usuarioDaSessao = semente.socioD
  const r = await lote([planilhaDe(P + 'D5', semente.modeloD)], { lojaId: semente.lojaD, fiscais: [], cnpjComprador: semente.cnpjIdD2 })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.equal(await cnpjEntradaGravado(db, P + 'D5'), semente.cnpjD2)
})

test('grupo com 2 CNPJs: planilha sem comprador recusa o lote com a frase de escolher, e nenhuma moto entra', async () => {
  usuarioDaSessao = semente.socioD
  const r = await lote([planilhaDe(P + 'D7A', semente.modeloD), planilhaDe(P + 'D7B', semente.modeloD)], { lojaId: semente.lojaD, fiscais: [] })
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${FRASE_ESCOLHER}` })
  assert.deepEqual(await motosGravadas([P + 'D7A', P + 'D7B']), [])
})

test('grupo com 2 CNPJs: planilha com comprador vazio recebe a frase de escolher, e nada entra', async () => {
  usuarioDaSessao = semente.socioD
  const r = await lote([planilhaDe(P + 'D7C', semente.modeloD)], { lojaId: semente.lojaD, fiscais: [], cnpjComprador: '' })
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${FRASE_ESCOLHER}` })
  assert.deepEqual(await motosGravadas([P + 'D7C']), [])
})

test('grupo com 2 CNPJs: nota com planilha e comprador vazio, pela action da nota, recusa com a frase de escolher, e nada grava', async () => {
  usuarioDaSessao = semente.socioD
  const { registrarEntradaNota } = await entrada()
  const r = await registrarEntradaNota({
    lojaId: semente.lojaD,
    nota: { chaveAcesso: '6'.repeat(44), numero: NF, fornecedorCnpj: emitente.cnpj },
    motos: [planilhaDe(P + 'D7N', semente.modeloD)],
    pecas: [],
    cnpjComprador: '',
  } as Parameters<Entrada['registrarEntradaNota']>[0])
  assert.deepEqual(r, { error: `Nada foi gravado. Corrija:\n${FRASE_ESCOLHER}` })
  assert.deepEqual(await motosGravadas([P + 'D7N']), [])
})

test('comprador de outro grupo da mesma Conta recusa a planilha com a frase de CNPJ não encontrado, e nada entra', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([planilhaDe(P + 'C9')], { fiscais: [], cnpjComprador: semente.cnpjIdIrmao })
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${FRASE_NAO_ENCONTRADO}` })
  assert.deepEqual(await motosGravadas([P + 'C9']), [])
})

test('Conta B com comprador da Conta A recebe a mesma recusa de comprador inexistente, e nada entra', async () => {
  usuarioDaSessao = semente.socioB
  const daContaA = await lote([planilhaDe(P + 'C10', semente.modeloB)], { lojaId: semente.lojaB, fiscais: [], cnpjComprador: semente.cnpjIdA })
  const inexistente = await lote([planilhaDe(P + 'C10', semente.modeloB)], { lojaId: semente.lojaB, fiscais: [], cnpjComprador: '00000000-0000-0000-0000-000000000000' })
  assert.deepEqual(daContaA, { error: `Nenhuma moto inserida. Erros:\n${FRASE_NAO_ENCONTRADO}` })
  assert.deepEqual(daContaA, inexistente)
  assert.deepEqual(await motosGravadas([P + 'C10']), [])
})

test('grupo com 1 CNPJ: comprador de outra Conta recusa a planilha com a frase de CNPJ não encontrado', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([planilhaDe(P + 'C12')], { fiscais: [], cnpjComprador: semente.cnpjIdB })
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${FRASE_NAO_ENCONTRADO}` })
  assert.deepEqual(await motosGravadas([P + 'C12']), [])
})

test('grupo com 1 CNPJ: comprador que é o único do grupo grava a planilha com esse CNPJ', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([planilhaDe(P + 'C12U')], { fiscais: [], cnpjComprador: semente.cnpjIdA })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.equal(await cnpjEntradaGravado(db, P + 'C12U'), CNPJ_A)
})

test('CD de grupo com 2 CNPJs: moto de XML do 2º CNPJ grava esse CNPJ como de entrada', async () => {
  usuarioDaSessao = semente.socioD
  const r = await lote([motoDeXml(P + 'D15', semente.cnpjD2, semente.modeloD)], { lojaId: semente.cdD })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.deepEqual(await motosGravadas([P + 'D15']), [{ chassi: P + 'D15', loja_id: semente.cdD }])
  assert.equal(await cnpjEntradaGravado(db, P + 'D15'), semente.cnpjD2)
})

test('CD de grupo com 2 CNPJs: planilha sem comprador recusa com a frase de escolher', async () => {
  usuarioDaSessao = semente.socioD
  const r = await lote([planilhaDe(P + 'D16', semente.modeloD)], { lojaId: semente.cdD, fiscais: [] })
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${FRASE_ESCOLHER}` })
  assert.deepEqual(await motosGravadas([P + 'D16']), [])
})

test('CD de grupo com 1 CNPJ: planilha sem comprador grava com o único CNPJ do grupo', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([planilhaDe(P + 'C16A')], { lojaId: semente.cd, fiscais: [] })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.equal(await cnpjEntradaGravado(db, P + 'C16A'), CNPJ_A)
})

test('grupo com 1 CNPJ: planilha sem comprador grava com o único CNPJ do grupo', async () => {
  usuarioDaSessao = semente.socioA
  const r = await lote([planilhaDe(P + 'C2P')], { fiscais: [] })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.equal(await cnpjEntradaGravado(db, P + 'C2P'), CNPJ_A)
})

/** Entrada manual: a action recebe só os campos de moto (chassi, cor, motor) e o comprador. */
async function manual(motos: object[], p: { lojaId?: string; modeloId?: string; cnpjComprador?: string; nf?: string } = {}) {
  const { registrarEntrada } = await entrada()
  return registrarEntrada({
    notaFiscal: p.nf ?? NF, modeloId: p.modeloId ?? semente.modeloA, precoCompra: '6400', lojaId: p.lojaId ?? semente.lojaA,
    motos, cnpjComprador: p.cnpjComprador,
  } as Parameters<Entrada['registrarEntrada']>[0])
}

test('grupo com 1 CNPJ: entrada manual sem comprador grava com o único CNPJ do grupo', async () => {
  usuarioDaSessao = semente.socioA
  const r = await manual([{ chassi: P + 'M1', cor: 'CINZA', motor: '' }])
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.equal(await cnpjEntradaGravado(db, P + 'M1'), CNPJ_A)
})

test('grupo com 2 CNPJs: entrada manual com o comprador do 2º CNPJ grava esse CNPJ como de entrada', async () => {
  usuarioDaSessao = semente.socioD
  const r = await manual([{ chassi: P + 'M2', cor: 'CINZA', motor: '' }], { lojaId: semente.lojaD, modeloId: semente.modeloD, cnpjComprador: semente.cnpjIdD2 })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.equal(await cnpjEntradaGravado(db, P + 'M2'), semente.cnpjD2)
})

test('grupo com 2 CNPJs: entrada manual sem comprador recusa com a frase de escolher, e nada grava', async () => {
  usuarioDaSessao = semente.socioD
  const r = await manual([{ chassi: P + 'M3', cor: 'CINZA', motor: '' }], { lojaId: semente.lojaD, modeloId: semente.modeloD })
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${FRASE_ESCOLHER}` })
  assert.deepEqual(await motosGravadas([P + 'M3']), [])
})

test('entrada manual de 1 CNPJ: campos forjados no payload (loja, grupo, CNPJ, status) dão o mesmo resultado de antes (guarda)', async () => {
  usuarioDaSessao = semente.socioA
  const forjada = {
    chassi: P + 'M4', cor: 'CINZA', motor: '', status: 'vendida', lojaId: semente.irmaoLoja, grupoEntradaId: semente.irmaoGrupo,
    cnpjEntradaId: semente.cnpjIdIrmao, destinatarioCnpj: CNPJ_IRMAO, emitenteCnpj: emitente.cnpj,
  }
  const r = await manual([forjada], { cnpjComprador: semente.cnpjIdA })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.equal(await cnpjEntradaGravado(db, P + 'M4'), CNPJ_A)
  assert.deepEqual(await motosGravadas([P + 'M4']), [{ chassi: P + 'M4', loja_id: semente.lojaA }])
  assert.deepEqual(await linhas(sql`select status from motos where chassi = ${P + 'M4'}`), [{ status: 'caixa' }])
})

test('grupo com 2 CNPJs: entrada manual com destinatário e emitente do 2º CNPJ no payload grava no CNPJ do comprador (1º)', async () => {
  usuarioDaSessao = semente.socioD
  const forjada = { chassi: P + 'C18A', cor: 'CINZA', motor: '', destinatarioCnpj: semente.cnpjD2, emitenteCnpj: semente.cnpjD2 }
  const r = await manual([forjada], { lojaId: semente.lojaD, modeloId: semente.modeloD, cnpjComprador: semente.cnpjIdD1 })
  assert.match(r.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.equal(await cnpjEntradaGravado(db, P + 'C18A'), CNPJ_D1)
})

test('entrada manual com NF de outro CNPJ e emitente do CNPJ atual da moto no payload, liberação de mover ligada: a moto existente não se move', async () => {
  usuarioDaSessao = semente.socioA
  const { gravarLoteDeEntrada } = await import('@/lib/entrada-motos')
  await gravarLoteDeEntrada(db, { lojaId: semente.irmaoLoja, usuarioId: semente.socioA.id as string, motos: [planilhaDe(P + 'M5')], fiscais: [] })
  await ligarLiberacao(db, CHAVE_MOVER_MOTO_OUTRO_CNPJ, 'todos')
  try {
    const forjada = { chassi: P + 'M5', cor: 'CINZA', motor: '', destinatarioCnpj: CNPJ_A, emitenteCnpj: CNPJ_IRMAO }
    const r = await manual([forjada], { nf: '1111', cnpjComprador: semente.cnpjIdA })
    assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${P + 'M5'}: chassi já existe no sistema` })
  } finally {
    await desligarLiberacao(db, CHAVE_MOVER_MOTO_OUTRO_CNPJ)
  }
  assert.deepEqual(
    await linhas(sql`select m.loja_id, c.cnpj from motos m join cnpjs_grupo c on c.id = m.cnpj_entrada_id where m.chassi = ${P + 'M5'}`),
    [{ loja_id: semente.irmaoLoja, cnpj: CNPJ_IRMAO }],
  )
})

test('grupo com 2 CNPJs: moto de XML de fora, chassi já cadastrado e liberação de mover desligada: a frase é a de chassi já existe, não a do banco', async () => {
  usuarioDaSessao = semente.socioD
  await desligarLiberacao(db, CHAVE_MOVER_MOTO_OUTRO_CNPJ)
  const primeira = await lote([motoDeXml(P + 'N3A', CNPJ_D1, semente.modeloD)], { lojaId: semente.lojaD })
  assert.match(primeira.success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  const r = await lote([motoDeXml(P + 'N3A', CNPJ_IRMAO, semente.modeloD)], { lojaId: semente.lojaD })
  assert.deepEqual(r, { error: `Nenhuma moto inserida. Erros:\n${P}N3A: chassi já existe no sistema` })
  assert.equal(await cnpjEntradaGravado(db, P + 'N3A'), CNPJ_D1)
})


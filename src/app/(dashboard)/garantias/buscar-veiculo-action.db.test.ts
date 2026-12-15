// Teste de banco: Postgres descartável. Garantia (#630): a moto de garantia grava o CNPJ de entrada da loja
// que a recebe, sem perguntar comprador. No CD (sem CNPJ) o cadastro é recusado (#631). A action é chamada
// direto, como faria quem abre o DevTools; a sessão é a fronteira de fora (mockada).
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, cnpjEntradaGravado, idDoInsert, semearContaBase, semearDoisCnpjs, semearUsuario } from '@/test/semear-conta'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'GAR630'
let usuarioDaSessao: Record<string, unknown> = {}

type Db = typeof import('@/lib/db')
let db: Db['db']
let garantia: typeof import('./buscar-veiculo-action')
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuarioDaSessao } }),
]

const CNPJ_UM = cnpjDeTeste()
const CNPJ_OUTRA = cnpjDeTeste()
const semente = {
  contas: [] as string[],
  dois: null as null | Awaited<ReturnType<typeof semearDoisCnpjs>>,
  um: null as null | Awaited<ReturnType<typeof semearContaBase>>,
  outra: null as null | Awaited<ReturnType<typeof semearContaBase>>,
  modeloDois: '', modeloUm: '', cdUm: '',
  auxLojaB: '', socioDois: '', socioUm: '', socioOutra: '',
}

const modeloDa = (contaId: string, rotulo: string) =>
  idDoInsert(db, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max, conta_id)
    values ('M', ${P + ' ' + rotulo}, 'autopropelido', '1000', 'hub', '32', ${contaId}) returning id`)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  garantia = await import('./buscar-veiculo-action')
  const dois = await semearDoisCnpjs(db, { prefixo: P, nome: 'DOIS' })
  const um = await semearContaBase(db, { prefixo: P, nome: 'UM', cnpj: CNPJ_UM })
  const outra = await semearContaBase(db, { prefixo: P, nome: 'OUTRA', cnpj: CNPJ_OUTRA })
  semente.contas = [dois.contaId, um.contaId, outra.contaId]
  semente.dois = dois
  semente.um = um
  semente.outra = outra
  semente.modeloDois = await modeloDa(dois.contaId, 'DOIS')
  semente.modeloUm = await modeloDa(um.contaId, 'UM')
  semente.cdUm = await idDoInsert(db, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo, cnpj_grupo_id)
    values (${P + ' CD UM'}, 'C', 'R', ${um.grupoId}, 'cd', null) returning id`)
  // aux_adm da loja do 2º CNPJ: o lojaId da base muda só para este usuário.
  semente.auxLojaB = await semearUsuario(db, { ...dois, lojaId: dois.lojaBId }, { papel: 'aux_adm', rotulo: 'auxB' })
  semente.socioDois = await semearUsuario(db, dois, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  semente.socioUm = await semearUsuario(db, um, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  semente.socioOutra = await semearUsuario(db, outra, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
})

after(async () => {
  const daSemente = sql`(select id from motos where chassi like ${P + '%'})`
  await db.execute(sql`delete from historico_estoque where moto_id in ${daSemente}`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await db.execute(sql`delete from modelos where modelo like ${P + '%'}`)
  await apagarContasSemeadas(db, { contaIds: semente.contas, prefixo: P })
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const sessao = (id: string, papel: string, contaId: string, lojaId: string | null, gruposAcesso: string[] | null) =>
  ({ id, papel, lojaId, gruposAcesso, contaId, grupoLiberado: null })

const entradaDeGarantia = (chassi: string, modeloId: string, lojaId: string) =>
  ({ chassi, modeloId, cor: 'preta', lojaId, notaFiscalEntrada: '9001' })

/** Mensagem do erro que a action devolve; `null` se não deu erro. */
async function erroDe(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (e) {
    return (e as Error).message
  }
}

const contaDeMotos = async (chassi: string) =>
  (await db.execute(sql`select count(*)::int as n from motos where chassi = ${chassi}`) as unknown as { rows: { n: number }[] }).rows[0].n

test('aux_adm da loja do 2º CNPJ: a garantia grava esse CNPJ como de entrada, sem pedir comprador', async () => {
  const dois = semente.dois!
  usuarioDaSessao = sessao(semente.auxLojaB, 'aux_adm', dois.contaId, dois.lojaBId, null)
  const r = await garantia.cadastrarVeiculoGarantiaAction(entradaDeGarantia(P + 'G1', semente.modeloDois, dois.lojaBId))
  assert.equal(r.ok && r.dados.lojaId, dois.lojaBId)
  assert.equal(await cnpjEntradaGravado(db, P + 'G1'), dois.cnpjB)
})

test('admin_socio escolhe a loja do 2º CNPJ no formulário: a garantia grava esse CNPJ como de entrada', async () => {
  const dois = semente.dois!
  usuarioDaSessao = sessao(semente.socioDois, 'admin_socio', dois.contaId, null, [dois.grupoId])
  assert.equal((await garantia.cadastrarVeiculoGarantiaAction(entradaDeGarantia(P + 'G2', semente.modeloDois, dois.lojaBId))).ok, true)
  assert.equal(await cnpjEntradaGravado(db, P + 'G2'), dois.cnpjB)
})

test('grupo com 1 CNPJ: a garantia grava o único CNPJ do grupo, como antes (guarda)', async () => {
  const um = semente.um!
  usuarioDaSessao = sessao(semente.socioUm, 'admin_socio', um.contaId, null, [um.grupoId])
  assert.equal((await garantia.cadastrarVeiculoGarantiaAction(entradaDeGarantia(P + 'G3', semente.modeloUm, um.lojaId))).ok, true)
  assert.equal(await cnpjEntradaGravado(db, P + 'G3'), CNPJ_UM)
})

test('loja CD em grupo de 1 CNPJ: o cadastro recusa com a frase do CD e nenhuma moto é gravada (#631)', async () => {
  const um = semente.um!
  usuarioDaSessao = sessao(semente.socioUm, 'admin_socio', um.contaId, null, [um.grupoId])
  assert.deepEqual(await garantia.cadastrarVeiculoGarantiaAction(entradaDeGarantia(P + 'G4', semente.modeloUm, semente.cdUm)), { ok: false, erro: FRASE_CD_SO_MOTO })
  assert.equal(await contaDeMotos(P + 'G4'), 0)
})

test('Conta B com a loja da Conta A: a mesma frase da loja inexistente, e nada grava', async () => {
  const dois = semente.dois!
  const outra = semente.outra!
  usuarioDaSessao = sessao(semente.socioOutra, 'admin_socio', outra.contaId, null, [outra.grupoId])
  const daContaA = await erroDe(garantia.cadastrarVeiculoGarantiaAction(entradaDeGarantia(P + 'G5', semente.modeloDois, dois.lojaId)))
  const inexistente = await erroDe(garantia.cadastrarVeiculoGarantiaAction(entradaDeGarantia(P + 'G5', semente.modeloDois, '00000000-0000-0000-0000-000000000000')))
  assert.equal(daContaA, 'Sem permissão para esta loja')
  assert.equal(daContaA, inexistente)
  assert.equal(await contaDeMotos(P + 'G5'), 0)
})

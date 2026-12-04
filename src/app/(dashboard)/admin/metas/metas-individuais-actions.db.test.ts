// Teste de banco: as actions das metas individuais (#442), chamadas como o navegador faria. Quem define: admin_socio
// e admin_geral; o vendedor lê só a própria meta; aux_adm não lê nem grava. Opção do grupo desligada não grava nem
// mostra meta. Conta de fora e id inexistente recebem a mesma frase. Fronteira mockada: quem está logado (cliente
// do Supabase), o cookie do grupo ativo e next/cache.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearGrupo, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { semearVendaMoto } from '@/test/semear-alvos-conciliacao'
import { formatarMes } from '@/lib/fechamento'
import { somarMeses } from '@/lib/mes-ano'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let logadoComo: string | null = null
// Cookie grupoAtivo que o navegador manda: o teste põe o grupo que quer escolher; afterEach zera.
let cookieGrupo: string | null = null
mock.module('@/lib/supabase/server', { namedExports: {
  createClient: async () => ({ auth: { getClaims: async () => ({
    data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null,
  }) } }),
} })
mock.module('next/cache', { namedExports: { revalidatePath: () => {}, revalidateTag: () => {} } })
mock.module('next/headers', { namedExports: {
  cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
  headers: async () => new Headers(),
} })

type Actions = typeof import('./metas-individuais-actions')
let actions: Actions
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('./metas-individuais-actions')
  const { hojeEmBrasilia } = await import('@/lib/meta-vendas')
  const { ano, mes } = hojeEmBrasilia()
  MES = { ano, mes }
})
afterEach(() => { cookieGrupo = null })
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

const sufixo = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
// Mês corrente de Brasília, lido no início da suíte: a action só grava o mês de hoje (r2 D8).
let MES = { ano: 0, mes: 0 }

async function semearPar() {
  const a = await semearContaBase(db, { prefixo: 'MTA', nome: sufixo(), cnpj: cnpj() })
  const b = await semearContaBase(db, { prefixo: 'MTA', nome: sufixo(), cnpj: cnpj() })
  const admin = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: `adm-${sufixo()}`, comConta: true })
  const vendedor = await semearUsuario(db, a, { papel: 'vendedor', rotulo: `vend-${sufixo()}`, comConta: true })
  const outroVendedor = await semearUsuario(db, a, { papel: 'vendedor', rotulo: `outro-${sufixo()}`, comConta: true })
  const adminDeFora = await semearUsuario(db, b, { papel: 'admin_socio', rotulo: `fora-${sufixo()}`, comConta: true })
  const vendedorDeFora = await semearUsuario(db, b, { papel: 'vendedor', rotulo: `vfora-${sufixo()}`, comConta: true })
  return { a, b, admin, vendedor, outroVendedor, adminDeFora, vendedorDeFora }
}

/** Liga a opção do grupo pelo SQL (a tela de ligar é do #441; aqui só importa o estado). */
const ligar = (grupoId: string, ligada = true) =>
  db.execute(sql`update grupos set metas_individuais_ligadas = ${ligada} where id = ${grupoId}`)

const metaNoBanco = async (grupoId: string, usuarioId: string, periodo = MES) => {
  const linhas = await execRows(sql`select valor_meta::numeric as valor from metas_individuais
    where grupo_id = ${grupoId} and usuario_id = ${usuarioId} and ano = ${periodo.ano} and mes = ${periodo.mes}`)
  return linhas.length === 0 ? null : Number((linhas[0] as { valor: string }).valor)
}

test('admin_socio com a opção ligada grava a meta de vendedor do grupo; a leitura devolve o valor', async () => {
  const { a, admin, vendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 }), { ok: true, dados: undefined })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), 15000)
  const lida = await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes)
  assert.equal(lida.ok && lida.dados.ligada, true)
  assert.equal(lida.ok && lida.dados.linhas.find(l => l.usuarioId === vendedor)?.meta, 15000)
})

test('aux_adm, vendedor e mecânico não gravam: "Sem permissão", nada no banco', async () => {
  const { a, vendedor } = await semearPar()
  await ligar(a.grupoId)
  for (const papel of ['aux_adm', 'vendedor', 'mecanico']) {
    logadoComo = await semearUsuario(db, a, { papel, rotulo: `${papel}-${sufixo()}`, comConta: true })
    assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 }), { ok: false, erro: 'Sem permissão' }, papel)
  }
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
})

test('sem login: a ação redireciona para o login, e nada é gravado', async () => {
  const { a, vendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = null
  await assert.rejects(actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 }), /NEXT_REDIRECT/)
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
})

test('opção do grupo desligada: a gravação é recusada, e a leitura não mostra meta', async () => {
  const { a, admin, vendedor } = await semearPar()
  logadoComo = admin
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 }),
    { ok: false, erro: 'As metas individuais não estão ligadas para este grupo' })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
  assert.deepEqual(await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes), { ok: true, dados: { ligada: false, linhas: [] } })
})

test('conta de fora, id inexistente e id que não é uuid recebem a mesma frase; nada é gravado em nenhuma Conta', async () => {
  const { a, b, admin, vendedorDeFora } = await semearPar()
  await ligar(a.grupoId)
  await ligar(b.grupoId)
  logadoComo = admin
  const deFora = await actions.salvarMetaIndividualAction({ usuarioId: vendedorDeFora, ...MES, valor: 15000 })
  const inexistente = await actions.salvarMetaIndividualAction({ usuarioId: randomUUID(), ...MES, valor: 15000 })
  const naoUuid = await actions.salvarMetaIndividualAction({ usuarioId: 'x', ...MES, valor: 15000 })
  assert.deepEqual(deFora, { ok: false, erro: 'Vendedor não encontrado' })
  assert.deepEqual(inexistente, deFora)
  assert.deepEqual(naoUuid, deFora)
  assert.equal(await metaNoBanco(b.grupoId, vendedorDeFora), null)
})

test('vendedor de outro grupo da mesma Conta: "Vendedor não encontrado" e nada gravado', async () => {
  const { a, admin } = await semearPar()
  await ligar(a.grupoId)
  const outroGrupo = await semearGrupo(db, a.contaId, { prefixo: 'MTA', nome: `g2-${sufixo()}`, cnpj: cnpj() })
  const vendedorDoOutro = await semearUsuario(db, { ...a, grupoId: outroGrupo.grupoId, lojaId: outroGrupo.lojaId }, { papel: 'vendedor', rotulo: `dooutro-${sufixo()}`, comConta: true })
  logadoComo = admin
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedorDoOutro, ...MES, valor: 15000 }), { ok: false, erro: 'Vendedor não encontrado' })
  assert.equal(await metaNoBanco(outroGrupo.grupoId, vendedorDoOutro), null)
})

test('pedido forjado: grupo de outra Conta, autor e campos extras são ignorados; a linha sai no grupo da sessão', async () => {
  const { a, b, admin, vendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  const forjado = { usuarioId: vendedor, ...MES, valor: 15000, grupoId: b.grupoId, atualizadoPor: randomUUID(), contaId: b.contaId, id: randomUUID() }
  assert.deepEqual(await actions.salvarMetaIndividualAction(forjado), { ok: true, dados: undefined })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), 15000)
  const [autor] = await execRows(sql`select atualizado_por as autor from metas_individuais where grupo_id = ${a.grupoId} and usuario_id = ${vendedor}`)
  assert.equal((autor as { autor: string }).autor, admin)
  assert.equal(await metaNoBanco(b.grupoId, vendedor), null)
})

test('vendedor com a opção desligada lê vazio e sem a função; a gravação dele é "Sem permissão"', async () => {
  const { a, vendedor } = await semearPar()
  logadoComo = vendedor
  assert.deepEqual(await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes), { ok: true, dados: { ligada: false, linhas: [] } })
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 }), { ok: false, erro: 'Sem permissão' })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
})

test('gravar e apagar a meta não mexe em vendas nem em motos (estoque) da Conta', async () => {
  const { a, admin, vendedor } = await semearPar()
  await ligar(a.grupoId)
  const modeloId = await semearModelo(db, `MTA22 ${sufixo()}`)
  await semearVendaMoto(db, { lojaId: a.lojaId, usuarioId: vendedor, modeloId, em: `${MES.ano}-${String(MES.mes).padStart(2, '0')}-10 12:00:00-03` }, [], { valor: 10000 })
  const contagem = async () => (await execRows(sql`select
    (select count(*)::int from vendas where loja_id = ${a.lojaId}) as vendas,
    (select count(*)::int from motos where loja_id = ${a.lojaId}) as motos`))[0]
  const antes = await contagem()
  assert.ok((antes.vendas as number) >= 1 && (antes.motos as number) >= 1)
  logadoComo = admin
  await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 })
  await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: null })
  assert.deepEqual(await contagem(), antes)
})

test('valor vazio ou zero apaga a meta do mês; valor negativo é recusado sem gravar', async () => {
  const { a, admin, vendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 })
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 0 }), { ok: true, dados: undefined })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
  await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 })
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: -1 }),
    { ok: false, erro: 'Meta inválida: informe um valor em reais, sem negativo' })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), 15000)
})

test('leitura do admin: vendedores do grupo com meta e já vendido; nenhum de outra Conta', async () => {
  const { a, admin, vendedor, outroVendedor, vendedorDeFora } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 })
  const lida = await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes)
  assert.equal(lida.ok, true)
  if (!lida.ok) return
  const ids = lida.dados.linhas.map(l => l.usuarioId)
  assert.ok(ids.includes(vendedor) && ids.includes(outroVendedor))
  assert.ok(!ids.includes(vendedorDeFora))
  assert.equal(lida.dados.linhas.find(l => l.usuarioId === outroVendedor)?.meta, null)
})

test('vendedor lê só a própria meta, nunca a do colega', async () => {
  const { a, admin, vendedor, outroVendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  await actions.salvarMetaIndividualAction({ usuarioId: outroVendedor, ...MES, valor: 9000 })
  await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 })
  logadoComo = vendedor
  const lida = await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes)
  assert.deepEqual(lida.ok && lida.dados.linhas.map(l => [l.usuarioId, l.meta]), [[vendedor, 15000]])
})

test('aux_adm que também vende (papel extra vendedor) lê a própria meta, como na lista; não lê a do colega', async () => {
  const { a, admin, outroVendedor } = await semearPar()
  await ligar(a.grupoId)
  const auxQueVende = await semearUsuario(db, a, { papel: 'aux_adm', rotulo: `auxv-${sufixo()}`, comConta: true })
  await db.execute(sql`update usuarios set papeis_extras = array['vendedor'] where id = ${auxQueVende}`)
  logadoComo = admin
  await actions.salvarMetaIndividualAction({ usuarioId: auxQueVende, ...MES, valor: 8000 })
  await actions.salvarMetaIndividualAction({ usuarioId: outroVendedor, ...MES, valor: 9000 })
  logadoComo = auxQueVende
  const lida = await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes)
  assert.deepEqual(lida.ok && lida.dados.linhas.map(l => [l.usuarioId, l.meta]), [[auxQueVende, 8000]])
})

test('admin_rede grava só no grupo liberado; vendedor de outro grupo recebe "Vendedor não encontrado"; grupo não liberado cai no grupo da própria Conta e nada grava na B', async () => {
  const { a, b, vendedor, vendedorDeFora } = await semearPar()
  const rede = await semearContaBase(db, { prefixo: 'MTA', nome: sufixo(), cnpj: cnpj() })
  const redeUsuario = await semearUsuario(db, rede, { papel: 'admin_rede', rotulo: `rede-${sufixo()}`, comConta: true })
  const geral = await semearUsuario(db, rede, { papel: 'admin_geral', rotulo: `geral-${sufixo()}`, comConta: true })
  await ligar(a.grupoId)
  await ligar(b.grupoId)
  await db.execute(sql`insert into grupos_liberados (usuario_id, grupo_id, liberado_por) values (${redeUsuario}, ${a.grupoId}, ${geral})`)
  logadoComo = redeUsuario
  cookieGrupo = a.grupoId
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 }), { ok: true, dados: undefined })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), 15000)
  const lida = await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes)
  assert.equal(lida.ok && lida.dados.linhas.find(l => l.usuarioId === vendedor)?.meta, 15000)
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedorDeFora, ...MES, valor: 9000 }), { ok: false, erro: 'Vendedor não encontrado' })
  cookieGrupo = b.grupoId
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedorDeFora, ...MES, valor: 9000 }), { ok: false, erro: 'As metas individuais não estão ligadas para este grupo' })
  assert.equal(await metaNoBanco(b.grupoId, vendedorDeFora), null)
})

test('cookie grupoAtivo forjado com o grupo da Conta B: o admin da A grava no próprio grupo e a B fica intacta', async () => {
  const { a, b, admin, vendedor, vendedorDeFora } = await semearPar()
  await ligar(a.grupoId)
  await ligar(b.grupoId)
  logadoComo = admin
  cookieGrupo = b.grupoId
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 }), { ok: true, dados: undefined })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), 15000)
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedorDeFora, ...MES, valor: 9000 }), { ok: false, erro: 'Vendedor não encontrado' })
  assert.equal(await metaNoBanco(b.grupoId, vendedorDeFora), null)
  const lida = await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes)
  assert.ok(lida.ok && lida.dados.linhas.every(l => l.usuarioId !== vendedorDeFora))
})

test('usuário com cargo de papel base vendedor lê a própria meta, como na lista; não lê a do colega', async () => {
  const { a, admin, outroVendedor } = await semearPar()
  await ligar(a.grupoId)
  const [cargo] = await execRows(sql`insert into cargos (conta_id, nome, papel_base) values (${a.contaId}, ${`Cargo ${sufixo()}`}, 'vendedor') returning id`)
  const [comCargo] = (await execRows(sql`insert into usuarios (id, nome, email, papel, loja_id, grupos_acesso, conta_id, cargo_id)
    values (gen_random_uuid(), ${`Com cargo ${sufixo()}`}, ${`comcargo-${sufixo()}@teste.invalid`}, 'cargo', ${a.lojaId}, '{}'::uuid[], ${a.contaId}, ${(cargo as { id: string }).id})
    returning id`)) as { id: string }[]
  logadoComo = admin
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: comCargo.id, ...MES, valor: 8000 }), { ok: true, dados: undefined })
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: outroVendedor, ...MES, valor: 9000 }), { ok: true, dados: undefined })
  logadoComo = comCargo.id
  const lida = await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes)
  assert.deepEqual(lida.ok && lida.dados.linhas.map(l => [l.usuarioId, l.meta]), [[comCargo.id, 8000]])
})

test('usuário sem grupo: a leitura vem vazia com a função desligada, e a gravação diz que está desligada', async () => {
  const { a, vendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = await semearUsuario(db, a, { papel: 'vendedor', rotulo: `semgrupo-${sufixo()}`, semLoja: true, comConta: true })
  assert.deepEqual(await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes), { ok: true, dados: { ligada: false, linhas: [] } })
  logadoComo = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: `admsemgrupo-${sufixo()}`, semLoja: true, comConta: true })
  assert.deepEqual(await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 }),
    { ok: false, erro: 'As metas individuais não estão ligadas para este grupo' })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
})

test('aux_adm não lê as metas do grupo', async () => {
  const { a } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = await semearUsuario(db, a, { papel: 'aux_adm', rotulo: `auxl-${sufixo()}`, comConta: true })
  assert.deepEqual(await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes), { ok: false, erro: 'Sem permissão' })
})

test('admin de outra Conta lê só o próprio grupo: a meta gravada na Conta A não aparece para a Conta B', async () => {
  const { a, b, admin, adminDeFora, vendedor } = await semearPar()
  await ligar(a.grupoId)
  await ligar(b.grupoId)
  logadoComo = admin
  await actions.salvarMetaIndividualAction({ usuarioId: vendedor, ...MES, valor: 15000 })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), 15000)
  logadoComo = adminDeFora
  const lida = await actions.metasIndividuaisDoMesAction(MES.ano, MES.mes)
  assert.equal(lida.ok, true)
  assert.ok(lida.ok && !lida.dados.linhas.some(l => l.usuarioId === vendedor || l.meta === 15000))
})

// Lote da tela (#443): um mês inteiro numa chamada, tudo ou nada. Mesma fronteira mockada da ação de uma meta.
const metaDoMesNoBanco = async (grupoId: string, usuarioId: string, ano: number, mes: number) => {
  const linhas = await execRows(sql`select valor_meta::numeric as valor from metas_individuais
    where grupo_id = ${grupoId} and usuario_id = ${usuarioId} and ano = ${ano} and mes = ${mes}`)
  return linhas.length === 0 ? null : Number((linhas[0] as { valor: string }).valor)
}

test('lote: admin_socio grava as metas de dois vendedores numa chamada; o banco tem as duas linhas', async () => {
  const { a, admin, vendedor, outroVendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  const lote = [{ usuarioId: vendedor, valor: 15000 }, { usuarioId: outroVendedor, valor: 9000 }]
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, lote), { ok: true, dados: undefined })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), 15000)
  assert.equal(await metaNoBanco(a.grupoId, outroVendedor), 9000)
})

test('lote: valor vazio apaga só a meta daquele vendedor no mês; o colega e o mês seguinte ficam', async () => {
  const { a, admin, vendedor, outroVendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  // Mês seguinte (derivado do corrente de Brasília, não fixo) semeado direto no banco: a action só grava o mês corrente.
  const [anoSeguinte, mesSeguinte] = somarMeses(formatarMes(MES.ano, MES.mes), 1).split('-').map(Number)
  await db.execute(sql`insert into metas_individuais (grupo_id, usuario_id, ano, mes, valor_meta, atualizado_por)
    values (${a.grupoId}, ${vendedor}, ${anoSeguinte}, ${mesSeguinte}, 4000, ${admin})`)
  await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, [{ usuarioId: vendedor, valor: 15000 }, { usuarioId: outroVendedor, valor: 9000 }])
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, [{ usuarioId: vendedor, valor: '' }, { usuarioId: outroVendedor, valor: 9500 }]), { ok: true, dados: undefined })
  assert.equal(await metaDoMesNoBanco(a.grupoId, vendedor, MES.ano, MES.mes), null)
  assert.equal(await metaDoMesNoBanco(a.grupoId, outroVendedor, MES.ano, MES.mes), 9500)
  assert.equal(await metaDoMesNoBanco(a.grupoId, vendedor, anoSeguinte, mesSeguinte), 4000)
})

test('lote: uma linha de vendedor de outra Conta recusa o lote inteiro; a linha válida do mesmo lote não grava', async () => {
  const { a, admin, vendedor, vendedorDeFora } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  const lote = [{ usuarioId: vendedor, valor: 15000 }, { usuarioId: vendedorDeFora, valor: 9000 }]
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, lote), { ok: false, erro: 'Vendedor não encontrado' })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
})

test('lote: uma linha com valor inválido recusa o lote inteiro; nenhuma linha grava', async () => {
  const { a, admin, vendedor, outroVendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  const lote = [{ usuarioId: vendedor, valor: 15000 }, { usuarioId: outroVendedor, valor: -1 }]
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, lote),
    { ok: false, erro: 'Meta inválida: informe um valor em reais, sem negativo' })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
})

test('lote: aux_adm recebe "Sem permissão" e nada grava; opção desligada recusa com a frase do grupo', async () => {
  const { a, vendedor } = await semearPar()
  const aux = await semearUsuario(db, a, { papel: 'aux_adm', rotulo: `aux-${sufixo()}`, comConta: true })
  logadoComo = aux
  await ligar(a.grupoId)
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, [{ usuarioId: vendedor, valor: 15000 }]), { ok: false, erro: 'Sem permissão' })
  await ligar(a.grupoId, false)
  logadoComo = (await semearUsuario(db, a, { papel: 'admin_socio', rotulo: `adm2-${sufixo()}`, comConta: true }))
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, [{ usuarioId: vendedor, valor: 15000 }]),
    { ok: false, erro: 'As metas individuais não estão ligadas para este grupo' })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
})

test('lote: campo forjado numa linha (grupo de outra Conta) é ignorado; a linha sai no grupo da sessão', async () => {
  const { a, b, admin, vendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  const forjada = { usuarioId: vendedor, valor: 15000, grupoId: b.grupoId, atualizadoPor: randomUUID() }
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, [forjada]), { ok: true, dados: undefined })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), 15000)
  const [autor] = await execRows(sql`select atualizado_por as autor from metas_individuais where grupo_id = ${a.grupoId} and usuario_id = ${vendedor}`)
  assert.equal((autor as { autor: string }).autor, admin)
})

// Mesma decisão do menu e da página (#443 r1, B1): o item bloqueado para o usuário ou o papel extra valem igual.
test('lote: admin_socio com o item bloqueado no seu cadastro não grava: "Sem permissão", nada no banco', async () => {
  const { a, admin, vendedor } = await semearPar()
  await ligar(a.grupoId)
  await db.execute(sql`update usuarios set modulos_bloqueados = array['definir-metas-individuais']::text[] where id = ${admin}`)
  logadoComo = admin
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, [{ usuarioId: vendedor, valor: 15000 }]),
    { ok: false, erro: 'Sem permissão' })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
})

test('lote: vendedor com o papel extra admin_socio (o menu mostra o item) grava a meta do grupo', async () => {
  const { a, vendedor, outroVendedor } = await semearPar()
  await ligar(a.grupoId)
  await db.execute(sql`update usuarios set papeis_extras = array['admin_socio']::text[] where id = ${vendedor}`)
  logadoComo = vendedor
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, [{ usuarioId: outroVendedor, valor: 9000 }]),
    { ok: true, dados: undefined })
  assert.equal(await metaNoBanco(a.grupoId, outroVendedor), 9000)
})

test('lote: o mesmo vendedor duas vezes recusa o lote com "Pedido inválido"; nem a linha válida dele grava', async () => {
  const { a, admin, vendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  const lote = [{ usuarioId: vendedor, valor: 15000 }, { usuarioId: vendedor, valor: 9000 }]
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(MES.ano, MES.mes, lote), { ok: false, erro: 'Pedido inválido' })
  assert.equal(await metaNoBanco(a.grupoId, vendedor), null)
})

test('lote: um mês que não é o corrente de Brasília recusa o lote com a frase, e nada grava', async () => {
  const { a, admin, vendedor } = await semearPar()
  await ligar(a.grupoId)
  logadoComo = admin
  const anterior = MES.mes === 1 ? { ano: MES.ano - 1, mes: 12 } : { ano: MES.ano, mes: MES.mes - 1 }
  assert.deepEqual(await actions.salvarMetasIndividuaisDoMesAction(anterior.ano, anterior.mes, [{ usuarioId: vendedor, valor: 15000 }]),
    { ok: false, erro: 'Só dá para gravar a meta do mês corrente' })
  assert.equal(await metaNoBanco(a.grupoId, vendedor, anterior), null)
})

// Teste de banco: Postgres descartável. Permissão de NF de saída por vendedor (ADR-0024, #533 e #534). Cada teste diz o que prova.
// Fronteira mockada: sessão do Supabase, cabeçalhos e redirect do Next, next/cache, Supabase admin.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, semearGrupo, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { CHAVE_NF_SAIDA_VENDEDOR } from '@/lib/liberacao-gradual-lista'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

// Quem está logado: o id do usuário no token, ou vazio (sem login).
let idDaSessao = ''
const mocks = [
  mock.module('@/lib/supabase/server', { namedExports: { createClient: async () => ({ auth: {
    getClaims: async () => ({ data: idDaSessao ? { claims: { sub: idDaSessao, app_metadata: {} } } : null }),
  } }) } }),
  mock.module('next/headers', { namedExports: { headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) } }),
  mock.module('next/navigation', { namedExports: { redirect: (d: string) => { throw new Error(`redirect ${d}`) }, notFound: () => { throw new Error('notFound') } } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('@/lib/supabase/admin', { namedExports: { clienteSupabaseAdmin: () => ({ auth: { admin: {
    createUser: async () => ({ data: { user: { id: randomUUID() } }, error: null }),
    deleteUser: async () => ({ error: null }),
  } } }) } }),
]

type Db = typeof import('@/lib/db')
type Acoes = typeof import('@/app/(dashboard)/admin/usuarios/actions')
let db: Db['db']
let execRows: Db['execRows']
let acoes: Acoes
let soltarTrava: () => Promise<void>
let criouAuthUsers = false
let contaA: Base
let contaB: Base

const PREFIXO = 'NFSV533'
const CHAVE = CHAVE_NF_SAIDA_VENDEDOR
const contasSemeadas: string[] = []
const u = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
const ERRO_SEM_PERMISSAO = 'Sem permissão para gerenciar usuários'
const ERRO_NAO_ENCONTRADO = 'Usuário não encontrado'
const ERRO_LIBERACAO = 'Esta função não está disponível'
const ERRO_SO_VENDEDOR = 'Só vendedor recebe a permissão de NF de saída'
const ERRO_PEDIDO = 'Pedido inválido'

const logado = (id: string) => { idDaSessao = id }
const liberadaSo = (grupoIds: string[]) => ligarLiberacao(db, CHAVE, 'escolhidos', grupoIds)
const linha = async (id: string) => (await execRows(sql`select emite_nf_saida, papel, loja_id, nome, email from usuarios where id = ${id}`))[0]
const flag = async (id: string) => (await linha(id)).emite_nf_saida as boolean
// A linha inteira do usuário, menos a permissão: é o que o pedido forjado não pode mudar.
const resto = async (id: string) => (await execRows(sql`select to_jsonb(u) - 'emite_nf_saida' as resto from usuarios u where id = ${id}`))[0].resto
const logsDe = (usuarioId: string) =>
  execRows(sql`select detalhe from log_acoes where usuario_id = ${usuarioId} and tipo = 'permissao_alterada' order by criado_em`)
const socioDe = (base: Base) =>
  semearUsuario(db, base, { papel: 'admin_socio', rotulo: `socio-${u()}`, semLoja: true, comGrupo: true, comConta: true })
const papelDe = (base: Base, papel: string) =>
  semearUsuario(db, base, { papel, rotulo: `${papel}-${u()}`, comConta: true })
const vendedorDe = (base: Base) => papelDe(base, 'vendedor')
const concede = (id: string, ligado: boolean) => acoes.concederNfSaidaAction(id, ligado)
// Pedido de edição como o formulário manda: o que o teste não diz fica com o valor neutro (sem grupo, sem módulo).
const pedidoEdicao = (campos: { nome?: string; email: string; papel: string; lojaId: string | null; gruposAcesso: string[] }) => ({
  nome: `Trocado ${u()}`, conecta: null, gruposAprovacao: [], aprovaPagamentoSensivel: false,
  modulosExtras: [], modulosBloqueados: [],
  ...campos,
})
// Pedido de edição como o formulário manda: a linha atual, com o que o teste troca por cima.
const pedidoDe = (atual: { nome: string; email: string; papel: string; loja_id: string | null }, troca: { papel?: string; lojaId?: string | null } = {}) =>
  pedidoEdicao({
    nome: atual.nome, email: atual.email, papel: troca.papel ?? atual.papel,
    lojaId: 'lojaId' in troca ? (troca.lojaId ?? null) : atual.loja_id, gruposAcesso: [],
  }) as Parameters<Acoes['editarUsuarioAction']>[1]

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  soltarTrava = await travarChaveDeTeste()
  acoes = await import('@/app/(dashboard)/admin/usuarios/actions')
  // A edição grava o e-mail em auth.users (Supabase); o Postgres descartável pode não ter esse schema.
  const [r] = await execRows(sql`select to_regclass('auth.users') is null as falta`)
  criouAuthUsers = r.falta === true
  if (criouAuthUsers) await db.execute(sql.raw(`create schema if not exists auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, updated_at timestamptz)`))
  contaA = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: cnpj() }))
  contaB = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: cnpj() }))
  contasSemeadas.push(contaA.contaId, contaB.contaId)
})

beforeEach(async () => {
  await desligarLiberacao(db, CHAVE)
  idDaSessao = ''
})

// Trava e pool soltam mesmo se a limpeza falhar: senão o processo fica preso com a chave de teste travada.
after(async () => {
  try {
    await desligarLiberacao(db, CHAVE)
    // O log da concessão aponta para o grupo: sai antes, senão a FK barra a limpeza das contas.
    const contas = sql.param(contasSemeadas)
    await db.execute(sql`delete from log_acoes where grupo_id in (select id from grupos where conta_id = any(${contas}::uuid[]))`)
    // Liberação de grupo de outra Conta referencia o usuário sem cascata: sai antes de apagar os usuários.
    await db.execute(sql`delete from grupos_liberados where grupo_id in (select id from grupos where conta_id = any(${contas}::uuid[]))`)
    // Cargo do teste de troca de Conta: usuarios.cargo_id prende o cargo, e o check usuarios_cargo_papel_check
    // exige papel 'cargo' só com cargo_id (migração 0151). Sai o cargo e volta a papel comum; depois apaga o cargo,
    // que a FK de cargos para contas exige fora da Conta.
    await db.execute(sql`update usuarios set papel = 'vendedor', cargo_id = null where cargo_id is not null and conta_id = any(${contas}::uuid[])`)
    await db.execute(sql`delete from cargos where conta_id = any(${contas}::uuid[])`)
    await apagarContasSemeadas(db, { contaIds: contasSemeadas, prefixo: PREFIXO })
    if (criouAuthUsers) await db.execute(sql.raw('drop table auth.users'))
  } finally {
    for (const m of mocks) m.restore()
    await soltarTrava()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

test('sócio do grupo liberado concede a vendedor da loja: fica ligada e grava "NF de saída concedida" no log', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  logado(socio)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.equal(await flag(vend), true)
  const logs = await logsDe(socio)
  assert.deepEqual(logs.map(l => [l.detalhe.acao, l.detalhe.alvoId]), [['nf_saida_concedida', vend]])
})

test('sócio revoga: fica desligada e grava "NF de saída revogada" no log', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  await db.execute(sql`update usuarios set emite_nf_saida = true where id = ${vend}`)
  logado(socio)
  assert.deepEqual(await concede(vend, false), { ok: true })
  assert.equal(await flag(vend), false)
  assert.deepEqual((await logsDe(socio)).map(l => l.detalhe.acao), ['nf_saida_revogada'])
})

test('admin geral concede a vendedor de grupo liberado e o log leva o admin geral como quem fez', async () => {
  await liberadaSo([contaA.grupoId])
  const geral = await semearUsuario(db, contaA, { papel: 'admin_geral', rotulo: `geral-${u()}`, semLoja: true })
  const vend = await vendedorDe(contaA)
  logado(geral)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.equal(await flag(vend), true)
  assert.deepEqual((await logsDe(geral)).map(l => l.detalhe.acao), ['nf_saida_concedida'])
})

test('vendedor de outra loja do mesmo grupo recebe a permissão: a liberação vale pelo grupo da loja dele', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const lojaDois = await db.transaction(tx => semearLoja(tx, contaA.grupoId, `Loja2-${u()}`))
  const vend = await semearUsuario(db, { ...contaA, lojaId: lojaDois }, { papel: 'vendedor', rotulo: `vend2-${u()}`, comConta: true })
  logado(socio)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.equal(await flag(vend), true)
})

test('repetir a concessão sem mudança responde ok e não grava outro registro no log', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  logado(socio)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.equal(await flag(vend), true)
  assert.equal((await logsDe(socio)).length, 1)
})

test('aux_adm recebe "Sem permissão para gerenciar usuários": nada muda e nada é registrado', async () => {
  await liberadaSo([contaA.grupoId])
  const aux = await papelDe(contaA, 'aux_adm')
  const vend = await vendedorDe(contaA)
  logado(aux)
  assert.deepEqual(await concede(vend, true), { ok: false, erro: ERRO_SEM_PERMISSAO })
  assert.equal(await flag(vend), false)
  assert.equal((await logsDe(aux)).length, 0)
})

test('mecânico e outro sócio recebem "Só vendedor recebe a permissão de NF de saída" e nada é gravado', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const mecanico = await papelDe(contaA, 'mecanico')
  const outroSocio = await socioDe(contaA)
  logado(socio)
  for (const alvo of [mecanico, outroSocio]) {
    assert.deepEqual(await concede(alvo, true), { ok: false, erro: ERRO_SO_VENDEDOR })
    assert.equal(await flag(alvo), false)
  }
  assert.equal((await logsDe(socio)).length, 0)
})

test('grupo sem a liberação: concessão e revogação recusam com "Esta função não está disponível" e não gravam', async () => {
  await liberadaSo([contaA.grupoId])
  const socioB = await socioDe(contaB)
  const vendB = await vendedorDe(contaB)
  logado(socioB)
  assert.deepEqual(await concede(vendB, true), { ok: false, erro: ERRO_LIBERACAO })
  assert.equal(await flag(vendB), false)
  // Com a liberação desligada, a revogação também recusa: o que estava gravado fica como está.
  await db.execute(sql`update usuarios set emite_nf_saida = true where id = ${vendB}`)
  assert.deepEqual(await concede(vendB, false), { ok: false, erro: ERRO_LIBERACAO })
  assert.equal(await flag(vendB), true)
  assert.equal((await logsDe(socioB)).length, 0)
})

test('sócio de outra Conta: vendedor de outra Conta recebe "Usuário não encontrado", igual a id inexistente, e nada é gravado', async () => {
  await liberadaSo([contaA.grupoId])
  const socioB = await socioDe(contaB)
  const vendA = await vendedorDe(contaA)
  logado(socioB)
  const deOutraConta = await concede(vendA, true)
  const inexistente = await concede(randomUUID(), true)
  assert.deepEqual(deOutraConta, { ok: false, erro: ERRO_NAO_ENCONTRADO })
  assert.deepEqual(inexistente, deOutraConta)
  assert.equal(await flag(vendA), false)
  assert.equal((await logsDe(socioB)).length, 0)
})

test('sócio de outra Conta não troca a loja, o papel nem o ativo de vendedor com permissão: "Usuário não encontrado" e a permissão continua ligada', async () => {
  const socioB = await socioDe(contaB)
  const alvoA = await vendedorDe(contaA)
  await db.execute(sql`update usuarios set emite_nf_saida = true where id = ${alvoA}`)
  const antes = await linha(alvoA)
  logado(socioB)
  for (const troca of [{ lojaId: contaB.lojaId }, { papel: 'mecanico' }]) {
    assert.deepEqual(await acoes.editarUsuarioAction(alvoA, pedidoDe(antes, troca)), { ok: false, erro: ERRO_NAO_ENCONTRADO }, JSON.stringify(troca))
  }
  assert.deepEqual(await acoes.alternarAtivoUsuarioAction(alvoA, false), { ok: false, erro: ERRO_NAO_ENCONTRADO })
  const depois = await linha(alvoA)
  assert.equal(depois.emite_nf_saida, true)
  assert.equal(depois.loja_id, antes.loja_id)
  assert.equal(depois.papel, 'vendedor')
  assert.equal((await execRows(sql`select ativo from usuarios where id = ${alvoA}`))[0].ativo, true)
  assert.equal((await logsDe(socioB)).length, 0)
})

test('sócio sem grupo nem loja: editar e alternar um usuário da Conta recebem "Usuário não encontrado" e nada muda', async () => {
  const semGrupo = await semearUsuario(db, contaA, { papel: 'admin_socio', rotulo: `socio-sem-grupo-${u()}`, semLoja: true, comConta: true })
  const vendA = await vendedorDe(contaA)
  const antes = await linha(vendA)
  const dados = pedidoEdicao({ email: antes.email as string, papel: 'vendedor', lojaId: contaA.lojaId, gruposAcesso: [] })
  logado(semGrupo)
  assert.deepEqual(await acoes.editarUsuarioAction(vendA, dados as Parameters<Acoes['editarUsuarioAction']>[1]), { ok: false, erro: ERRO_NAO_ENCONTRADO })
  assert.deepEqual(await acoes.alternarAtivoUsuarioAction(vendA, false), { ok: false, erro: ERRO_NAO_ENCONTRADO })
  assert.equal((await linha(vendA)).nome, antes.nome)
  assert.equal((await execRows(sql`select ativo from usuarios where id = ${vendA}`))[0].ativo, true)
})

test('sócio sem grupo nem loja: conceder a permissão recebe "Usuário não encontrado" e nada é gravado', async () => {
  const semGrupo = await semearUsuario(db, contaA, { papel: 'admin_socio', rotulo: `socio-sem-grupo-${u()}`, semLoja: true, comConta: true })
  const vend = await vendedorDe(contaA)
  logado(semGrupo)
  assert.deepEqual(await concede(vend, true), { ok: false, erro: ERRO_NAO_ENCONTRADO })
  assert.equal(await flag(vend), false)
  assert.equal((await logsDe(semGrupo)).length, 0)
})

test('sócio de outro grupo da mesma Conta: concede, edita e alterna um vendedor de loja que ele não vê recebem "Usuário não encontrado" e nada muda', async () => {
  const irmao = await semearGrupo(db, contaA.contaId, { prefixo: PREFIXO, nome: `irmao-${u()}`, cnpj: cnpj() })
  const vendIrmao = await semearUsuario(db, { ...contaA, lojaId: irmao.lojaId }, { papel: 'vendedor', rotulo: `vend-irmao-${u()}`, comConta: true })
  await db.execute(sql`update usuarios set emite_nf_saida = true where id = ${vendIrmao}`)
  const socio = await socioDe(contaA)
  const antes = await linha(vendIrmao)
  const dados = pedidoEdicao({ email: antes.email as string, papel: 'vendedor', lojaId: irmao.lojaId, gruposAcesso: [] })
  logado(socio)
  assert.deepEqual(await concede(vendIrmao, true), { ok: false, erro: ERRO_NAO_ENCONTRADO })
  assert.deepEqual(await acoes.editarUsuarioAction(vendIrmao, dados as Parameters<Acoes['editarUsuarioAction']>[1]), { ok: false, erro: ERRO_NAO_ENCONTRADO })
  assert.deepEqual(await acoes.alternarAtivoUsuarioAction(vendIrmao, false), { ok: false, erro: ERRO_NAO_ENCONTRADO })
  assert.equal(await flag(vendIrmao), true)
  assert.equal((await linha(vendIrmao)).nome, antes.nome)
  assert.equal((await execRows(sql`select ativo from usuarios where id = ${vendIrmao}`))[0].ativo, true)
})

test('admin_rede sem grupo liberado não alcança o vendedor: conceder recebe "Usuário não encontrado" e nada é gravado', async () => {
  // Persona real: o admin_rede vira admin_socio na sessão (usuarioDaRede), sem grupo liberado fica sem grupo nenhum.
  const rede = await semearUsuario(db, contaA, { papel: 'admin_rede', rotulo: `rede-${u()}`, semLoja: true, comConta: true })
  const vend = await vendedorDe(contaA)
  logado(rede)
  assert.deepEqual(await concede(vend, true), { ok: false, erro: ERRO_NAO_ENCONTRADO })
  assert.equal(await flag(vend), false)
  assert.equal((await logsDe(rede)).length, 0)
})

test('trocar a loja do vendedor zera a permissão de NF', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  const outraLoja = await semearLoja(db, contaA.grupoId, `Loja outra ${u()}`)
  logado(socio)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.equal(await flag(vend), true)
  assert.deepEqual(await acoes.editarUsuarioAction(vend, pedidoDe(await linha(vend), { lojaId: outraLoja })), { ok: true })
  assert.equal(await flag(vend), false)
})

test('trocar o papel do vendedor zera a permissão de NF', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  logado(socio)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.equal(await flag(vend), true)
  assert.deepEqual(await acoes.editarUsuarioAction(vend, pedidoDe(await linha(vend), { papel: 'mecanico' })), { ok: true })
  assert.equal(await flag(vend), false)
})

test('desativar não zera a permissão de NF; reativar mantém a permissão', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  logado(socio)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.deepEqual(await acoes.alternarAtivoUsuarioAction(vend, false), { ok: true })
  assert.equal(await flag(vend), true)
  assert.deepEqual(await acoes.alternarAtivoUsuarioAction(vend, true), { ok: true })
  assert.equal(await flag(vend), true)
})

test('salvar o cadastro sem trocar loja nem papel mantém a permissão de NF', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  logado(socio)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.equal(await flag(vend), true)
  const atual = await linha(vend)
  assert.deepEqual(await acoes.editarUsuarioAction(vend, { ...pedidoDe(atual), nome: `Nome novo ${u()}` }), { ok: true })
  assert.equal(await flag(vend), true)
})

test('pedido que manda a permissão junto com a troca de loja não a mantém', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  const outraLoja = await semearLoja(db, contaA.grupoId, `Loja outra ${u()}`)
  logado(socio)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.equal(await flag(vend), true)
  const pedido = { ...pedidoDe(await linha(vend), { lojaId: outraLoja }), emiteNfSaida: true }
  assert.deepEqual(await acoes.editarUsuarioAction(vend, pedido), { ok: true })
  assert.equal(await flag(vend), false)
})

test('trocar a loja que zera a permissão grava nf_saida_revogada no log de permissão', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  const outraLoja = await semearLoja(db, contaA.grupoId, `Loja outra ${u()}`)
  logado(socio)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.deepEqual(await acoes.editarUsuarioAction(vend, pedidoDe(await linha(vend), { lojaId: outraLoja })), { ok: true })
  const gravadas = (await logsDe(socio)).map(l => (l.detalhe as { acao?: string }).acao)
  assert.ok(gravadas.includes('nf_saida_revogada'), `ações gravadas no log: ${gravadas.join(', ')}`)
})

test('trocar o papel que zera a permissão grava nf_saida_revogada no log de permissão', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  logado(socio)
  assert.deepEqual(await concede(vend, true), { ok: true })
  assert.deepEqual(await acoes.editarUsuarioAction(vend, pedidoDe(await linha(vend), { papel: 'mecanico' })), { ok: true })
  const gravadas = (await logsDe(socio)).map(l => (l.detalhe as { acao?: string }).acao)
  assert.ok(gravadas.includes('nf_saida_revogada'), `ações gravadas no log: ${gravadas.join(', ')}`)
})

test('troca de Conta com a permissão ligada: grava o código nf_saida_revogada também no log da Conta antiga', async () => {
  const geral = await semearUsuario(db, contaA, { papel: 'admin_geral', rotulo: `geral-${u()}`, comConta: true })
  const vend = await vendedorDe(contaA)
  await db.execute(sql`update usuarios set emite_nf_saida = true where id = ${vend}`)
  logado(geral)
  assert.deepEqual(await acoes.editarUsuarioAction(vend, pedidoDe(await linha(vend), { lojaId: contaB.lojaId })), { ok: true })
  assert.equal(await flag(vend), false)
  const logDaContaAntiga = await execRows(sql`select detalhe->>'acao' as acao from log_acoes
    where conta_id = ${contaA.contaId} and tipo = 'permissao_alterada' and detalhe->>'alvoId' = ${vend}`)
  assert.ok(logDaContaAntiga.some(l => l.acao === 'nf_saida_revogada'), `log da Conta antiga: ${logDaContaAntiga.map(l => l.acao).join(', ')}`)
})

test('troca de Conta com cargo: o log de cada Conta leva só o nome do cargo dela, nunca o da outra (#616)', async () => {
  const geral = await semearUsuario(db, contaA, { papel: 'admin_geral', rotulo: `geral-${u()}`, comConta: true })
  const caixa = `Caixa ${u()}`
  const gerente = `Gerente ${u()}`
  const [cargoA] = await execRows(sql`insert into cargos (conta_id, nome, papel_base) values (${contaA.contaId}, ${caixa}, 'aux_adm') returning id`)
  const [cargoB] = await execRows(sql`insert into cargos (conta_id, nome, papel_base) values (${contaB.contaId}, ${gerente}, 'aux_adm') returning id`)
  const vend = await vendedorDe(contaA)
  await db.execute(sql`update usuarios set papel = 'cargo', cargo_id = ${cargoA.id} where id = ${vend}`)
  logado(geral)
  const pedido = { ...pedidoDe(await linha(vend), { papel: 'cargo', lojaId: contaB.lojaId }), cargoId: cargoB.id }
  assert.deepEqual(await acoes.editarUsuarioAction(vend, pedido as Parameters<Acoes['editarUsuarioAction']>[1]), { ok: true })
  const logDe = async (conta: string) => JSON.stringify(await execRows(sql`select detalhe from log_acoes
    where conta_id = ${conta} and tipo = 'permissao_alterada' and detalhe->>'alvoId' = ${vend}`))
  const daAntiga = await logDe(contaA.contaId)
  const daNova = await logDe(contaB.contaId)
  assert.ok(daAntiga.includes(caixa), 'o log da Conta antiga leva o cargo dela')
  assert.ok(daNova.includes(gerente), 'o log da Conta nova leva o cargo dela')
  assert.ok(!daAntiga.includes(gerente), 'o log da Conta antiga não leva o cargo da nova')
  assert.ok(!daNova.includes(caixa), 'o log da Conta nova não leva o cargo da antiga')
})

test('pedido com "ligado" que não é booleano recebe "Pedido inválido" e nada é gravado', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  logado(socio)
  for (const pedido of ['true', 1, null, undefined]) {
    assert.deepEqual(await concede(vend, pedido as unknown as boolean), { ok: false, erro: ERRO_PEDIDO }, String(pedido))
  }
  assert.equal(await flag(vend), false)
  assert.equal((await logsDe(socio)).length, 0)
})

test('argumento extra na concessão é ignorado: a linha do vendedor fica igual, só a permissão muda', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  const antes = await resto(vend)
  logado(socio)
  const forjado = acoes.concederNfSaidaAction as unknown as (id: string, ligado: boolean, extra: unknown) => Promise<unknown>
  assert.deepEqual(await forjado(vend, true, { papel: 'admin_geral', lojaId: contaB.lojaId, emiteNfSaida: true }), { ok: true })
  assert.deepEqual(await resto(vend), antes)
  assert.equal(await flag(vend), true)
})

test('id que não é UUID recebe "Usuário não encontrado", igual a id inexistente, e nada muda', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  logado(socio)
  assert.deepEqual(await concede('nao-e-um-uuid', true), { ok: false, erro: ERRO_NAO_ENCONTRADO })
  assert.equal(await flag(vend), false)
  assert.equal((await logsDe(socio)).length, 0)
})

test('editar o cadastro sem trocar loja nem papel mantém a permissão de NF, mesmo que o pedido mande o valor oposto', async () => {
  await liberadaSo([contaA.grupoId])
  const socio = await socioDe(contaA)
  const vend = await vendedorDe(contaA)
  logado(socio)
  for (const ligada of [true, false]) {
    await db.execute(sql`update usuarios set emite_nf_saida = ${ligada} where id = ${vend}`)
    const forjado = { ...pedidoDe(await linha(vend)), nome: `Nome novo ${u()}`, emiteNfSaida: !ligada }
    assert.deepEqual(await acoes.editarUsuarioAction(vend, forjado as Parameters<Acoes['editarUsuarioAction']>[1]), { ok: true }, `permissão gravada ${ligada}`)
    assert.equal(await flag(vend), ligada, `permissão gravada ${ligada}; o pedido mandou ${!ligada}`)
  }
})

test('sem login, a ação redireciona para o login e nada é gravado', async () => {
  await liberadaSo([contaA.grupoId])
  const vend = await vendedorDe(contaA)
  idDaSessao = ''
  await assert.rejects(concede(vend, true), /redirect/)
  assert.equal(await flag(vend), false)
})

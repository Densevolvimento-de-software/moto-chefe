// Teste de banco: Postgres descartável. Detalhe da moto (/estoque/[id], #688): buscarMoto lê com a
// Conta no where. A moto de outra Conta, o id inexistente e o texto que não é id voltam null (a
// página responde o mesmo 404). A moto arquivada traz quando, por quem e o motivo; a viva, nada
// disso (o check motos_arquivo_completo não deixa arquivada sem quem arquivou).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearGrupo, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'BMC688'
type Db = typeof import('@/lib/db')
let db: Db['db']
let buscarMoto: typeof import('./motos')['buscarMoto']
let listarMotos: typeof import('./motos')['listarMotos']
const semente = { contas: [] as string[], grupos: [] as string[], arquivada: '', viva: '', doOutroGrupo: '', grupoA: '', contaA: '', contaB: '', lojaB: '', redeId: '', vendedorA: '', vendedorDesativadoA: '', vendedorB: '', vendedorSoLojaA: '', vendedorSoLojaB: '', reservada: '', reservadaDeOutra: '' }
const sessao = (base: { contaId: string; grupoId: string }, id = '') =>
  ({ id, papel: 'admin_socio', lojaId: null, gruposAcesso: [base.grupoId], contaId: base.contaId, grupoLiberado: null })
let socioA: ReturnType<typeof sessao>
let socioB: ReturnType<typeof sessao>

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ buscarMoto, listarMotos } = await import('./motos'))
  const a = await semearContaBase(db, { prefixo: P, nome: 'A', cnpj: '00000000068851' })
  const b = await semearContaBase(db, { prefixo: P, nome: 'B', cnpj: '00000000068852' })
  // 2º grupo da Conta A: o admin_rede liberado só no 1º não o alcança.
  const a2 = await semearGrupo(db, a.contaId, { prefixo: P, nome: 'A2', cnpj: '00000000068853' })
  semente.contas.push(a.contaId, b.contaId)
  semente.grupos.push(a.grupoId, a2.grupoId, b.grupoId)
  Object.assign(semente, { grupoA: a.grupoId, contaA: a.contaId, contaB: b.contaId, lojaB: b.lojaId })
  semente.redeId = await semearUsuario(db, b, { papel: 'admin_rede', rotulo: 'rede' })
  // Com conta_id, como todo usuário de Conta (ADR-0018); o sócio do fixture não tem.
  semente.vendedorA = await semearUsuario(db, a, { papel: 'vendedor', rotulo: 'vendedor-a', nomeDoUsuario: 'Vendedor A ' + P, comGrupo: true, comConta: true })
  semente.vendedorDesativadoA = await semearUsuario(db, a, { papel: 'vendedor', rotulo: 'vendedor-a-desligado', nomeDoUsuario: 'Vendedor A desligado ' + P, comGrupo: true, comConta: true })
  await db.execute(sql`update usuarios set ativo = false where id = ${semente.vendedorDesativadoA}`)
  semente.vendedorB = await semearUsuario(db, b, { papel: 'vendedor', rotulo: 'vendedor-b', nomeDoUsuario: 'Vendedor B ' + P, comGrupo: true, comConta: true })
  // Sem conta_id, só com a loja da Conta: funcionário de loja (usuarioOuLojaDaConta, conta.ts).
  semente.vendedorSoLojaA = await semearUsuario(db, a, { papel: 'vendedor', rotulo: 'so-loja-a', nomeDoUsuario: 'Vendedor só loja A ' + P, comGrupo: true })
  semente.vendedorSoLojaB = await semearUsuario(db, b, { papel: 'vendedor', rotulo: 'so-loja-b', nomeDoUsuario: 'Vendedor só loja B ' + P, comGrupo: true })
  const idA = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', nomeDoUsuario: 'Sócio A ' + P, semLoja: true, comGrupo: true })
  const idB = await semearUsuario(db, b, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  socioA = sessao(a, idA)
  socioB = sessao(b, idB)
  const [modelo] = await linhas(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('M', ${P}, 'autopropelido', '1000', 'hub', '32') returning id`)
  const moto = async (chassi: string, lojaId = a.lojaId) => (await linhas(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${chassi}, ${modelo.id}, ${lojaId}, 'CINZA', '1', 'montada', 'disponivel') returning id`))[0].id as string
  Object.assign(semente, { arquivada: await moto(P + 'ARQ'), viva: await moto(P + 'VIVA'), doOutroGrupo: await moto(P + 'A2', a2.lojaId) })
  await db.execute(sql`update motos set arquivada_em = '2026-11-05T02:00:00Z', arquivada_por = ${idA}, motivo_arquivo = 'golpe' where id = ${semente.arquivada}`)
  // Reserva ativa com vendedora desativada da Conta A, e outra com vendedor de outra Conta (dado inconsistente de propósito).
  const reservada = await moto(P + 'RES')
  const reservadaDeOutra = await moto(P + 'RESB')
  await db.execute(sql`insert into reservas (moto_id, loja_id, vendedor_id, valor_reserva, meio_pagamento, data_prevista_finalizacao)
    values (${reservada}, ${a.lojaId}, ${semente.vendedorDesativadoA}, '1000', 'pix', '2026-12-31')`)
  await db.execute(sql`insert into reservas (moto_id, loja_id, vendedor_id, valor_reserva, meio_pagamento, data_prevista_finalizacao)
    values (${reservadaDeOutra}, ${a.lojaId}, ${semente.vendedorB}, '1000', 'pix', '2026-12-31')`)
  Object.assign(semente, { reservada, reservadaDeOutra })
})

after(async () => {
  // Reserva e aprovação apontam para moto e vendedor: saem antes deles.
  await db.execute(sql`delete from reservas where moto_id in (select id from motos where chassi like ${P + '%'})`)
  await db.execute(sql`delete from aprovacoes_venda where moto_id in (select id from motos where chassi like ${P + '%'})`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await db.execute(sql`delete from modelos where modelo = ${P}`)
  await db.execute(sql`delete from usuarios where email like ${'%-' + P.toLowerCase() + '-%'}`)
  for (const g of semente.grupos) await db.execute(sql`delete from lojas where grupo_id = ${g}`)
  for (const g of semente.grupos) await db.execute(sql`delete from grupos where id = ${g}`)
  for (const c of semente.contas) await db.execute(sql`delete from contas where id = ${c}`)
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('Conta B não lê a moto da Conta A: null, igual ao id inexistente e ao texto que não é id', async () => {
  assert.equal(await buscarMoto(socioB, semente.arquivada), null)
  assert.equal(await buscarMoto(socioB, semente.viva), null)
  assert.equal(await buscarMoto(socioA, '00000000-0000-0000-0000-000000000000'), null)
  assert.equal(await buscarMoto(socioA, 'nao-e-id'), null)
})

test('a Conta dona lê a arquivada com quando, quem e motivo; a viva vem sem nada disso', async () => {
  const arquivada = await buscarMoto(socioA, semente.arquivada)
  assert.equal(arquivada?.arquivadaEm?.toISOString(), '2026-11-05T02:00:00.000Z')
  assert.equal(arquivada?.arquivadaPorNome, 'Sócio A ' + P)
  assert.equal(arquivada?.motivoArquivo, 'golpe')
  const viva = await buscarMoto(socioA, semente.viva)
  assert.deepEqual([viva?.chassi, viva?.arquivadaEm, viva?.arquivadaPorNome, viva?.motivoArquivo], [P + 'VIVA', null, null, null])
})

test('a reserva ativa traz o nome de quem ficou com ela, mesmo desativado; vendedor de outra Conta não aparece (detalhe e lista)', async () => {
  assert.equal((await buscarMoto(socioA, semente.reservada))?.reservaVendedorNome, 'Vendedor A desligado ' + P)
  assert.equal((await buscarMoto(socioA, semente.reservadaDeOutra))?.reservaVendedorNome, null)
  const lista = await listarMotos({ contaId: semente.contaA })
  assert.equal(lista.find(m => m.chassi === P + 'RES')?.reservaVendedorNome, 'Vendedor A desligado ' + P)
  assert.equal(lista.find(m => m.chassi === P + 'RESB')?.reservaVendedorNome, null)
})

test('admin_geral lê a moto de qualquer Conta', async () => {
  const m = await buscarMoto({ ...socioB, papel: 'admin_geral', contaId: null }, semente.viva)
  assert.equal(m?.chassi, P + 'VIVA')
})

test('admin_rede (persona real): no grupo liberado lê; outro grupo da Conta dona, em casa ou sem liberação, não', async () => {
  const { usuarioDaRede } = await import('@/lib/grupos-liberados')
  const rede = { id: semente.redeId, papel: 'admin_rede', lojaId: semente.lojaB, gruposAcesso: [], gruposAprovacao: [], contaId: semente.contaB }
  const liberados = [{ grupoId: semente.grupoA, contaId: semente.contaA }]
  const noLiberado = usuarioDaRede(rede, liberados, semente.grupoA)
  assert.equal((await buscarMoto(noLiberado, semente.viva))?.chassi, P + 'VIVA')
  assert.equal(await buscarMoto(noLiberado, semente.doOutroGrupo), null, 'outro grupo da Conta dona')
  assert.equal(await buscarMoto(usuarioDaRede(rede, liberados, null), semente.viva), null, 'em casa, sem o liberado ativo')
  assert.equal(await buscarMoto(usuarioDaRede(rede, [], semente.grupoA), semente.viva), null, 'sem liberação')
})

test('usuário sem Conta (e que não é admin_geral) não lê nada', async () => {
  assert.equal(await buscarMoto({ ...socioA, contaId: null }, semente.viva), null)
})

test('aprovação pendente: o nome do vendedor sai só se for da Conta da moto (#616)', async () => {
  const [{ loja_id: lojaDaMoto }] = await linhas(sql`select loja_id from motos where id = ${semente.viva}`)
  const pendenteDe = (vendedorId: string) => db.execute(sql`insert into aprovacoes_venda (moto_id, loja_id, vendedor_id, valor, dados_venda, motivo, valor_minimo_snapshot, liquido_snapshot)
    values (${semente.viva}, ${lojaDaMoto}, ${vendedorId}, '9950.00', '{}'::jsonb, 'teste', '10000', '9900')`)
  await pendenteDe(semente.vendedorB)
  assert.equal((await buscarMoto(socioA, semente.viva))?.aprovacaoPendenteVendedorNome, null, 'vendedor da Conta B não aparece')
  await db.execute(sql`delete from aprovacoes_venda where moto_id = ${semente.viva}`)
  await pendenteDe(semente.vendedorA)
  assert.equal((await buscarMoto(socioA, semente.viva))?.aprovacaoPendenteVendedorNome, 'Vendedor A ' + P, 'vendedor da Conta A aparece')
})

test('aprovação pendente de vendedor desativado da mesma Conta: o nome continua na moto', async () => {
  const [{ loja_id: lojaDaMoto }] = await linhas(sql`select loja_id from motos where id = ${semente.viva}`)
  await db.execute(sql`delete from aprovacoes_venda where moto_id = ${semente.viva}`)
  await db.execute(sql`insert into aprovacoes_venda (moto_id, loja_id, vendedor_id, valor, dados_venda, motivo, valor_minimo_snapshot, liquido_snapshot)
    values (${semente.viva}, ${lojaDaMoto}, ${semente.vendedorDesativadoA}, '9950.00', '{}'::jsonb, 'teste', '10000', '9900')`)
  assert.equal((await buscarMoto(socioA, semente.viva))?.aprovacaoPendenteVendedorNome, 'Vendedor A desligado ' + P)
})

test('aprovação pendente: vendedor só com a loja da Conta (sem conta_id) aparece; só com loja de outra Conta, não (#616)', async () => {
  const [{ loja_id: lojaDaMoto }] = await linhas(sql`select loja_id from motos where id = ${semente.viva}`)
  const pendenteDe = (vendedorId: string) => db.execute(sql`insert into aprovacoes_venda (moto_id, loja_id, vendedor_id, valor, dados_venda, motivo, valor_minimo_snapshot, liquido_snapshot)
    values (${semente.viva}, ${lojaDaMoto}, ${vendedorId}, '9950.00', '{}'::jsonb, 'teste', '10000', '9900')`)
  await db.execute(sql`delete from aprovacoes_venda where moto_id = ${semente.viva}`)
  await pendenteDe(semente.vendedorSoLojaB)
  assert.equal((await buscarMoto(socioA, semente.viva))?.aprovacaoPendenteVendedorNome, null, 'loja de outra Conta não aparece')
  await db.execute(sql`delete from aprovacoes_venda where moto_id = ${semente.viva}`)
  await pendenteDe(semente.vendedorSoLojaA)
  assert.equal((await buscarMoto(socioA, semente.viva))?.aprovacaoPendenteVendedorNome, 'Vendedor só loja A ' + P, 'loja da Conta aparece')
})

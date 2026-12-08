// Teste de banco da regra de loja responsável (Liberação gradual `acesso_loja_responsavel`, spec de 08/12/2026).
// Dados commitados de propósito: a liberação é lida fora da transação do teste (liberadaParaLoja usa o db).
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearLoja, semearUsuario } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const CHAVE = 'acesso_loja_responsavel'

type Db = typeof import('@/lib/db')
let db: Db['db']
let acesso: typeof import('@/lib/acesso-registro')
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
let osDoUsuario: typeof import('@/lib/os-do-usuario')['osDoUsuario']
let lancamentoCaixaDoUsuario: typeof import('@/lib/lancamento-caixa-do-usuario')['lancamentoCaixaDoUsuario']
let soltarTrava: () => Promise<void>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  acesso = await import('@/lib/acesso-registro')
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  ;({ osDoUsuario } = await import('@/lib/os-do-usuario'))
  ;({ lancamentoCaixaDoUsuario } = await import('@/lib/lancamento-caixa-do-usuario'))
  soltarTrava = await travarChaveDeTeste()
})

beforeEach(() => desligarLiberacao(db, CHAVE))
after(async () => {
  await desligarLiberacao(db, CHAVE)
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const cnpjNovo = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

// Grupo A (loja A e loja A2, mesma Conta) e Conta X (loja X). Nomes únicos: o banco é compartilhado com os outros testes.
async function cenario() {
  const sufixo = randomUUID().slice(0, 8)
  const a = await semearContaBase(db, { prefixo: 'ALR', nome: sufixo, cnpj: cnpjNovo() })
  const a2 = await semearLoja(db, a.grupoId, `A2 ${sufixo}`)
  const x = await semearContaBase(db, { prefixo: 'ALRX', nome: `${sufixo}x`, cnpj: cnpjNovo() })
  const aux = { papel: 'aux_adm', lojaId: a.lojaId, gruposAcesso: [], contaId: a.contaId }
  const socio = { papel: 'admin_socio', lojaId: a.lojaId, gruposAcesso: [], contaId: a.contaId }
  const socioSemLoja = { papel: 'admin_socio', lojaId: null, gruposAcesso: [], contaId: a.contaId }
  const socioDeX = { papel: 'admin_socio', lojaId: x.lojaId, gruposAcesso: [], contaId: x.contaId }
  const geral = { papel: 'admin_geral', lojaId: null, gruposAcesso: [], contaId: null }
  // Persona real do admin_rede: usuarioDaRede a entrega com papel admin_socio e papelReal admin_rede.
  const rede = usuarioDaRede(
    { papel: 'admin_rede', lojaId: a.lojaId, gruposAcesso: [], gruposAprovacao: [], contaId: a.contaId },
    [],
    a.grupoId,
  )
  return { a, a2, x, aux, socio, socioSemLoja, socioDeX, geral, rede }
}

test('liberação ligada: aux_adm e admin_socio agem só na própria loja, mesmo com outra loja do grupo', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.a.grupoId])
  assert.equal(await acesso.podeAgirNaLoja(c.aux, c.a.lojaId), true, 'aux age na própria loja')
  assert.equal(await acesso.podeAgirNaLoja(c.aux, c.a2), false, 'aux não age em outra loja do grupo')
  assert.equal(await acesso.podeAgirNaLoja(c.socio, c.a.lojaId), true, 'sócio age na própria loja')
  assert.equal(await acesso.podeAgirNaLoja(c.socio, c.a2), false, 'sócio não age em outra loja do grupo')
  assert.equal(await acesso.podeAgirNaLoja(c.socioSemLoja, c.a.lojaId), false, 'sócio sem loja não age em nenhuma')
})

test('liberação ligada: admin_rede age em qualquer loja do grupo que vê; admin_geral, em qualquer loja', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.a.grupoId])
  assert.equal(await acesso.podeAgirNaLoja(c.rede, c.a2), true, 'admin_rede age na outra loja do grupo')
  assert.equal(await acesso.podeAgirNaLoja(c.rede, c.x.lojaId), false, 'admin_rede não age na loja de outra Conta')
  assert.equal(await acesso.podeAgirNaLoja(c.geral, c.x.lojaId), true, 'admin_geral age em qualquer Conta')
})

test('liberação ligada: sócio de outra Conta não age na loja da Conta A', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.a.grupoId])
  assert.equal(await acesso.podeAgirNaLoja(c.socioDeX, c.a.lojaId), false, 'sócio da Conta X não age na loja da Conta A')
})

test('liberação de outro grupo não muda este: sócio segue agindo no grupo', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.x.grupoId])
  assert.equal(await acesso.podeAgirNaLoja(c.socio, c.a2), true, 'grupo A sem a liberação: regra de hoje')
})

test('liberação desligada: segue a regra de hoje (sócio age no grupo, aux só na loja)', async () => {
  const c = await cenario()
  assert.equal(await acesso.podeAgirNaLoja(c.socio, c.a2), true, 'sócio age no grupo, como hoje')
  assert.equal(await acesso.podeAgirNaLoja(c.aux, c.a2), false, 'aux não age em outra loja, como hoje')
  assert.equal(await acesso.podeAgirNaLoja(c.rede, c.a2), true, 'admin_rede age no grupo, como hoje')
})

test('gravação que hoje usa a regra de grupo (hoje="grupo"): liga e desliga conforme a liberação', async () => {
  const c = await cenario()
  assert.equal(await acesso.podeAgirNaLoja(c.aux, c.a2, db, 'grupo'), true, 'desligada: aux grava no grupo, como hoje')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.a.grupoId])
  assert.equal(await acesso.podeAgirNaLoja(c.aux, c.a2, db, 'grupo'), false, 'ligada: aux só na própria loja')
  assert.equal(await acesso.podeAgirNaLoja(c.aux, c.a.lojaId, db, 'grupo'), true, 'ligada: aux na própria loja')
})

test('editar venda com a liberação ligada: sócio só na própria loja; admin_rede no grupo; aux na dele', async () => {
  const c = await cenario()
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.a.grupoId])
  assert.equal(await acesso.podeEditarVendaDaLoja(c.socio, c.a2), false, 'sócio não edita venda de outra loja do grupo')
  assert.equal(await acesso.podeEditarVendaDaLoja(c.socio, c.a.lojaId), true, 'sócio edita venda da própria loja')
  assert.equal(await acesso.podeEditarVendaDaLoja(c.rede, c.a2), true, 'admin_rede edita venda de outra loja do grupo')
  assert.equal(await acesso.podeEditarVendaDaLoja(c.aux, c.a2), false, 'aux não edita venda de outra loja')
})

test('editar venda com a liberação desligada: sócio segue editando no grupo, como hoje', async () => {
  const c = await cenario()
  assert.equal(await acesso.podeEditarVendaDaLoja(c.socio, c.a2), true)
})

// OS e comprovante de caixa na loja A2 (outra loja do grupo A), commitados como a liberação. Leitura por tela (decisão 8).
async function registrosNaLojaDoGrupo(c: Awaited<ReturnType<typeof cenario>>) {
  const auxA2 = await semearUsuario(db, { ...c.a, lojaId: c.a2 }, { papel: 'aux_adm', rotulo: 'aux_a2' })
  const [os] = ((await db.execute(sql`insert into ordens_servico (loja_id, aberta_por, descricao)
    values (${c.a2}, ${auxA2}, 'OS da loja A2') returning id`)) as unknown as { rows: { id: string }[] }).rows
  const [lancamento] = ((await db.execute(sql`insert into lancamentos_caixa (loja_id, usuario_id, tipo, categoria, valor, data, comprovante_url)
    values (${c.a2}, ${auxA2}, 'entrada', 'OS', 50, '2026-12-08', ${`caixa/alr-${randomUUID()}.pdf`}) returning id`)) as unknown as { rows: { id: string }[] }).rows
  return { osId: os.id, lancamentoId: lancamento.id }
}

test('liberação ligada: sócio lê OS, comprovante e impressão de outra loja do grupo; gravação não, e aux não lê', async () => {
  const c = await cenario()
  const { osId, lancamentoId } = await registrosNaLojaDoGrupo(c)
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.a.grupoId])
  assert.equal(await acesso.podeLerNaLoja(c.socio, c.a2), true, 'sócio lê a outra loja do grupo (impressões)')
  assert.ok(await osDoUsuario(c.socio, osId, db, 'ler'), 'sócio lê a OS da outra loja do grupo')
  assert.ok(await lancamentoCaixaDoUsuario(c.socio, { id: lancamentoId }, db, 'ler'), 'sócio lê o comprovante da outra loja do grupo')
  assert.equal(await osDoUsuario(c.socio, osId), null, 'gravação (padrão) não alcança a OS da outra loja')
  assert.equal(await lancamentoCaixaDoUsuario(c.socio, { id: lancamentoId }), null, 'gravação (aprovar, excluir) não alcança o lançamento da outra loja')
  assert.equal(await acesso.podeLerNaLoja(c.aux, c.a2), false, 'aux não lê a outra loja')
  assert.equal(await osDoUsuario(c.aux, osId, db, 'ler'), null, 'aux não lê a OS da outra loja')
  assert.equal(await lancamentoCaixaDoUsuario(c.aux, { id: lancamentoId }, db, 'ler'), null, 'aux não lê o lançamento da outra loja')
})

test('liberação ligada: sócio não age na própria loja se o grupo dela está desativado (como hoje)', async () => {
  const c = await cenario()
  await db.execute(sql`update grupos set ativo = false where id = ${c.a.grupoId}`)
  await ligarLiberacao(db, CHAVE, 'escolhidos', [c.a.grupoId])
  assert.equal(await acesso.podeAgirNaLoja(c.socio, c.a.lojaId), false, 'sócio na própria loja de grupo desativado não age')
})

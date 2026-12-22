// Teste de banco: vincular e desvincular PIX a venda de moto, OS e venda de peça pela conciliação (#90),
// e as buscas do alvo, pelas Server Actions de verdade contra o Postgres descartável. Só a fronteira de
// fora é simulada: sessão, cookie do grupo ativo e revalidatePath.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cifrar } from '@/lib/cripto'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { type Base, cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, semearGrupo, semearLoja, semearUsuario } from '@/test/semear-conta'
import { converterGrupoNaBase, semearLinha, type SementeDaConta } from '@/test/open-finance-sync-semente'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { semearContaComAlvos, semearCustoPixDoGrupo, semearPixRecebido, semearVendaMoto } from '@/test/semear-alvos-conciliacao'
import { ALVO_TIPOS, type AlvoConciliacao } from '@/lib/conciliacao-alvo'
import { sessaoDe, type Sessao } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let actions: typeof import('./actions')
let pixMcp: typeof import('../pix-mcp/actions')
let soltarTrava: () => Promise<void>
let usuario: Sessao
let grupoAtivoNoCookie: string | null = null

const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })
const headersMock = mock.module('next/headers', {
  namedExports: { cookies: async () => ({ get: (n: string) => (n === 'grupoAtivo' && grupoAtivoNoCookie ? { value: grupoAtivoNoCookie } : undefined) }) },
})

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('./actions')
  pixMcp = await import('../pix-mcp/actions')
  soltarTrava = await travarChaveDeTeste()
})
afterEach(async () => {
  grupoAtivoNoCookie = null
  await desligarLiberacao(db, CHAVE_OPEN_FINANCE_POR_CONTA)
})
after(async () => {
  await soltarTrava()
  authMock.restore(); cacheMock.restore(); headersMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PAGAMENTOS = [{ tipo: 'pix', valor: 1000 }]
const TIPOS = ALVO_TIPOS
const NAO_ENCONTRADO: Record<AlvoConciliacao['tipo'], string> = {
  moto: 'Venda não encontrada', os: 'Ordem de serviço não encontrada', peca: 'Venda de peça não encontrada',
}
const PIX_NAO_ENCONTRADO = { ok: false, erro: 'PIX não encontrado no grupo ativo' }
const COLUNA: Record<AlvoConciliacao['tipo'], string> = { moto: 'venda_id', os: 'os_id', peca: 'peca_venda_id' }

const contaComAlvos = () => semearContaComAlvos(db, 'VP90', PAGAMENTOS)

// Usuário semeado de verdade: o vincular grava quem lançou (lancado_por_id, FK de usuarios).
const sessao = async (b: Base, papel: string, extra: Partial<Sessao> = {}): Promise<Sessao> =>
  sessaoDe(b, papel, await semearUsuario(db, b, { papel, rotulo: `${papel}-${randomUUID()}` }), extra)

const vinculoDe = async (pixId: string) => (await execRows(sql`
  select tipo_correspondencia, venda_id, os_id, peca_venda_id, pedido_id, lancado_por_id is not null as lancado
  from pix_recebimentos_mcp where id = ${pixId}`))[0]
const LIVRE = { tipo_correspondencia: null, venda_id: null, os_id: null, peca_venda_id: null, pedido_id: null, lancado: false }

// PIX ligado ao alvo pela própria Conta: o de fora tem o que tentar mudar.
async function vinculadoNaContaA() {
  const a = await contaComAlvos()
  usuario = await sessao(a, 'aux_adm')
  const pix = await semearPixRecebido(db, a.grupoId, { valor: 1000 })
  assert.deepEqual(await actions.vincularPixAlvoAction(pix, { tipo: 'moto', id: a.alvos.moto }), { ok: true, dados: undefined })
  return { a, pix, comoFicou: await vinculoDe(pix) }
}

test('aux_adm vincula e desvincula PIX na venda de moto, na OS e na venda de peça', async () => {
  const a = await contaComAlvos()
  usuario = await sessao(a, 'aux_adm')
  for (const tipo of TIPOS) {
    const pix = await semearPixRecebido(db, a.grupoId, { valor: 1000 })
    assert.deepEqual(await actions.vincularPixAlvoAction(pix, { tipo, id: a.alvos[tipo] }), { ok: true, dados: undefined }, `vincula ${tipo}`)
    const v = await vinculoDe(pix)
    assert.equal(v.tipo_correspondencia, tipo === 'moto' ? 'venda' : tipo, tipo)
    assert.equal(v[COLUNA[tipo]], a.alvos[tipo], tipo)
    assert.deepEqual(await actions.desvincularPixAlvoAction(pix), { ok: true, dados: undefined }, `desvincula ${tipo}`)
    assert.deepEqual(await vinculoDe(pix), LIVRE, tipo)
  }
})

test('Conta B: alvo da Conta A e alvo inexistente recebem a mesma frase, e nada grava', async () => {
  const a = await contaComAlvos()
  const b = await contaComAlvos()
  usuario = await sessao(b, 'aux_adm')
  const pix = await semearPixRecebido(db, b.grupoId, { valor: 1000 })
  for (const tipo of TIPOS) {
    const recusa = { ok: false, erro: NAO_ENCONTRADO[tipo] }
    assert.deepEqual(await actions.vincularPixAlvoAction(pix, { tipo, id: a.alvos[tipo] }), recusa, `alvo da A ${tipo}`)
    assert.deepEqual(await actions.vincularPixAlvoAction(pix, { tipo, id: randomUUID() }), recusa, `inexistente ${tipo}`)
  }
  assert.deepEqual(await vinculoDe(pix), LIVRE)
})

test('Conta B: PIX da Conta A e PIX inexistente recebem a mesma frase, no vincular e no desvincular, e a A fica intacta', async () => {
  const { pix, comoFicou } = await vinculadoNaContaA()
  const b = await contaComAlvos()
  usuario = await sessao(b, 'admin_socio')
  for (const id of [pix, randomUUID(), 'nao-e-uuid']) {
    assert.deepEqual(await actions.vincularPixAlvoAction(id, { tipo: 'moto', id: b.alvos.moto }), PIX_NAO_ENCONTRADO, `vincula ${id}`)
    assert.deepEqual(await actions.desvincularPixAlvoAction(id), PIX_NAO_ENCONTRADO, `desvincula ${id}`)
  }
  assert.deepEqual(await vinculoDe(pix), comoFicou)
})

test('mesma Conta, outro grupo: PIX do grupo ativo não se liga à venda do outro grupo', async () => {
  const a = await contaComAlvos()
  const suf = randomUUID()
  const outro = await semearGrupo(db, a.contaId, { prefixo: 'VP90', nome: suf, cnpj: cnpjDeTeste() })
  const lojaOutro = await semearLoja(db, outro.grupoId, 'VP90 loja ' + suf)
  const vendaOutro = await semearVendaMoto(db, { ...a.balcao, lojaId: lojaOutro }, PAGAMENTOS)
  usuario = await sessao(a, 'admin_socio', { lojaId: null, gruposAcesso: [a.grupoId, outro.grupoId] })
  grupoAtivoNoCookie = a.grupoId
  const pix = await semearPixRecebido(db, a.grupoId, { valor: 1000 })
  assert.deepEqual(await actions.vincularPixAlvoAction(pix, { tipo: 'moto', id: vendaOutro }), { ok: false, erro: 'Venda não encontrada' })
  assert.deepEqual(await vinculoDe(pix), LIVRE)
  assert.deepEqual(await execRows(sql`select id from pix_recebimentos_mcp where venda_id = ${vendaOutro}`), [], 'venda do outro grupo sem PIX')
})

// Decisão do Luis (18/11/2026): para trocar o vínculo, desvincula antes; o custo gravado não muda calado.
test('PIX já vinculado não se vincula por cima: pede para desvincular antes, e o vínculo fica', async () => {
  const { a, pix, comoFicou } = await vinculadoNaContaA()
  for (const tipo of TIPOS) {
    assert.deepEqual(await actions.vincularPixAlvoAction(pix, { tipo, id: a.alvos[tipo] }),
      { ok: false, erro: 'Este PIX já está vinculado. Desvincule antes de vincular de novo.' }, tipo)
  }
  assert.deepEqual(await vinculoDe(pix), comoFicou)
})

test('PIX de transferência interna do próprio grupo não se vincula, e nada grava', async () => {
  const a = await contaComAlvos()
  usuario = await sessao(a, 'aux_adm')
  const interno = await semearPixRecebido(db, a.grupoId, { valor: 1000, pagadorNome: 'MOTOCHEFE LTDA' })
  assert.deepEqual(await actions.vincularPixAlvoAction(interno, { tipo: 'moto', id: a.alvos.moto }),
    { ok: false, erro: 'Essa transferência é interna (maquininha/conta do próprio grupo) e não pode ser conciliada com uma venda' })
  assert.deepEqual(await vinculoDe(interno), LIVRE)
})

test('vendedor e mecânico recebem Sem permissão no vincular e no desvincular, e nada grava', async () => {
  const { a, pix, comoFicou } = await vinculadoNaContaA()
  const livre = await semearPixRecebido(db, a.grupoId, { valor: 1000 })
  for (const papel of ['vendedor', 'mecanico']) {
    usuario = await sessao(a, papel)
    assert.deepEqual(await actions.vincularPixAlvoAction(livre, { tipo: 'os', id: a.alvos.os }), { ok: false, erro: 'Sem permissão' }, papel)
    assert.deepEqual(await actions.desvincularPixAlvoAction(pix), { ok: false, erro: 'Sem permissão' }, papel)
  }
  assert.deepEqual(await vinculoDe(pix), comoFicou)
  assert.deepEqual(await vinculoDe(livre), LIVRE)
})

test('buscas do alvo: o gestor e o vendedor da loja veem o PIX e o cartão do alvo; vendedor de outra loja recebe vazio', async () => {
  const a = await contaComAlvos()
  usuario = await sessao(a, 'aux_adm')
  const esperado: Record<string, { pix: string; cartao: string }> = {}
  for (const tipo of TIPOS) {
    const pix = await semearPixRecebido(db, a.grupoId, { valor: 1000 })
    assert.equal((await actions.vincularPixAlvoAction(pix, { tipo, id: a.alvos[tipo] })).ok, true, tipo)
    const [c] = await execRows(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, valor_bruto, ${sql.raw(COLUNA[tipo])}, conciliado)
      values (${a.grupoId}, 'cielo', current_date, 1000, ${a.alvos[tipo]}, true) returning id`)
    esperado[tipo] = { pix, cartao: c.id }
  }
  const outraLoja = await semearLoja(db, a.grupoId, 'VP90 outra loja ' + randomUUID())
  const veem = [await sessao(a, 'aux_adm'), await sessao(a, 'vendedor')]
  for (const quem of veem) {
    usuario = quem
    for (const tipo of TIPOS) {
      const alvo = { tipo, id: a.alvos[tipo] }
      assert.deepEqual((await actions.buscarPixDoAlvo(alvo)).map(p => p.id), [esperado[tipo].pix], `${quem.papel} PIX ${tipo}`)
      assert.deepEqual((await actions.buscarConciliacoesDoAlvo(alvo)).map(c => c.id), [esperado[tipo].cartao], `${quem.papel} cartão ${tipo}`)
    }
  }
  usuario = await sessao(a, 'vendedor', { lojaId: outraLoja })
  for (const tipo of TIPOS) {
    assert.deepEqual(await actions.buscarPixDoAlvo({ tipo, id: a.alvos[tipo] }), [], `outra loja PIX ${tipo}`)
    assert.deepEqual(await actions.buscarConciliacoesDoAlvo({ tipo, id: a.alvos[tipo] }), [], `outra loja cartão ${tipo}`)
  }
})

test('buscas do alvo: alvo da Conta A visto pela Conta B responde como o inexistente, sem erro', async () => {
  const { a } = await vinculadoNaContaA()
  const b = await contaComAlvos()
  usuario = await sessao(b, 'aux_adm')
  for (const tipo of TIPOS) {
    for (const id of [a.alvos[tipo], randomUUID()]) {
      assert.deepEqual(await actions.buscarPixDoAlvo({ tipo, id }), [], `PIX ${tipo}`)
      assert.deepEqual(await actions.buscarConciliacoesDoAlvo({ tipo, id }), [], `cartão ${tipo}`)
    }
  }
})

test('alvo forjado (tipo fora da lista com id de venda real, ou id que não é uuid) vale como inexistente em todas as actions', async () => {
  const { a, pix, comoFicou } = await vinculadoNaContaA()
  const livre = await semearPixRecebido(db, a.grupoId, { valor: 1000 })
  const pagamentosAntes = (await execRows(sql`select pagamentos from vendas where id = ${a.alvos.moto}`))[0].pagamentos
  // Tipo fora da lista responde como venda; tipo da lista com id inválido, pela frase do tipo.
  const forjados: [unknown, string][] = [
    [{ tipo: 'xyz', id: a.alvos.moto }, 'Venda não encontrada'],
    [{ tipo: 'moto', id: 'venda-1' }, 'Venda não encontrada'],
    [{ tipo: 'os', id: 'os-1' }, 'Ordem de serviço não encontrada'],
  ]
  for (const [forjado, frase] of forjados) {
    const alvo = forjado as AlvoConciliacao
    const rotulo = JSON.stringify(alvo)
    const recusa = { ok: false, erro: frase }
    assert.deepEqual(await actions.buscarPixDoAlvo(alvo), [], `busca PIX ${rotulo}`)
    assert.deepEqual(await actions.buscarConciliacoesDoAlvo(alvo), [], `busca cartão ${rotulo}`)
    assert.deepEqual(await actions.vincularPixAlvoAction(livre, alvo), recusa, `vincula ${rotulo}`)
    assert.deepEqual(await actions.forcarConciliacaoAction(alvo, 0, 'PIX caiu na conta pessoal'), recusa, `força ${rotulo}`)
    assert.deepEqual(await actions.desfazerConciliacaoForcadaAction(alvo, 0), recusa, `desfaz ${rotulo}`)
  }
  assert.deepEqual(await vinculoDe(livre), LIVRE)
  assert.deepEqual(await vinculoDe(pix), comoFicou)
  assert.deepEqual((await execRows(sql`select pagamentos from vendas where id = ${a.alvos.moto}`))[0].pagamentos, pagamentosAntes)
})

// ─── Custo do PIX (#90): o que o vínculo grava e a busca pelo esperado ──────────────────────────────

const custoDoGrupo = (grupoId: string, taxa: number) => semearCustoPixDoGrupo(db, grupoId, taxa)
const custoDe = async (pixId: string) => (await execRows(sql`select valor_bruto, custo_pix, custo_pix_taxa from pix_recebimentos_mcp where id = ${pixId}`))[0]
const SEM_CUSTO = { valor_bruto: null, custo_pix: null, custo_pix_taxa: null }
const COM_CUSTO = { valor_bruto: '10000.00', custo_pix: '20.00', custo_pix_taxa: '0.002000' }

test('vincular grava o valor do PIX, o custo e a taxa do grupo nos 3 alvos, e a busca do alvo devolve os três', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.002)
  usuario = await sessao(a, 'aux_adm')
  for (const tipo of TIPOS) {
    const pix = await semearPixRecebido(db, a.grupoId, { valor: 9980 })
    assert.equal((await actions.vincularPixAlvoAction(pix, { tipo, id: a.alvos[tipo] })).ok, true, tipo)
    assert.deepEqual(await custoDe(pix), COM_CUSTO, tipo)
    const [doAlvo] = await actions.buscarPixDoAlvo({ tipo, id: a.alvos[tipo] })
    assert.deepEqual([doAlvo.valor, doAlvo.valorBruto, doAlvo.custoPix, doAlvo.custoPixTaxa], ['9980.00', '10000.00', '20.00', '0.002000'], tipo)
  }
})

test('mudar a taxa depois não muda o gravado; desvincular limpa; vincular de novo grava a taxa atual', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.002)
  usuario = await sessao(a, 'aux_adm')
  const pix = await semearPixRecebido(db, a.grupoId, { valor: 9980 })
  const alvo = { tipo: 'os' as const, id: a.alvos.os }
  assert.equal((await actions.vincularPixAlvoAction(pix, alvo)).ok, true)
  await custoDoGrupo(a.grupoId, 0.005)
  assert.deepEqual(await custoDe(pix), COM_CUSTO)
  assert.equal((await actions.desvincularPixAlvoAction(pix)).ok, true)
  assert.deepEqual(await custoDe(pix), SEM_CUSTO)
  assert.equal((await actions.vincularPixAlvoAction(pix, alvo)).ok, true)
  assert.deepEqual(await custoDe(pix), { valor_bruto: '10030.15', custo_pix: '50.15', custo_pix_taxa: '0.005000' })
})

test('TED, linha antiga sem tipo e grupo sem custo gravam o crédito inteiro, custo 0 e taxa 0', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.002)
  usuario = await sessao(a, 'aux_adm')
  const inteiro = { valor_bruto: '9980.00', custo_pix: '0.00', custo_pix_taxa: '0.000000' }
  for (const tipoOperacao of ['TED', null]) {
    const pix = await semearPixRecebido(db, a.grupoId, { valor: 9980, tipoOperacao })
    assert.equal((await actions.vincularPixAlvoAction(pix, { tipo: 'peca', id: a.alvos.peca })).ok, true)
    assert.deepEqual(await custoDe(pix), inteiro, String(tipoOperacao))
    assert.equal((await actions.desvincularPixAlvoAction(pix)).ok, true)
  }
  const semCusto = await contaComAlvos()
  usuario = await sessao(semCusto, 'aux_adm')
  const pix = await semearPixRecebido(db, semCusto.grupoId, { valor: 9980 })
  assert.equal((await actions.vincularPixAlvoAction(pix, { tipo: 'moto', id: semCusto.alvos.moto })).ok, true)
  assert.deepEqual(await custoDe(pix), inteiro)
})

test('PIX vinculado antes do custo (sem valor do PIX gravado): desvincular deixa limpo e vincular grava', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.002)
  usuario = await sessao(a, 'aux_adm')
  const pix = await semearPixRecebido(db, a.grupoId, { valor: 9980 })
  await db.execute(sql`update pix_recebimentos_mcp set tipo_correspondencia = 'venda', venda_id = ${a.alvos.moto} where id = ${pix}`)
  assert.equal((await actions.desvincularPixAlvoAction(pix)).ok, true)
  assert.deepEqual(await custoDe(pix), SEM_CUSTO)
  assert.equal((await actions.vincularPixAlvoAction(pix, { tipo: 'moto', id: a.alvos.moto })).ok, true)
  assert.deepEqual(await custoDe(pix), COM_CUSTO)
})

test('pedido forjado: valor do PIX, custo e grupo vindos da tela são ignorados; grava o calculado no servidor', async () => {
  const a = await contaComAlvos()
  const b = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.002)
  usuario = await sessao(a, 'aux_adm')
  const pix = await semearPixRecebido(db, a.grupoId, { valor: 9980 })
  const forjado = { tipo: 'moto', id: a.alvos.moto, valorBruto: 1, custoPix: 9979, custoPixTaxa: 0.9, grupoId: b.grupoId } as unknown as AlvoConciliacao
  assert.equal((await actions.vincularPixAlvoAction(pix, forjado)).ok, true)
  assert.deepEqual(await custoDe(pix), COM_CUSTO)
  assert.deepEqual(await execRows(sql`select id from pix_recebimentos_mcp where grupo_id = ${b.grupoId}`), [])
})

test('busca de PIX para o alvo: o PIX pelo esperado sem o custo, a TED e a linha sem tipo pelo cheio; busca digitada e grupo sem custo como hoje', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.002)
  usuario = await sessao(a, 'aux_adm')
  const alvo = { tipo: 'moto' as const, id: a.alvos.moto }
  const pixLiquido = await semearPixRecebido(db, a.grupoId, { valor: 9980 })
  await semearPixRecebido(db, a.grupoId, { valor: 10000 })
  const tedCheia = await semearPixRecebido(db, a.grupoId, { valor: 10000, tipoOperacao: 'TED' })
  const tedLiquida = await semearPixRecebido(db, a.grupoId, { valor: 9980, tipoOperacao: 'TED' })
  // Linha antiga, sem tipo: entra inteira, como a TED.
  const semTipoCheia = await semearPixRecebido(db, a.grupoId, { valor: 10000, tipoOperacao: null, pagadorNome: 'Pagador antigo' })
  const semTipoLiquida = await semearPixRecebido(db, a.grupoId, { valor: 9980, tipoOperacao: null })
  const ids = (l: { id: string }[]) => l.map(p => p.id).sort()
  const r = await actions.buscarPixParaOAlvo(alvo, 10000)
  assert.deepEqual([r.esperado, r.taxa, r.noGrupoAtivo], [9980, 0.002, true])
  assert.deepEqual(ids(r.pix), [pixLiquido, tedCheia, semTipoCheia].sort(), '0,20%: PIX pelo esperado, TED e sem tipo pelo cheio')
  assert.deepEqual(ids(await actions.buscarPixLivres('9980')), [pixLiquido, tedLiquida, semTipoLiquida].sort(), 'valor digitado: como hoje')
  assert.deepEqual(ids(await actions.buscarPixLivres('Pagador antigo')), [semTipoCheia], 'texto digitado: como hoje')

  const semCusto = await contaComAlvos()
  usuario = await sessao(semCusto, 'aux_adm')
  await semearPixRecebido(db, semCusto.grupoId, { valor: 9980 })
  const cheio = await semearPixRecebido(db, semCusto.grupoId, { valor: 10000 })
  const s = await actions.buscarPixParaOAlvo({ tipo: 'os', id: semCusto.alvos.os }, 10000)
  assert.deepEqual([s.esperado, s.taxa, s.noGrupoAtivo, ids(s.pix)], [null, 0, true, [cheio]], 'grupo sem custo: como hoje')
})

// ─── Tela (#90, 90b): o que a busca do PIX mostra antes de vincular ─────────────────────────────────


test('busca de PIX para o alvo: alvo de outro grupo da mesma Conta, de outra Conta, inexistente ou forjado não é do grupo ativo e não lista PIX', async () => {
  const a = await contaComAlvos()
  const suf = randomUUID()
  const outro = await semearGrupo(db, a.contaId, { prefixo: 'VP90', nome: suf, cnpj: cnpjDeTeste() })
  const lojaOutro = await semearLoja(db, outro.grupoId, 'VP90 loja ' + suf)
  const vendaOutro = await semearVendaMoto(db, { ...a.balcao, lojaId: lojaOutro }, PAGAMENTOS)
  const b = await contaComAlvos()
  await semearPixRecebido(db, a.grupoId, { valor: 10000 })
  usuario = await sessao(a, 'admin_socio', { lojaId: null, gruposAcesso: [a.grupoId, outro.grupoId] })
  grupoAtivoNoCookie = a.grupoId
  for (const alvo of [{ tipo: 'moto', id: vendaOutro }, { tipo: 'os', id: b.alvos.os }, { tipo: 'peca', id: randomUUID() }, { tipo: 'xyz', id: a.alvos.moto }] as unknown as AlvoConciliacao[]) {
    const r = await actions.buscarPixParaOAlvo(alvo, 10000)
    assert.deepEqual([r.noGrupoAtivo, r.pix], [false, []], JSON.stringify(alvo))
  }
  const r = await actions.buscarPixParaOAlvo({ tipo: 'moto', id: a.alvos.moto }, 10000)
  assert.deepEqual([r.noGrupoAtivo, r.pix.length], [true, 1])
})

test('busca de PIX para o alvo: vendedor e mecânico recebem Sem permissão', async () => {
  const a = await contaComAlvos()
  for (const papel of ['vendedor', 'mecanico']) {
    usuario = await sessao(a, papel)
    await assert.rejects(actions.buscarPixParaOAlvo({ tipo: 'moto', id: a.alvos.moto }, 1000), /Sem permissão/, papel)
  }
})

// ─── Custo do PIX por conta (#634, PR8a): no grupo no fluxo por conta, o vínculo grava o custo da conta do PIX ───────

const novaContaDoMcpai = () => `cx-${randomUUID()}`
// Os três cantos do fluxo (`grupoNoFluxoPorConta`): chave ligada, conversão feita e URL própria gravada; cada um se tira para provar o "como hoje".
async function noFluxo(g: Pick<Base, 'grupoId'>, tira: 'chave' | 'conversao' | 'url' | null = null) {
  if (tira !== 'chave') await ligarLiberacao(db, CHAVE_OPEN_FINANCE_POR_CONTA, 'todos')
  if (tira !== 'conversao') await converterGrupoNaBase(db, g)
  if (tira !== 'url') await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(`https://mcp.invalido.test/mcp/segredo-ficticio-${randomUUID()}`)} where id = ${g.grupoId}`)
}
// Conta do grupo com PIX "Sim" e o custo dela (fração como texto: '0.002' = 0,20%).
const contaComCusto = (g: Pick<Base, 'grupoId' | 'contaId'>, custo: string, o: SementeDaConta = {}) => {
  const contaMcpai = novaContaDoMcpai()
  return semearLinha(db, g, contaMcpai, { pix: true, pixCustoTaxa: custo, ...o }).then(() => contaMcpai)
}
const pixDaConta = (grupoId: string, contaId: string, valor: number, tipoOperacao?: string | null) => semearPixRecebido(db, grupoId, { valor, contaId, tipoOperacao })
const ligar = async (pix: string, a: { alvos: Record<'moto' | 'os' | 'peca', string> }, tipo: 'moto' | 'os' | 'peca' = 'moto') =>
  assert.equal((await actions.vincularPixAlvoAction(pix, { tipo, id: a.alvos[tipo] })).ok, true, `liga ${tipo}`)
const SEM_CUSTO_NO_CREDITO = (credito: string) => ({ valor_bruto: credito, custo_pix: '0.00', custo_pix_taxa: '0.000000' })
// Crédito de R$ 9.980 com custo de 0,20%: o PIX foi de R$ 10.000. Crédito de R$ 9.970 a 0,30%, de R$ 9.990 a 0,10% e de R$ 9.950 a 0,50% também.
const A_020 = COM_CUSTO
const A_030 = { valor_bruto: '10000.00', custo_pix: '30.00', custo_pix_taxa: '0.003000' }
const A_010 = { valor_bruto: '10000.00', custo_pix: '10.00', custo_pix_taxa: '0.001000' }
const A_050 = { valor_bruto: '10000.00', custo_pix: '50.00', custo_pix_taxa: '0.005000' }

test('grupo no fluxo: o vínculo grava o custo da conta do PIX, não o do grupo, nos 3 alvos', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.005)
  await noFluxo(a)
  const [x, y] = [await contaComCusto(a, '0.002'), await contaComCusto(a, '0')]
  usuario = await sessao(a, 'aux_adm')
  for (const tipo of TIPOS) {
    const pixX = await pixDaConta(a.grupoId, x, 9980)
    await ligar(pixX, a, tipo)
    assert.deepEqual(await custoDe(pixX), A_020, `conta com 0,20%: ${tipo}`)
    const pixY = await pixDaConta(a.grupoId, y, 10000)
    await ligar(pixY, a, tipo)
    assert.deepEqual(await custoDe(pixY), SEM_CUSTO_NO_CREDITO('10000.00'), `conta sem custo: ${tipo}`)
  }
})

test('grupo no fluxo: ligar pela /pix-mcp (pelo número da OS) também grava o custo da conta', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.005)
  await noFluxo(a)
  const x = await contaComCusto(a, '0.002')
  usuario = await sessao(a, 'aux_adm')
  const [{ numero }] = await execRows(sql`select numero from ordens_servico where id = ${a.alvos.os}`) as { numero: number }[]
  const pix = await pixDaConta(a.grupoId, x, 9980)
  assert.equal((await pixMcp.lancarCorrespondenciaAction(pix, 'os', String(numero))).ok, true)
  assert.deepEqual(await custoDe(pix), A_020)
})

test('grupo no fluxo: conta com "Não" e conta que sumiu da lista gravam o custo guardado nelas', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.005)
  await noFluxo(a)
  const nao = await contaComCusto(a, '0.003', { pix: false })
  const sumida = await contaComCusto(a, '0.001', { ausenteDesde: new Date('2026-12-10T12:00:00Z') })
  usuario = await sessao(a, 'aux_adm')
  const pixNao = await pixDaConta(a.grupoId, nao, 9970)
  const pixSumida = await pixDaConta(a.grupoId, sumida, 9990)
  await ligar(pixNao, a)
  await ligar(pixSumida, a, 'os')
  assert.deepEqual(await custoDe(pixNao), A_030)
  assert.deepEqual(await custoDe(pixSumida), A_010)
})

test('grupo no fluxo: PIX de conta sem linha guardada grava o custo do grupo', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.005)
  await noFluxo(a)
  await contaComCusto(a, '0.002')
  usuario = await sessao(a, 'aux_adm')
  const pix = await pixDaConta(a.grupoId, novaContaDoMcpai(), 9950)
  await ligar(pix, a)
  assert.deepEqual(await custoDe(pix), A_050)
})

test('mudar o custo da conta vale só para os vínculos novos: o já ligado guarda o da época, e ligar de novo grava o atual', async () => {
  const a = await contaComAlvos()
  await noFluxo(a)
  const x = await contaComCusto(a, '0.002')
  usuario = await sessao(a, 'aux_adm')
  const antigo = await pixDaConta(a.grupoId, x, 9980)
  await ligar(antigo, a)
  await db.execute(sql`update open_finance_contas set pix_custo_taxa = 0.003 where grupo_id = ${a.grupoId} and conta_mcpai = ${x}`)
  const novo = await pixDaConta(a.grupoId, x, 9970)
  await ligar(novo, a)
  assert.deepEqual(await custoDe(novo), A_030, 'vínculo novo: o custo atual')
  assert.deepEqual(await custoDe(antigo), A_020, 'vínculo antigo: o custo da época')
  assert.equal((await actions.desvincularPixAlvoAction(antigo)).ok, true)
  await ligar(antigo, a)
  assert.deepEqual(await custoDe(antigo), { valor_bruto: '10010.03', custo_pix: '30.03', custo_pix_taxa: '0.003000' }, 'desvinculado e ligado de novo: o custo atual')
})

test('fora do fluxo (chave desligada, grupo não convertido ou sem URL própria): custo do grupo, como hoje, mesmo com linha de custo diferente', async () => {
  for (const tira of ['chave', 'conversao', 'url'] as const) {
    const a = await contaComAlvos()
    await custoDoGrupo(a.grupoId, 0.005)
    await noFluxo(a, tira)
    const x = await contaComCusto(a, '0.002')
    usuario = await sessao(a, 'aux_adm')
    const pix = await pixDaConta(a.grupoId, x, 9950)
    await ligar(pix, a)
    assert.deepEqual(await custoDe(pix), A_050, `sem ${tira}`)
  }
})

test('isolamento: a mesma conta do mcp.ai em outro grupo da Conta e na Conta B não muda o custo do PIX do grupo ativo', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.005)
  await noFluxo(a)
  const x = await contaComCusto(a, '0.002')
  const outro = await semearGrupo(db, a.contaId, { prefixo: 'VP90', nome: randomUUID(), cnpj: cnpjDeTeste() })
  const b = await contaComAlvos()
  // A mesma conta do mcp.ai com outro custo no outro grupo e na Conta B, e uma linha de outra conta só lá: nada disso chega ao grupo ativo.
  await semearLinha(db, { grupoId: outro.grupoId, contaId: a.contaId }, x, { pix: false, pixCustoTaxa: '0.010' })
  await semearLinha(db, b, x, { pix: false, pixCustoTaxa: '0.020' })
  const soDeFora = novaContaDoMcpai()
  await semearLinha(db, { grupoId: outro.grupoId, contaId: a.contaId }, soDeFora, { pix: false, pixCustoTaxa: '0.010' })
  await semearLinha(db, b, soDeFora, { pix: false, pixCustoTaxa: '0.020' })
  usuario = await sessao(a, 'aux_adm')
  const pix = await pixDaConta(a.grupoId, x, 9980)
  const pixDeFora = await pixDaConta(a.grupoId, soDeFora, 9950)
  await ligar(pix, a)
  await ligar(pixDeFora, a, 'os')
  assert.deepEqual(await custoDe(pix), A_020, 'a linha do grupo ativo')
  assert.deepEqual(await custoDe(pixDeFora), A_050, 'sem linha no grupo ativo: custo do grupo, nunca o da linha de fora')
  assert.deepEqual(await execRows(sql`select pix_custo_taxa from open_finance_contas where conta_mcpai = ${x} and grupo_id <> ${a.grupoId} order by pix_custo_taxa`),
    [{ pix_custo_taxa: '0.010000' }, { pix_custo_taxa: '0.020000' }], 'as linhas de fora seguem como estavam')
})

test('grupo no fluxo: PIX interno não grava custo; TED e linha sem tipo gravam o crédito inteiro mesmo na conta com custo', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.005)
  await noFluxo(a)
  const x = await contaComCusto(a, '0.002')
  usuario = await sessao(a, 'aux_adm')
  const interno = await pixDaConta(a.grupoId, x, 9980)
  assert.equal((await pixMcp.lancarCorrespondenciaAction(interno, 'interna', '')).ok, true)
  assert.deepEqual(await custoDe(interno), SEM_CUSTO)
  for (const tipoOperacao of ['TED', null]) {
    const pix = await pixDaConta(a.grupoId, x, 9980, tipoOperacao)
    await ligar(pix, a, 'peca')
    assert.deepEqual(await custoDe(pix), SEM_CUSTO_NO_CREDITO('9980.00'), String(tipoOperacao))
  }
})

test('Conta B: PIX da Conta A, com o grupo da A no fluxo, recebe a mesma frase do inexistente, e nada grava', async () => {
  const a = await contaComAlvos()
  await noFluxo(a)
  const x = await contaComCusto(a, '0.002')
  const pix = await pixDaConta(a.grupoId, x, 9980)
  const b = await contaComAlvos()
  usuario = await sessao(b, 'aux_adm')
  assert.deepEqual(await actions.vincularPixAlvoAction(pix, { tipo: 'moto', id: b.alvos.moto }), PIX_NAO_ENCONTRADO)
  assert.deepEqual(await custoDe(pix), SEM_CUSTO)
  assert.deepEqual(await vinculoDe(pix), LIVRE)
})

// ─── Custo do PIX por conta (#634, PR8b): a busca do PIX do alvo procura pelo esperado de cada conta ───────────────

const idsDe = (l: { id: string }[]) => l.map(p => p.id).sort()
const ALVO_DA_BUSCA = (a: { alvos: Record<'moto' | 'os' | 'peca', string> }) => ({ tipo: 'moto' as const, id: a.alvos.moto })

test('busca no fluxo: cada PIX é procurado pelo esperado da sua conta, não pelo do grupo', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.002)
  await noFluxo(a)
  const [x, y] = [await contaComCusto(a, '0.002'), await contaComCusto(a, '0')]
  usuario = await sessao(a, 'aux_adm')
  const deX = await pixDaConta(a.grupoId, x, 9980)
  const deY = await pixDaConta(a.grupoId, y, 10000)
  const yComOEsperadoDeX = await pixDaConta(a.grupoId, y, 9980)
  const r = await actions.buscarPixParaOAlvo(ALVO_DA_BUSCA(a), 10000)
  assert.deepEqual(idsDe(r.pix), [deX, deY].sort(), 'o 9.980 da conta com custo e o 10.000 da conta sem custo; não o 9.980 da conta sem custo')
  assert.ok(!idsDe(r.pix).includes(yComOEsperadoDeX))
})

test('busca no fluxo: TED e linha sem tipo pelo valor cheio; conta sem linha pelo custo do grupo; conta com "Não" e conta que sumiu pelo custo guardado', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.005)
  await noFluxo(a)
  const x = await contaComCusto(a, '0.002')
  const nao = await contaComCusto(a, '0.003', { pix: false })
  const sumida = await contaComCusto(a, '0.001', { ausenteDesde: new Date('2026-12-10T12:00:00Z') })
  const semLinha = novaContaDoMcpai()
  usuario = await sessao(a, 'aux_adm')
  const achados = [
    await pixDaConta(a.grupoId, x, 9980), await pixDaConta(a.grupoId, nao, 9970), await pixDaConta(a.grupoId, sumida, 9990), await pixDaConta(a.grupoId, semLinha, 9950),
    await pixDaConta(a.grupoId, x, 10000, 'TED'), await pixDaConta(a.grupoId, x, 10000, null),
  ]
  // O esperado de uma conta não serve às outras, e a TED e a linha sem tipo não têm custo.
  for (const [conta, valor, tipo] of [[x, 9970], [nao, 9980], [sumida, 9980], [semLinha, 9980], [x, 9980, 'TED'], [x, 9980, null]] as [string, number, (string | null)?][]) {
    await pixDaConta(a.grupoId, conta, valor, tipo)
  }
  const r = await actions.buscarPixParaOAlvo(ALVO_DA_BUSCA(a), 10000)
  assert.deepEqual(idsDe(r.pix), achados.sort())
})

test('busca no fluxo: o que volta à tela é o de hoje quando as contas com PIX têm o mesmo custo, e custos diferentes tiram o esperado', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.005)
  await noFluxo(a)
  usuario = await sessao(a, 'aux_adm')
  const resumo = async () => { const r = await actions.buscarPixParaOAlvo(ALVO_DA_BUSCA(a), 10000); return [r.esperado, r.taxa, r.custosDiferentes, r.taxaDasContas] }
  assert.deepEqual(await resumo(), [9950, 0.005, false, false], 'nenhuma conta com PIX: o custo do grupo, como hoje')
  await contaComCusto(a, '0.002')
  await contaComCusto(a, '0.003', { pix: false })
  await contaComCusto(a, '0', { pix: false })
  assert.deepEqual(await resumo(), [9980, 0.002, false, true], 'o custo da única conta com PIX (0,2%, não o 0,5% do grupo); as contas com "Não" não contam')
  await contaComCusto(a, '0.004', { ausenteDesde: new Date('2026-12-10T12:00:00Z') })
  assert.deepEqual(await resumo(), [9980, 0.002, false, true], 'a conta sumida ainda com "Sim" não decide: nem tira o esperado único nem entra no maior custo')
  await contaComCusto(a, '0.001')
  assert.deepEqual(await resumo(), [null, 0.002, true, true], 'contas com PIX de custo diferente: sem esperado único, e o maior custo')
})

// C1 da r1 do PR9: a Conciliação e o Simulador decidem "custos diferentes" pela regra do sync (`contaEntraNoPix`): poupança e cartão com "Sim" guardado não recebem PIX.
test('busca no fluxo: conta com "Sim" que deixou de ser corrente (poupança, cartão) não decide "custos diferentes"', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.005)
  await noFluxo(a)
  usuario = await sessao(a, 'aux_adm')
  const resumo = async () => { const r = await actions.buscarPixParaOAlvo(ALVO_DA_BUSCA(a), 10000); return [r.esperado, r.taxa, r.custosDiferentes] }
  await contaComCusto(a, '0.002')
  await contaComCusto(a, '0.003', { tipo: 'poupanca' })
  await contaComCusto(a, '0.001', { tipo: 'cartao' })
  assert.deepEqual(await resumo(), [9980, 0.002, false], 'só a corrente decide: o custo único é o dela')
  await contaComCusto(a, '0.004')
  assert.deepEqual(await resumo(), [null, 0.004, true], 'duas correntes com custo diferente: aí sim')
})

// T4 do PR9: a conta com "Sim" cujo titular é loja de outra Rede não recebe PIX (o sync a tira), e então não decide "custos diferentes".
test('busca no fluxo: conta com "Sim" de titular de loja de outra Rede não conta; titular de loja da própria Rede ou sem titular conta', async () => {
  const a = await contaComAlvos()
  await custoDoGrupo(a.grupoId, 0.005)
  await noFluxo(a)
  usuario = await sessao(a, 'aux_adm')
  const resumo = async () => { const r = await actions.buscarPixParaOAlvo(ALVO_DA_BUSCA(a), 10000); return [r.esperado, r.taxa, r.custosDiferentes] }
  await contaComCusto(a, '0.002')
  const b = await contaComAlvos()
  const cnpjDeOutraRede = await cnpjDoId(db, await cnpjIdDoGrupo(db, b.grupoId))
  await contaComCusto(a, '0.001', { titularDocumento: cnpjDeOutraRede })
  assert.deepEqual(await resumo(), [9980, 0.002, false], 'a conta de titular de outra Rede fica de fora: o custo único é o da outra conta')
  await contaComCusto(a, '0.003', { titularDocumento: await cnpjDoId(db, await cnpjIdDoGrupo(db, a.grupoId)) })
  assert.deepEqual(await resumo(), [null, 0.003, true], 'titular de loja da própria Rede entra, e os custos passam a ser diferentes')
})

test('busca no fluxo: a mesma conta do mcp.ai na Conta B não muda o esperado, e o alvo de fora do grupo ativo não lista PIX', async () => {
  const a = await contaComAlvos()
  await noFluxo(a)
  const x = await contaComCusto(a, '0.002')
  const b = await contaComAlvos()
  await noFluxo(b)
  await semearLinha(db, b, x, { pix: false, pixCustoTaxa: '0.020' })
  const deB = await pixDaConta(b.grupoId, x, 9800)
  const deA = await pixDaConta(a.grupoId, x, 9980)
  usuario = await sessao(a, 'aux_adm')
  const r = await actions.buscarPixParaOAlvo(ALVO_DA_BUSCA(a), 10000)
  assert.deepEqual([r.esperado, r.taxa, r.custosDiferentes, r.taxaDasContas, idsDe(r.pix)], [9980, 0.002, false, true, [deA]])
  assert.ok(!idsDe(r.pix).includes(deB))
  for (const alvo of [{ tipo: 'moto', id: b.alvos.moto }, { tipo: 'os', id: randomUUID() }] as AlvoConciliacao[]) {
    const fora = await actions.buscarPixParaOAlvo(alvo, 10000)
    assert.deepEqual([fora.noGrupoAtivo, fora.pix], [false, []], JSON.stringify(alvo))
  }
})

test('busca fora do fluxo (chave desligada, grupo não convertido ou sem URL própria): o esperado do grupo, como hoje, mesmo com linha de custo diferente', async () => {
  for (const tira of ['chave', 'conversao', 'url'] as const) {
    const a = await contaComAlvos()
    await custoDoGrupo(a.grupoId, 0.005)
    await noFluxo(a, tira)
    const x = await contaComCusto(a, '0.002')
    await contaComCusto(a, '0')
    usuario = await sessao(a, 'aux_adm')
    const doGrupo = await pixDaConta(a.grupoId, x, 9950)
    await pixDaConta(a.grupoId, x, 9980)
    const r = await actions.buscarPixParaOAlvo(ALVO_DA_BUSCA(a), 10000)
    assert.deepEqual([r.esperado, r.taxa, r.custosDiferentes, r.taxaDasContas, idsDe(r.pix)], [9950, 0.005, false, false, [doGrupo]], `sem ${tira}`)
  }
})

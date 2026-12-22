// Teste de banco da página do Simulador (#91): cada Conta recebe só o custo do PIX do próprio grupo (no fluxo por conta, #634 PR9: o custo
// da conta do PIX, ou as contas com "Sim" quando os custos diferem). As taxas e o frete
// são da loja (#882): o admin escolhe pelo `?loja=` (o seletor só aparece com 2 lojas ou mais) e os demais papéis veem
// a loja do cadastro, mesmo com `?loja=` forjado.
// O componente de cliente é trocado por um que só escreve o que recebeu: o rodapé só aparece depois
// de escolher o modelo, o que a renderização no servidor não faz.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cifrar } from '@/lib/cripto'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { converterGrupoNaBase, semearLinha, type SementeDaConta } from '@/test/open-finance-sync-semente'
import { cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, semearCd, semearGrupo, semearLoja, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const pagina = paginaPorConta('SI091')
// Chave de teste para cifrar a URL do mcp.ai gravada no grupo (`grupoNoFluxoPorConta` só olha se ela existe).
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
type Recebido = { modelos: { nome: string; valorMinimo: string }[]; taxas: { custoPix: { taxa: number } | { contas: { rotulo: string; taxa: number }[] }; taxasCartao: Record<string, number> }; lojasFrete: { id: string }[]; isAdmin: boolean; lojaUsuarioId: string | null }
const clienteMock = mock.module('./components/simulador-client', { namedExports: {
  SimuladorClient: ({ modelos, taxas, lojasFrete, isAdmin, lojaUsuarioId }: Recebido) => createElement('div', null,
    createElement('output', { id: 'modelos' }, JSON.stringify(modelos.map(m => [m.nome, m.valorMinimo]))),
    createElement('output', { id: 'custo-pix' }, 'taxa' in taxas.custoPix ? String(taxas.custoPix.taxa) : ''),
    createElement('output', { id: 'contas-do-pix' }, 'contas' in taxas.custoPix ? JSON.stringify(taxas.custoPix.contas) : ''),
    createElement('output', { id: 'taxa-12x' }, String(taxas.taxasCartao['12'] ?? '')),
    createElement('output', { id: 'frete' }, JSON.stringify({ lojas: lojasFrete.map(l => l.id), isAdmin, lojaUsuarioId }))),
} })
after(() => clienteMock.restore())

let Pagina: typeof import('./page')['default']
const contas: Base[] = []

before(async () => {
  ;({ default: Pagina } = await import('./page'))
  contas.push(await pagina.conta('A', '00000000009101'), await pagina.conta('B', '00000000009102'), await pagina.conta('C', '00000000009103'))
  const [a, b] = contas
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${a.grupoId}, 0.002), (${b.grupoId}, 0.005)`)
})

const custoQueAPaginaPassa = async (base: Base, papel: 'admin_socio' | 'vendedor', rotulo: string) =>
  /<output id="custo-pix">([^<]*)<\/output>/.exec(await pagina.renderizarComo(Pagina, base, papel, rotulo))?.[1]

test('sócio e vendedor de cada Conta recebem só o custo do PIX do próprio grupo', async () => {
  const [a, b] = contas
  assert.equal(await custoQueAPaginaPassa(b, 'admin_socio', 'socio-b'), '0.005')
  assert.equal(await custoQueAPaginaPassa(a, 'admin_socio', 'socio-a'), '0.002')
  assert.equal(await custoQueAPaginaPassa(b, 'vendedor', 'vendedor-b'), '0.005')
  assert.equal(await custoQueAPaginaPassa(a, 'vendedor', 'vendedor-a'), '0.002')
})

test('grupo sem linha de taxas recebe 0', async () => {
  assert.equal(await custoQueAPaginaPassa(contas[2], 'admin_socio', 'socio-c'), '0')
})

// ─── Taxas e frete por loja (#882) ───────────────────────────────────────────────────────────────────────────────

const saida = (html: string, id: string) => new RegExp(`<output id="${id}">([^<]*)</output>`).exec(html)?.[1]
const seletor = (html: string) => /<select[^>]*aria-label="Loja"[^>]*>([\s\S]*?)<\/select>/.exec(html)?.[1]
const escolhidaNoSeletor = (html: string) => /<option[^>]*value="([^"]*)"[^>]*selected=""/.exec(seletor(html) ?? '')?.[1]
let chamadas = 0
const unico = (rotulo: string) => `${rotulo}-${++chamadas}`
const comLoja = (loja?: string) => () => Pagina({ searchParams: Promise.resolve({ loja }) })

// Duas lojas com 12x diferente: a da base a 9% e a segunda a 7%, no mesmo grupo e com o mesmo custo do PIX.
async function grupoComDuasLojas(nome: string, cnpj: string) {
  const base = await pagina.conta(nome, cnpj)
  const segunda = await semearLoja(pagina.db(), base.grupoId, `SI091 Segunda ${nome}`)
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${base.grupoId}, 0.003)`)
  await pagina.db().execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao) values (${base.lojaId}, '{"12": 0.09}'), (${segunda}, '{"12": 0.07}')`)
  return { base, segunda }
}

test('admin com 2 lojas: o seletor aparece, abre na primeira por nome e a loja escolhida define as taxas e o frete; o custo do PIX é o do grupo', async () => {
  const { base, segunda } = await grupoComDuasLojas('D', '00000000009104')
  const padrao = await pagina.renderizarComo(comLoja(), base, 'admin_socio', unico('socio-d'))
  assert.equal(escolhidaNoSeletor(padrao), base.lojaId)
  assert.equal(saida(padrao, 'taxa-12x'), '0.09')
  assert.equal(saida(padrao, 'custo-pix'), '0.003')
  assert.deepEqual(JSON.parse(saida(padrao, 'frete')!.replaceAll('&quot;', '"')), { lojas: [base.lojaId], isAdmin: false, lojaUsuarioId: base.lojaId })

  const daSegunda = await pagina.renderizarComo(comLoja(segunda), base, 'admin_socio', unico('socio-d'))
  assert.equal(escolhidaNoSeletor(daSegunda), segunda)
  assert.equal(saida(daSegunda, 'taxa-12x'), '0.07')
  assert.equal(saida(daSegunda, 'custo-pix'), '0.003')
  assert.deepEqual(JSON.parse(saida(daSegunda, 'frete')!.replaceAll('&quot;', '"')), { lojas: [segunda], isAdmin: false, lojaUsuarioId: segunda })
})

test('admin: ?loja= de outra Conta, CD, desativada ou lixo abre a loja padrão e não mostra a taxa da outra Conta', async () => {
  const { base } = await grupoComDuasLojas('E', '00000000009105')
  const outra = await grupoComDuasLojas('F', '00000000009106')
  await pagina.db().execute(sql`update configuracao_taxas_loja set taxas_cartao = '{"12": 0.5}' where loja_id = ${outra.segunda}`)
  const cd = await semearCd(pagina.db(), base.grupoId, 'SI091 CD E')
  const fechada = await semearLoja(pagina.db(), base.grupoId, 'SI091 Fechada E')
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${fechada}`)
  for (const pedida of [outra.segunda, outra.base.lojaId, cd, fechada, 'nao-e-uuid', '']) {
    const html = await pagina.renderizarComo(comLoja(pedida), base, 'admin_socio', unico('socio-e'))
    assert.equal(escolhidaNoSeletor(html), base.lojaId, pedida)
    assert.equal(saida(html, 'taxa-12x'), '0.09', pedida)
    assert.ok(!html.includes('0.5<'), pedida)
  }
})

test('vendedor com ?loja= de outra loja do grupo ou de outra Conta vê só a loja dele, sem seletor', async () => {
  const { base, segunda } = await grupoComDuasLojas('G', '00000000009107')
  const outra = await grupoComDuasLojas('H', '00000000009108')
  for (const [i, pedida] of [segunda, outra.base.lojaId].entries()) {
    const html = await pagina.renderizarComo(comLoja(pedida), base, 'vendedor', unico(`vendedor-g${i}`))
    assert.equal(seletor(html), undefined, pedida)
    assert.equal(saida(html, 'taxa-12x'), '0.09', pedida)
    assert.deepEqual(JSON.parse(saida(html, 'frete')!.replaceAll('&quot;', '"')), { lojas: [base.lojaId], isAdmin: false, lojaUsuarioId: base.lojaId }, pedida)
  }
})

test('admin com 1 loja: sem seletor, com as taxas da loja', async () => {
  const base = await pagina.conta('I', '00000000009109')
  await pagina.db().execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao) values (${base.lojaId}, '{"12": 0.04}')`)
  const html = await pagina.renderizarComo(comLoja(), base, 'admin_socio', unico('socio-i'))
  assert.equal(seletor(html), undefined)
  assert.equal(saida(html, 'taxa-12x'), '0.04')
})

// ─── Preço por loja (#882): o Simulador lista os modelos ativos da loja escolhida ───────────────────────────────────────

const modelosDaTela = (html: string) => JSON.parse((saida(html, 'modelos') ?? '[]').replaceAll('&quot;', '"')) as [string, string][]

test('os modelos e preços do Simulador são os da loja escolhida: admin troca pelo seletor, vendedor fica com a loja dele', async () => {
  const { base, segunda } = await grupoComDuasLojas('J', '00000000009110')
  const outra = await grupoComDuasLojas('K', '00000000009111')
  await pagina.db().execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, ativo) values
    (${base.lojaId}, 'SI091 A', 10000, true), (${base.lojaId}, 'SI091 B desativado', 11000, false),
    (${segunda}, 'SI091 A', 20000, true), (${segunda}, 'SI091 C só da segunda', 21000, true),
    (${outra.base.lojaId}, 'SI091 D da outra Conta', 99999, true)`)
  const daBase = await pagina.renderizarComo(comLoja(), base, 'admin_socio', unico('socio-j'))
  assert.deepEqual(modelosDaTela(daBase), [['SI091 A', '10000.00']])
  const daSegunda = await pagina.renderizarComo(comLoja(segunda), base, 'admin_socio', unico('socio-j'))
  assert.deepEqual(modelosDaTela(daSegunda), [['SI091 A', '20000.00'], ['SI091 C só da segunda', '21000.00']])
  // Loja de outra Conta no ?loja= cai na loja padrão: nada do preço da outra Conta chega ao HTML.
  const forjada = await pagina.renderizarComo(comLoja(outra.base.lojaId), base, 'admin_socio', unico('socio-j'))
  assert.deepEqual(modelosDaTela(forjada), [['SI091 A', '10000.00']])
  assert.ok(!forjada.includes('99999'))
  // Vendedor da base com ?loja= da segunda: vê só a dele.
  const vendedor = await pagina.renderizarComo(comLoja(segunda), base, 'vendedor', unico('vendedor-j'))
  assert.deepEqual(modelosDaTela(vendedor), [['SI091 A', '10000.00']])
})

// ─── Loja do cadastro fora do seletor (#916): desativada ou CD não vende, e a lista fica vazia ────────────────────────

test('vendedor com a loja do cadastro desativada ou CD vê a lista vazia, sem o preço dela nem o da outra loja', async () => {
  const { base, segunda } = await grupoComDuasLojas('L', '00000000009112')
  const cd = await semearCd(pagina.db(), base.grupoId, 'SI091 CD L')
  await pagina.db().execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, ativo) values
    (${base.lojaId}, 'SI091 DA DESATIVADA', 31000, true), (${cd}, 'SI091 DO CD', 32000, true), (${segunda}, 'SI091 DA SEGUNDA', 33000, true)`)
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${base.lojaId}`)
  // A sessão do teste não leva o tipo da loja, que na produção já barra o CD no menu: aqui o CD prova só a escolha da loja da tela.
  for (const [i, usuarioDaLoja] of [base, { ...base, lojaId: cd }].entries()) {
    const html = await pagina.renderizarComo(comLoja(segunda), usuarioDaLoja, 'vendedor', unico(`vendedor-l${i}`))
    assert.deepEqual(modelosDaTela(html), [], String(i))
    for (const texto of ['31000', '32000', '33000', 'SI091 DA SEGUNDA']) assert.ok(!html.includes(texto), `${i} ${texto}`)
  }
})

// ─── Custo do PIX por conta (#634, PR9): no grupo no fluxo por conta, o Simulador usa o custo da conta do PIX ──────────────────

const CHAVE = CHAVE_OPEN_FINANCE_POR_CONTA
const contasDoPix = (html: string) => {
  const texto = saida(html, 'contas-do-pix')
  return texto ? (JSON.parse(texto.replaceAll('&quot;', '"')) as { rotulo: string; taxa: number }[]) : null
}
// Os três cantos do fluxo (`grupoNoFluxoPorConta`): chave ligada, conversão feita e URL própria gravada; cada um se tira para provar o "como hoje".
async function noFluxo(g: Pick<Base, 'grupoId'>, tira: 'chave' | 'conversao' | 'url' | null = null) {
  if (tira !== 'chave') await ligarLiberacao(pagina.db(), CHAVE, 'todos')
  if (tira !== 'conversao') await converterGrupoNaBase(pagina.db(), g)
  if (tira !== 'url') await pagina.db().execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(`https://mcp.invalido.test/mcp/segredo-ficticio-${randomUUID()}`)} where id = ${g.grupoId}`)
}
const idDoMcpai = () => `cx-${randomUUID()}`
const comSim = (g: Pick<Base, 'grupoId' | 'contaId'>, banco: string, final: string | null, custo: string, o: SementeDaConta = {}) =>
  semearLinha(pagina.db(), g, idDoMcpai(), { banco, final, pix: true, pixCustoTaxa: custo, ...o })
// A trava segura cada teste e é solta antes do `after` do paginaPorConta: o pool só fecha quando não há cliente emprestado.
async function comChaveDesligada(corpo: () => Promise<void>) {
  const soltar = await travarChaveDeTeste()
  try {
    await desligarLiberacao(pagina.db(), CHAVE)
    await corpo()
  } finally {
    await desligarLiberacao(pagina.db(), CHAVE)
    await soltar()
  }
}
const abrir = (base: Base, papel: 'admin_socio' | 'admin_geral' | 'aux_adm' | 'vendedor') =>
  pagina.renderizarComo(comLoja(), base, papel, unico(`${papel}-pix`))
const PERGUNTA_DAS_DUAS = [
  { rotulo: 'final 1111 · custo 0,20% · SI091 Banco X', taxa: 0.002 },
  { rotulo: 'final 2222 · custo 0,00% · SI091 Banco Y', taxa: 0 },
]

test('no fluxo, contas "Sim" com custos diferentes: a página manda as contas (final, custo e banco, pelo banco), sem o custo do grupo, aos quatro papéis do Simulador', () => comChaveDesligada(async () => {
  const a = await pagina.conta('M', '00000000009113')
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${a.grupoId}, 0.005)`)
  await noFluxo(a)
  await comSim(a, 'SI091 Banco Y', '2222', '0')
  await comSim(a, 'SI091 Banco X', '1111', '0.002')
  for (const papel of ['admin_geral', 'admin_socio', 'aux_adm', 'vendedor'] as const) {
    const html = await abrir(a, papel)
    assert.deepEqual(contasDoPix(html), PERGUNTA_DAS_DUAS, papel)
    assert.equal(saida(html, 'custo-pix'), '', papel)
    assert.ok(!html.includes('cx-'), `${papel}: nenhum id do mcp.ai chega ao navegador`)
  }
}))

test('no fluxo, contas "Sim" com o mesmo custo (diferente do grupo): esse custo, sem pergunta', () => comChaveDesligada(async () => {
  const a = await pagina.conta('N', '00000000009114')
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${a.grupoId}, 0.005)`)
  await noFluxo(a)
  await comSim(a, 'SI091 Banco X', '1111', '0.002')
  await comSim(a, 'SI091 Banco Y', '2222', '0.002')
  const html = await abrir(a, 'vendedor')
  assert.deepEqual([saida(html, 'custo-pix'), contasDoPix(html)], ['0.002', null])
}))

test('no fluxo, sem conta "Sim" (só "Não", sumida, poupança ou cartão): o custo do grupo, sem pergunta; a sumida e a "Não" não viram opção nem decidem o custo', () => comChaveDesligada(async () => {
  const a = await pagina.conta('O', '00000000009115')
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${a.grupoId}, 0.005)`)
  await noFluxo(a)
  await comSim(a, 'SI091 Banco N', '3333', '0.001', { pix: false })
  await comSim(a, 'SI091 Banco S', '4444', '0.003', { ausenteDesde: new Date('2026-12-10T12:00:00Z') })
  await comSim(a, 'SI091 Banco P', '5555', '0.004', { tipo: 'poupanca', pix: false })
  await comSim(a, 'SI091 Banco C', '6666', '0.004', { tipo: 'cartao', pix: false })
  const sem = await abrir(a, 'vendedor')
  assert.deepEqual([saida(sem, 'custo-pix'), contasDoPix(sem)], ['0.005', null])
  // A sumida com "Sim" e custo diferente não vira opção: só as duas presentes, iguais, decidem.
  await comSim(a, 'SI091 Banco X', '1111', '0.002')
  await comSim(a, 'SI091 Banco Y', '2222', '0.002')
  const com = await abrir(a, 'vendedor')
  assert.deepEqual([saida(com, 'custo-pix'), contasDoPix(com)], ['0.002', null])
}))

// A conta que o banco passa a mandar como poupança ou cartão segue com o "Sim" guardado (o upsert da leitura só reescreve o tipo), mas o sync não a lê: não recebe PIX aqui.
test('conta com "Sim" que deixou de ser corrente (poupança, cartão) não vira opção nem decide o custo', () => comChaveDesligada(async () => {
  const a = await pagina.conta('S', cnpjDeTeste())
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${a.grupoId}, 0.005)`)
  await noFluxo(a)
  await comSim(a, 'SI091 Banco X', '1111', '0.002')
  await comSim(a, 'SI091 Banco P', '5555', '0.004', { tipo: 'poupanca' })
  await comSim(a, 'SI091 Banco C', '6666', '0.001', { tipo: 'cartao' })
  const unica = await abrir(a, 'vendedor')
  assert.deepEqual([saida(unica, 'custo-pix'), contasDoPix(unica)], ['0.002', null], 'sobra uma conta corrente: o custo dela, sem pergunta')
  await comSim(a, 'SI091 Banco Z', '3333', '0.003')
  const duas = await abrir(a, 'vendedor')
  assert.deepEqual(contasDoPix(duas)?.map(c => c.rotulo), ['final 1111 · custo 0,20% · SI091 Banco X', 'final 3333 · custo 0,30% · SI091 Banco Z'])
  assert.ok(!duas.includes('Banco P') && !duas.includes('Banco C'))
}))

test('conta "Sim" de titular de loja de outra Rede não vira opção nem decide o custo', () => comChaveDesligada(async () => {
  const a = await pagina.conta('P', '00000000009116')
  const outraRede = await pagina.conta('Q', '00000000009117')
  const cnpjDaOutra = await cnpjDoId(pagina.db(), await cnpjIdDoGrupo(pagina.db(), outraRede.grupoId))
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${a.grupoId}, 0.005)`)
  await noFluxo(a)
  await comSim(a, 'SI091 Banco X', '1111', '0.002')
  await comSim(a, 'SI091 Banco Do Outro', '9999', '0.001', { titularDocumento: cnpjDaOutra })
  const unica = await abrir(a, 'vendedor')
  assert.deepEqual([saida(unica, 'custo-pix'), contasDoPix(unica)], ['0.002', null], 'sobra uma conta: o custo dela, sem pergunta')
  await comSim(a, 'SI091 Banco Z', '3333', '0.003')
  const duas = await abrir(a, 'vendedor')
  assert.deepEqual(contasDoPix(duas)?.map(c => c.rotulo), ['final 1111 · custo 0,20% · SI091 Banco X', 'final 3333 · custo 0,30% · SI091 Banco Z'])
  assert.ok(!duas.includes('Banco Do Outro'))
}))

test('fora do fluxo (chave desligada, grupo não convertido ou sem URL própria): o custo do grupo, sem pergunta, mesmo com contas de custo diferente guardadas', () => comChaveDesligada(async () => {
  for (const tira of ['chave', 'conversao', 'url'] as const) {
    const a = await pagina.conta(`R-${tira}`, cnpjDeTeste())
    await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${a.grupoId}, 0.005)`)
    await noFluxo(a, tira)
    await comSim(a, 'SI091 Banco X', '1111', '0.002')
    await comSim(a, 'SI091 Banco Y', '2222', '0')
    const html = await abrir(a, 'vendedor')
    assert.deepEqual([saida(html, 'custo-pix'), contasDoPix(html)], ['0.005', null], `sem ${tira}`)
  }
}))

test('Conta B (e outro grupo da Conta A): a mesma conta do mcp.ai e as contas de fora não chegam às opções de A, e as de A não chegam a B', () => comChaveDesligada(async () => {
  const a = await pagina.conta('S', '00000000009118')
  const b = await pagina.conta('T', '00000000009119')
  const outroDaA = await semearGrupo(pagina.db(), a.contaId, { prefixo: 'SI091', nome: `Outro da A ${randomUUID().slice(0, 6)}`, cnpj: cnpjDeTeste() })
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${a.grupoId}, 0.005), (${b.grupoId}, 0.007)`)
  await noFluxo(a)
  await noFluxo(b)
  const x = idDoMcpai()
  await semearLinha(pagina.db(), a, x, { banco: 'SI091 Banco X', final: '1111', pix: true, pixCustoTaxa: '0.002' })
  await comSim(a, 'SI091 Banco Y', '2222', '0')
  // A mesma conta do mcp.ai na B (sem "Sim": o índice da 0249 só deixa um) e contas "Sim" próprias da B e de outro grupo da A.
  await semearLinha(pagina.db(), b, x, { banco: 'SI091 Banco Reservado da B', final: '8888', pix: false, pixCustoTaxa: '0.020' })
  await comSim(b, 'SI091 Banco da B 1', '7771', '0.004')
  await comSim(b, 'SI091 Banco da B 2', '7772', '0.006')
  await comSim({ grupoId: outroDaA.grupoId, contaId: a.contaId }, 'SI091 Banco do Outro Grupo', '6666', '0.009')
  const daA = await abrir(a, 'vendedor')
  assert.deepEqual(contasDoPix(daA), PERGUNTA_DAS_DUAS)
  for (const de of ['da B', 'Reservado', 'Outro Grupo', '0,40%', '0,60%', '0,90%', '2,00%']) assert.ok(!daA.includes(de), `A não vê ${de}`)
  const daB = await abrir(b, 'vendedor')
  assert.deepEqual(contasDoPix(daB)?.map(c => c.rotulo), ['final 7771 · custo 0,40% · SI091 Banco da B 1', 'final 7772 · custo 0,60% · SI091 Banco da B 2'])
  for (const de of ['Banco X', 'Banco Y', 'Outro Grupo', '0,20%']) assert.ok(!daB.includes(de), `B não vê ${de}`)
}))

test('mecânico não abre o Simulador, como antes', () => comChaveDesligada(async () => {
  const a = await pagina.conta('U', '00000000009120')
  await assert.rejects(pagina.renderizarComo(comLoja(), a, 'mecanico' as 'vendedor', unico('mecanico-pix')), /redirect \/dashboard/)
}))

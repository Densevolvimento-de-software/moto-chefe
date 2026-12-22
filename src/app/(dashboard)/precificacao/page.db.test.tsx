// Teste de banco da página da Precificação: cada Conta vê só o custo do PIX do próprio grupo (#89) e só as
// lojas ativas do próprio grupo no bloco da entrada mínima da reserva (#283). As taxas e o padrão do Simulador
// são da loja escolhida no seletor (#882), que só aparece com 2 lojas ou mais.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { colocarNoFluxo, comChaveDoOpenFinance } from '@/test/open-finance-sync-semente'
import { semearCd, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'
import { ENTRADA_MINIMA_PADRAO_PCT } from '@/lib/entrada-minima-reserva'

const pagina = paginaPorConta('PP089')
// Chave de teste para cifrar a URL do mcp.ai gravada no grupo (`grupoNoFluxoPorConta` só olha se ela existe).
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
let Pagina: typeof import('./page')['default']
const contas: Base[] = []

before(async () => {
  ;({ default: Pagina } = await import('./page'))
  // C não tem linha em configuracao_taxas.
  contas.push(await pagina.conta('A', '00000000008901'), await pagina.conta('B', '00000000008902'), await pagina.conta('C', '00000000008903'))
  const [a, b] = contas
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${a.grupoId}, 0.002), (${b.grupoId}, 0.005)`)
})

async function abrirComoSocio(base: Base, rotulo: string) {
  const html = await pagina.renderizarComo(Pagina, base, 'admin_socio', rotulo)
  const campo = /<input[^>]*\bid="custo-pix"[^>]*>/.exec(html)?.[0] ?? ''
  return /\bvalue="([^"]*)"/.exec(campo)?.[1]
}

test('o sócio de cada Conta vê só o custo do PIX do próprio grupo', async () => {
  const [a, b] = contas
  assert.equal(await abrirComoSocio(b, 'socio-b'), '0,5')
  assert.equal(await abrirComoSocio(a, 'socio-a'), '0,2')
})

test('grupo sem taxas cadastradas abre o custo do PIX vazio, como 0', async () => {
  assert.equal(await abrirComoSocio(contas[2], 'socio-c'), '')
})

const campoDaLoja = (html: string, loja: string) => {
  const campo = new RegExp(`<input[^>]*aria-label="Entrada mínima da loja ${loja}"[^>]*>`).exec(html)?.[0]
  return campo && /\bvalue="([^"]*)"/.exec(campo)?.[1]
}

test('o bloco da entrada mínima lista só as lojas ativas do grupo, com a porcentagem de cada uma', async () => {
  const d = await pagina.conta('D', '00000000008904')
  const e = await pagina.conta('E', '00000000008905')
  const exec = pagina.db().execute.bind(pagina.db())
  const centro = await semearLoja(pagina.db(), d.grupoId, 'PP089 Loja Centro D')
  await semearLoja(pagina.db(), d.grupoId, 'PP089 Loja Norte D')
  const fechada = await semearLoja(pagina.db(), d.grupoId, 'PP089 Loja Fechada D')
  await semearLoja(pagina.db(), e.grupoId, 'PP089 Loja Centro E')
  await exec(sql`update lojas set entrada_minima_reserva_pct = 20 where id = ${centro}`)
  await exec(sql`update lojas set ativa = false, entrada_minima_reserva_pct = 5 where id = ${fechada}`)
  const html = await pagina.renderizarComo(Pagina, d, 'admin_socio', 'socio-d')
  assert.equal(campoDaLoja(html, 'PP089 Loja Centro D'), '20')
  assert.equal(campoDaLoja(html, 'PP089 Loja Norte D'), '30')
  assert.equal(campoDaLoja(html, 'PP089 Loja Fechada D'), undefined)
  assert.equal(campoDaLoja(html, 'PP089 Loja Centro E'), undefined)
})

test('o bloco da entrada mínima não lista o CD, que não reserva moto (#631)', async () => {
  const f = await pagina.conta('F', '00000000008906')
  await semearLoja(pagina.db(), f.grupoId, 'PP089 Loja Centro F')
  await semearCd(pagina.db(), f.grupoId, 'PP089 CD F')
  const html = await pagina.renderizarComo(Pagina, f, 'admin_socio', 'socio-f')
  assert.equal(campoDaLoja(html, 'PP089 Loja Centro F'), '30')
  assert.equal(campoDaLoja(html, 'PP089 CD F'), undefined)
})

test('o padrão da loja no banco é o da constante que a tela usa no rodapé', async () => {
  const [coluna] = ((await pagina.db().execute(sql`select column_default from information_schema.columns
    where table_name = 'lojas' and column_name = 'entrada_minima_reserva_pct'`)) as unknown as { rows: { column_default: string }[] }).rows
  assert.equal(Number(coluna.column_default), ENTRADA_MINIMA_PADRAO_PCT)
})

// ─── Taxas por loja (#882) ───────────────────────────────────────────────────────────────────────────────────────

let chamadas = 0
const unico = (rotulo: string) => `${rotulo}-${++chamadas}`
const comLoja = (loja?: string) => () => Pagina({ searchParams: Promise.resolve({ loja }) })
// Padrão marcado na tela (o botão de rádio selecionado) e opções do seletor de loja.
const padraoMarcado = (html: string) => /<button[^>]*role="radio"[^>]*aria-checked="true"[^>]*>([^<]*)<\/button>/.exec(html)?.[1]
const seletor = (html: string) => /<select[^>]*aria-label="Loja"[^>]*>([\s\S]*?)<\/select>/.exec(html)?.[1]
const nomesDoSeletor = (html: string) => [...(seletor(html) ?? '').matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map(m => m[1])
const escolhidaNoSeletor = (html: string) => /<option[^>]*value="([^"]*)"[^>]*selected=""/.exec(seletor(html) ?? '')?.[1]

async function grupoComDuasLojas(nome: string, cnpj: string) {
  const base = await pagina.conta(nome, cnpj)
  const segunda = await semearLoja(pagina.db(), base.grupoId, `PP089 Segunda ${nome}`)
  // A primeira por nome é a da base ("Loja PP089 nome"): taxas; a segunda: avista_12x.
  await pagina.db().execute(sql`insert into configuracao_taxas_loja (loja_id, padrao_simulador) values (${base.lojaId}, 'taxas'), (${segunda}, 'avista_12x')`)
  return { base, segunda }
}

test('grupo com 2 lojas: o seletor lista as lojas ativas, abre na primeira por nome e mostra o padrão dela', async () => {
  const { base, segunda } = await grupoComDuasLojas('G', '00000000008907')
  const html = await pagina.renderizarComo(comLoja(), base, 'admin_socio', unico('socio-g'))
  assert.deepEqual(nomesDoSeletor(html), [`Loja PP089 G`, 'PP089 Segunda G'])
  assert.equal(escolhidaNoSeletor(html), base.lojaId)
  assert.equal(padraoMarcado(html), 'Taxas do cartão')
  const daSegunda = await pagina.renderizarComo(comLoja(segunda), base, 'admin_socio', unico('socio-g'))
  assert.equal(escolhidaNoSeletor(daSegunda), segunda)
  assert.equal(padraoMarcado(daSegunda), 'À vista + 12x fixo')
})

test('?loja= de outra Conta, de outro grupo ou lixo abre a loja padrão e não mostra nada da outra Conta', async () => {
  const { base } = await grupoComDuasLojas('H', '00000000008908')
  const outra = await grupoComDuasLojas('I', '00000000008909')
  for (const pedida of [outra.segunda, outra.base.lojaId, 'nao-e-uuid', '']) {
    const html = await pagina.renderizarComo(comLoja(pedida), base, 'admin_socio', unico('socio-h'))
    assert.equal(escolhidaNoSeletor(html), base.lojaId, pedida)
    assert.equal(padraoMarcado(html), 'Taxas do cartão', pedida)
    assert.ok(!html.includes('Segunda I'), pedida)
  }
})

test('o seletor não lista o CD nem a loja desativada, e a página nunca abre numa delas', async () => {
  const { base, segunda } = await grupoComDuasLojas('J', '00000000008910')
  const cd = await semearCd(pagina.db(), base.grupoId, 'PP089 CD J')
  const fechada = await semearLoja(pagina.db(), base.grupoId, 'PP089 Fechada J')
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${fechada}`)
  for (const pedida of [cd, fechada]) {
    const html = await pagina.renderizarComo(comLoja(pedida), base, 'admin_socio', unico('socio-j'))
    assert.deepEqual(nomesDoSeletor(html), [`Loja PP089 J`, 'PP089 Segunda J'], pedida)
    assert.equal(escolhidaNoSeletor(html), base.lojaId, pedida)
  }
  assert.ok(segunda)
})

test('grupo com uma loja: sem seletor, e as taxas são as da loja', async () => {
  const base = await pagina.conta('K', '00000000008911')
  await pagina.db().execute(sql`insert into configuracao_taxas_loja (loja_id, padrao_simulador) values (${base.lojaId}, 'avista_12x')`)
  const html = await pagina.renderizarComo(comLoja(), base, 'admin_socio', unico('socio-k'))
  assert.equal(seletor(html), undefined)
  assert.equal(padraoMarcado(html), 'À vista + 12x fixo')
})

test('grupo sem loja ativa: aviso e nenhum formulário de taxas', async () => {
  const base = await pagina.conta('L', '00000000008912')
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${base.lojaId}`)
  const html = await pagina.renderizarComo(comLoja(), base, 'admin_socio', unico('socio-l'))
  assert.match(html, /não tem loja ativa/)
  assert.equal(padraoMarcado(html), undefined)
  assert.equal(/id="custo-pix"/.test(html), false)
})

// ─── Preço por loja (#882): a lista de modelos é a da loja escolhida ──────────────────────────────────────────────

const linhaDoModelo = (html: string, nome: string) => html.includes(nome)

test('os preços mostrados são os da loja escolhida; modelo e preço de outra loja ou de outra Conta não chegam ao HTML', async () => {
  const { base, segunda } = await grupoComDuasLojas('M', '00000000008913')
  const outra = await grupoComDuasLojas('N', '00000000008914')
  await pagina.db().execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, ativo) values
    (${base.lojaId}, 'PP089 PRECO DA BASE', 10000, true), (${segunda}, 'PP089 PRECO DA SEGUNDA', 20000, true),
    (${outra.base.lojaId}, 'PP089 PRECO DA OUTRA CONTA', 99999, true)`)
  const daBase = await pagina.renderizarComo(comLoja(), base, 'admin_socio', unico('socio-m'))
  assert.equal(linhaDoModelo(daBase, 'PP089 PRECO DA BASE'), true)
  assert.equal(linhaDoModelo(daBase, 'PP089 PRECO DA SEGUNDA'), false)
  const daSegunda = await pagina.renderizarComo(comLoja(segunda), base, 'admin_socio', unico('socio-m'))
  assert.equal(linhaDoModelo(daSegunda, 'PP089 PRECO DA SEGUNDA'), true)
  assert.equal(linhaDoModelo(daSegunda, 'PP089 PRECO DA BASE'), false)
  const forjada = await pagina.renderizarComo(comLoja(outra.base.lojaId), base, 'admin_socio', unico('socio-m'))
  assert.equal(linhaDoModelo(forjada, 'PP089 PRECO DA OUTRA CONTA'), false)
  assert.equal(linhaDoModelo(forjada, 'PP089 PRECO DA BASE'), true)
})

// ─── Quem não é admin e tem a loja do cadastro fora do seletor (#916) ─────────────────────────────────────────────

const AVISO_SEM_LOJA = /Sua loja está desativada ou é um CD/
const comPapelExtra = (base: Base, rotulo: string, pedida?: string) =>
  pagina.renderizarComo(comLoja(pedida), base, 'vendedor', unico(rotulo), ['admin_socio'])
// Nada de formulário, de padrão de taxas, de seletor nem de nome de loja no lugar do aviso.
function assertSoOAviso(html: string, ...proibidos: string[]) {
  assert.match(html, AVISO_SEM_LOJA)
  assert.doesNotMatch(html, /não tem loja ativa/)
  assert.equal(padraoMarcado(html), undefined)
  assert.equal(/id="custo-pix"/.test(html), false)
  assert.equal(seletor(html), undefined)
  for (const texto of proibidos) assert.ok(!html.includes(texto), texto)
}

test('papel extra com a loja do cadastro desativada: a página abre com o aviso, sem taxas e sem nada de outra loja, com ou sem ?loja=', async () => {
  const { base, segunda } = await grupoComDuasLojas('O', '00000000008915')
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${base.lojaId}`)
  await pagina.db().execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, ativo) values (${segunda}, 'PP089 PRECO SO DA SEGUNDA', 20000, true)`)
  for (const pedida of [undefined, segunda, '']) {
    assertSoOAviso(await comPapelExtra(base, 'vendedor-o', pedida), 'PP089 Segunda O', 'PP089 PRECO SO DA SEGUNDA')
  }
})

test('papel extra com o CD como loja do cadastro: a mesma página com o aviso (a sessão do teste não leva o tipo da loja, que na produção já barra o CD no menu)', async () => {
  const { base } = await grupoComDuasLojas('P', '00000000008916')
  const cd = await semearCd(pagina.db(), base.grupoId, 'PP089 CD P')
  assertSoOAviso(await comPapelExtra({ ...base, lojaId: cd }, 'vendedor-p'), 'PP089 CD P', 'PP089 Segunda P')
})

test('loja do cadastro desativada: nada da outra Conta chega ao HTML, nem com o ?loja= dela', async () => {
  const { base } = await grupoComDuasLojas('Q', '00000000008917')
  const outra = await grupoComDuasLojas('R', '00000000008918')
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${base.lojaId}`)
  await pagina.db().execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, ativo) values (${outra.base.lojaId}, 'PP089 PRECO DA OUTRA CONTA R', 99999, true)`)
  for (const pedida of [outra.base.lojaId, outra.segunda]) {
    assertSoOAviso(await comPapelExtra(base, 'vendedor-q', pedida), 'PP089 Segunda R', 'Loja PP089 R', 'PP089 PRECO DA OUTRA CONTA R', '99999')
  }
})

test('papel extra com a loja do cadastro ativa: abre na loja dele, com as taxas e os preços dela, mesmo com o ?loja= de outra do grupo', async () => {
  const { base, segunda } = await grupoComDuasLojas('S', '00000000008919')
  await pagina.db().execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, ativo) values
    (${base.lojaId}, 'PP089 PRECO DA BASE S', 10000, true), (${segunda}, 'PP089 PRECO DA SEGUNDA S', 20000, true)`)
  for (const pedida of [undefined, base.lojaId]) {
    const html = await comPapelExtra({ ...base, lojaId: segunda }, 'vendedor-s', pedida)
    assert.equal(padraoMarcado(html), 'À vista + 12x fixo')
    assert.equal(linhaDoModelo(html, 'PP089 PRECO DA SEGUNDA S'), true)
    assert.equal(linhaDoModelo(html, 'PP089 PRECO DA BASE S'), false)
    assert.equal(seletor(html), undefined)
  }
})

test('liberação individual (módulo extra) em vez de papel extra: a mesma página, com o aviso se a loja está desativada', async () => {
  const { base } = await grupoComDuasLojas('T', '00000000008920')
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${base.lojaId}`)
  const id = await semearUsuario(pagina.db(), base, { papel: 'vendedor', rotulo: 'vendedor-t' })
  pagina.entrar({ id, papel: 'vendedor', lojaId: base.lojaId, gruposAcesso: [], contaId: base.contaId, grupoLiberado: null, papeisExtras: [], modulosExtras: ['precificacao'] })
  assertSoOAviso(renderToStaticMarkup(createElement('div', null, await Pagina())))
})

// ─── Custo do PIX por conta (#634, PR10a): no grupo no fluxo por conta a aba PIX só diz que o custo é por conta ──────────────

const FRASE_POR_CONTA = 'O custo do PIX agora é por conta, na página do Open Finance do grupo, em Admin &gt; Grupos.'
const comCustoNoGrupo = async (nome: string, cnpj: string, custo: string) => {
  const base = await pagina.conta(nome, cnpj)
  await pagina.db().execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${base.grupoId}, ${custo})`)
  return base
}
const abrir = (base: Base, papel: 'admin_socio' | 'admin_geral', rotulo: string) => pagina.renderizarComo(comLoja(), base, papel, unico(rotulo))
// A frase vai com `>` escapado no HTML do servidor; "Como fica um PIX" é o título do exemplo.
const soAFrase = (html: string) => assert.ok(html.includes(FRASE_POR_CONTA) && !/id="custo-pix"/.test(html) && !html.includes('Como fica um PIX'))

test('grupo no fluxo por conta: sócio e Admin Geral veem a aba PIX só com a frase, sem o campo, o exemplo nem o custo do grupo', () => comChaveDoOpenFinance(pagina.db(), async () => {
  const a = await comCustoNoGrupo('U', '00000000008921', '0.003')
  await colocarNoFluxo(pagina.db(), a)
  for (const papel of ['admin_socio', 'admin_geral'] as const) {
    const html = await abrir(a, papel, `${papel}-u`)
    soAFrase(html)
    assert.ok(!html.includes('0,3'), papel)
  }
}))

test('grupo no fluxo por conta com o padrão à vista + 12x: o card recolhido não fala em custo do PIX', () => comChaveDoOpenFinance(pagina.db(), async () => {
  const a = await comCustoNoGrupo('V', '00000000008922', '0.003')
  await colocarNoFluxo(pagina.db(), a)
  await pagina.db().execute(sql`insert into configuracao_taxas_loja (loja_id, padrao_simulador) values (${a.lojaId}, 'avista_12x')`)
  const html = await abrir(a, 'admin_socio', 'socio-v')
  assert.match(html, /Frete e imposto continuam valendo\./)
  assert.doesNotMatch(html, /custo do PIX/i)
}))

test('fora do fluxo (chave desligada, grupo não convertido ou sem URL própria): o campo, o exemplo e o custo do grupo como sempre', async () => {
  for (const [i, tira] of (['chave', 'conversao', 'url'] as const).entries()) {
    await comChaveDoOpenFinance(pagina.db(), async () => {
      const a = await comCustoNoGrupo(`W${i}`, `0000000000892${3 + i}`, '0.003')
      await colocarNoFluxo(pagina.db(), a, tira)
      const html = await abrir(a, 'admin_socio', `socio-w${i}`)
      assert.ok(!html.includes(FRASE_POR_CONTA), tira)
      assert.match(/<input[^>]*\bid="custo-pix"[^>]*>/.exec(html)?.[0] ?? '', /\bvalue="0,3"/, tira)
      assert.ok(html.includes('Como fica um PIX'), tira)
    })
  }
})

test('Conta B no fluxo e Conta A fora: cada uma vê o próprio estado, e a de A não recebe nada da de B', () => comChaveDoOpenFinance(pagina.db(), async () => {
  const a = await comCustoNoGrupo('X', '00000000008926', '0.002')
  const b = await comCustoNoGrupo('Y', '00000000008927', '0.007')
  await colocarNoFluxo(pagina.db(), b)
  const daA = await abrir(a, 'admin_socio', 'socio-x')
  assert.match(/<input[^>]*\bid="custo-pix"[^>]*>/.exec(daA)?.[0] ?? '', /\bvalue="0,2"/)
  assert.ok(!daA.includes(FRASE_POR_CONTA) && !daA.includes('0,7'))
  soAFrase(await abrir(b, 'admin_socio', 'socio-y'))
}))

test('grupo no fluxo por conta: aux_adm e vendedor seguem fora da Precificação', () => comChaveDoOpenFinance(pagina.db(), async () => {
  const a = await comCustoNoGrupo('Z', '00000000008928', '0.003')
  await colocarNoFluxo(pagina.db(), a)
  for (const papel of ['aux_adm', 'vendedor'] as const) {
    await assert.rejects(pagina.renderizarComo(comLoja(), a, papel, unico(`${papel}-z`)), /redirect \/dashboard/, papel)
  }
}))

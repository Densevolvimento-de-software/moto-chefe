// Teste de banco da página /admin/lojas (#632, PR4), contra o Postgres descartável: quem abre (o admin_geral edita; o admin_socio e o
// admin_rede só leem; os demais voltam ao Dashboard), o que cada um vê e o que a página manda aos diálogos (por grupo, se a chave
// grupo_varios_cnpjs vale e os CNPJs). Só a fronteira de fora é simulada (sessão, cookies e redirect do Next, em `paginaPorConta`) e
// os dois diálogos de cliente, trocados por um que escreve as props que recebem; a lista, os papéis e a chave rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, idDoInsert, semearGrupo } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const PREFIXO = 'LOJ632P'
const CHAVE = 'grupo_varios_cnpjs'
const pagina = paginaPorConta(PREFIXO)
const stubs = [
  mock.module('./components/nova-loja-dialog', { namedExports: { NovaLojaDialog: (props: object) => createElement('output', { id: 'nova' }, JSON.stringify(props)) } }),
  mock.module('./components/editar-loja-dialog', { namedExports: {
    EditarLojaDialog: (props: { loja: { id: string } }) => createElement('output', { 'data-editar': props.loja.id }, JSON.stringify(props)),
  } }),
]
after(() => { for (const m of stubs) m.restore() })

let Pagina: typeof import('./page')['default']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
before(async () => {
  ;({ default: Pagina } = await import('./page'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
})

const destrocar = (html: string) => html.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const propsDe = <T,>(html: string, seletor: string) => {
  const achado = new RegExp(`<output ${seletor}>([^<]*)</output>`).exec(html)
  return achado ? JSON.parse(destrocar(achado[1])) as T : null
}
const colunas = (html: string) => [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map(m => m[1])
const cartoes = (html: string) => (html.match(/<li[ >]/g) ?? []).length
const classesDe = (html: string, abertura: RegExp) => (abertura.exec(html)?.[1] ?? '').split(' ').filter(Boolean)
const nomeDaLoja = async (id: string) =>
  ((await pagina.db().execute(sql`select nome from lojas where id = ${id}`)) as unknown as { rows: { nome: string }[] }).rows[0].nome
const grupoDaLoja = async (id: string) =>
  ((await pagina.db().execute(sql`select g.nome from lojas l join grupos g on g.id = l.grupo_id where l.id = ${id}`)) as unknown as { rows: { nome: string }[] }).rows[0].nome
const cnpjDe = async (grupoId: string) =>
  ((await pagina.db().execute(sql`select cnpj from cnpjs_grupo where grupo_id = ${grupoId}`)) as unknown as { rows: { cnpj: string }[] }).rows[0].cnpj

// Conta A: o grupo A1 (2 CNPJs, 2 lojas e 1 CD) e o grupo A2 (1 CNPJ, 1 loja). Conta B: 1 grupo com 1 loja.
async function cenario() {
  const a1 = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const cd = await idDoInsert(pagina.db(), sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo)
    values (${`CD ${PREFIXO} ${randomUUID()}`}, 'Cidade do CD', 'R', ${a1.grupoId}, 'cd') returning id`)
  const a2 = await semearGrupo(pagina.db(), a1.contaId, { prefixo: PREFIXO, nome: `A2 ${randomUUID().slice(0, 8)}`, cnpj: cnpjDeTeste() })
  const b = await pagina.conta(randomUUID().slice(0, 8), cnpjDeTeste())
  return { a1, cd, a2, b }
}

const comoRede = async (c: Awaited<ReturnType<typeof cenario>>, grupoNaBarra: string | undefined) => {
  pagina.entrar(usuarioDaRede({ papel: 'admin_rede', lojaId: null, contaId: c.a1.contaId, gruposAcesso: [c.a1.grupoId, c.a2.grupoId], gruposAprovacao: [] }, [], grupoNaBarra ?? null) as unknown as Record<string, unknown>, grupoNaBarra)
  return renderToStaticMarkup(createElement('div', null, await Pagina()))
}

// A trava segura cada teste e é solta antes do `after` do paginaPorConta: o pool só fecha quando não há cliente emprestado.
async function comChave(grupoIds: string[], corpo: () => Promise<void>) {
  const soltar = await travarChaveDeTeste()
  try {
    await (grupoIds.length ? ligarLiberacao(pagina.db(), CHAVE, 'escolhidos', grupoIds) : desligarLiberacao(pagina.db(), CHAVE))
    await corpo()
  } finally {
    await desligarLiberacao(pagina.db(), CHAVE)
    await soltar()
  }
}

// Guarda: o mesmo caminho de hoje, que segue valendo.
test('aux_adm e vendedor voltam ao Dashboard, sem ler nenhuma loja', async () => {
  const { a1 } = await cenario()
  for (const papel of ['aux_adm', 'vendedor'] as const) {
    await assert.rejects(pagina.renderizarComo(Pagina, a1, papel, `fora-${papel}`), /redirect \/dashboard/, papel)
  }
})

test('admin_socio abre só leitura: as lojas do grupo dele com CNPJ e tipo, o CD sem CNPJ, sem coluna Grupo e sem botão nenhum', async () => {
  const { a1, cd } = await cenario()
  const html = await pagina.renderizarComo(Pagina, a1, 'admin_socio', 'socio')

  assert.match(html, /Visualização — alterações restritas ao Admin Geral/)
  assert.deepEqual(colunas(html), ['Nome', 'CNPJ', 'Tipo', 'Cidade', 'Status'])
  const [lojaA, lojaB, lojaCd] = await Promise.all([nomeDaLoja(a1.lojaId), nomeDaLoja(a1.lojaBId), nomeDaLoja(cd)])
  for (const nome of [lojaA, lojaB, lojaCd]) assert.ok(html.includes(nome), nome)
  assert.ok(html.includes(formatarCpfCnpj(a1.cnpjA)) && html.includes(formatarCpfCnpj(a1.cnpjB)))
  assert.ok(html.includes('sem CNPJ'), 'o CD não tem CNPJ')
  assert.equal(cartoes(html), 3, 'uma lista em cartões para o celular, com uma loja por cartão')
  for (const proibido of ['Nova Loja', 'Editar', 'Desativar']) assert.equal(html.includes(proibido), false, proibido)
  assert.equal(propsDe(html, 'id="nova"'), null)
  assert.equal(propsDe(html, `data-editar="${a1.lojaId}"`), null)
})

test('admin_socio não lê loja, grupo, CNPJ nem login de portal de outra Conta, nem de outro grupo da própria Conta', async () => {
  const c = await cenario()
  await pagina.db().execute(sql`update lojas set fabrica_email = 'portal@fabrica.example', fabrica_senha = 'x' where id = ${c.a1.lojaId}`)
  const html = await pagina.renderizarComo(Pagina, c.a1, 'admin_socio', 'socio-isolado')

  for (const de of [c.b, c.a2]) assert.equal(html.includes(await nomeDaLoja(de.lojaId)), false)
  assert.equal(html.includes(formatarCpfCnpj(await cnpjDe(c.b.grupoId))), false)
  assert.equal(html.includes('portal@fabrica.example'), false)
})

test('admin_rede lê de uma vez as lojas de todos os grupos que enxerga, com a coluna Grupo, mesmo com a barra apontando para um só', async () => {
  const c = await cenario()
  const html = await comoRede(c, c.a1.grupoId)

  assert.deepEqual(colunas(html), ['Nome', 'Grupo', 'CNPJ', 'Tipo', 'Cidade', 'Status'])
  for (const loja of [c.a1.lojaId, c.a1.lojaBId, c.cd, c.a2.lojaId]) assert.ok(html.includes(await nomeDaLoja(loja)), loja)
  assert.equal(html.includes(await nomeDaLoja(c.b.lojaId)), false, 'a Conta B não aparece')
  assert.equal(html.includes('Editar') || html.includes('Nova Loja'), false)
  assert.match(html, /Visualização — alterações restritas ao Admin Geral/)
})

test('admin_geral edita: Nova Loja, Editar em toda loja e Desativar nas ativas, de todas as Contas, com a coluna Grupo', async () => {
  const c = await cenario()
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${c.a2.lojaId}`)
  const html = await pagina.renderizarComo(Pagina, c.a1, 'admin_geral', 'geral')

  assert.deepEqual(colunas(html).slice(0, 6), ['Nome', 'Grupo', 'CNPJ', 'Tipo', 'Cidade', 'Status'])
  for (const loja of [c.a1.lojaId, c.cd, c.a2.lojaId, c.b.lojaId]) {
    assert.ok(html.includes(await nomeDaLoja(loja)), loja)
    assert.notEqual(propsDe(html, `data-editar="${loja}"`), null, `Editar da loja ${loja}`)
  }
  assert.notEqual(propsDe(html, 'id="nova"'), null)
  assert.equal(html.includes('Visualização'), false)
  assert.ok(html.includes('Desativar'))
  assert.ok(html.includes('Inativa'))
})

type GrupoDoDialogo = { id: string; nome: string; variosCnpjs: boolean; cnpjs: { id: string; cnpj: string; razaoSocial: string | null; lojas: number }[] }
type Editar = { loja: { id: string; cnpjGrupoId: string | null; cep: string | null; fabricaEmail: string | null; temFabricaSenha: boolean }; cnpjs?: GrupoDoDialogo['cnpjs'] }

test('admin_geral, chave ligada no A1: o Nova Loja recebe, por grupo, se a chave vale e os CNPJs com quantas lojas usam cada um; o Editar só os CNPJs de loja de grupo com a chave', async () => {
  const c = await cenario()
  await pagina.db().execute(sql`update lojas set cep = '37550000', fabrica_email = 'portal@fabrica.example', fabrica_senha = 'x' where id = ${c.a1.lojaId}`)
  await comChave([c.a1.grupoId], async () => {
    const html = await pagina.renderizarComo(Pagina, c.a1, 'admin_geral', 'geral-chave')

    const nova = propsDe<{ grupos: GrupoDoDialogo[]; grupoIdDefault: string }>(html, 'id="nova"')!
    assert.equal(nova.grupoIdDefault, c.a1.grupoId)
    const doGrupo = (id: string) => nova.grupos.find(g => g.id === id)!
    assert.deepEqual([c.a1, c.a2, c.b].map(g => doGrupo(g.grupoId).variosCnpjs), [true, false, false])
    assert.deepEqual(doGrupo(c.a1.grupoId).cnpjs.map(n => [n.id, n.cnpj, n.razaoSocial, n.lojas]),
      [[c.a1.cnpjAId, c.a1.cnpjA, 'EMPRESA A', 1], [c.a1.cnpjBId, c.a1.cnpjB, 'EMPRESA B', 1]].sort((x, y) => String(x[1]).localeCompare(String(y[1]))))
    assert.equal(doGrupo(c.a2.grupoId).cnpjs.length, 1)

    const editar = (loja: string) => propsDe<Editar>(html, `data-editar="${loja}"`)!
    assert.deepEqual(editar(c.a1.lojaId).cnpjs?.map(n => n.id).sort(), [c.a1.cnpjAId, c.a1.cnpjBId].sort())
    assert.equal(editar(c.a1.lojaId).loja.cnpjGrupoId, c.a1.cnpjAId)
    assert.equal(editar(c.a1.lojaBId).loja.cnpjGrupoId, c.a1.cnpjBId)
    for (const semTroca of [c.cd, c.a2.lojaId, c.b.lojaId]) assert.equal(editar(semTroca).cnpjs, undefined, `loja ${semTroca}`)
    assert.equal(editar(c.cd).loja.cnpjGrupoId, null)
    // O CEP e o login do portal da fábrica vão ao Editar do admin_geral; a senha nunca, só se há uma.
    assert.deepEqual([editar(c.a1.lojaId).loja.cep, editar(c.a1.lojaId).loja.fabricaEmail, editar(c.a1.lojaId).loja.temFabricaSenha], ['37550000', 'portal@fabrica.example', true])
    assert.equal('fabricaSenha' in editar(c.a1.lojaId).loja, false)
  })
})

test('admin_geral, chave desligada: nenhum grupo vale e o Editar não recebe CNPJ para trocar', async () => {
  const c = await cenario()
  await comChave([], async () => {
    const html = await pagina.renderizarComo(Pagina, c.a1, 'admin_geral', 'geral-sem-chave')

    const nova = propsDe<{ grupos: GrupoDoDialogo[] }>(html, 'id="nova"')!
    assert.deepEqual(nova.grupos.filter(g => g.id === c.a1.grupoId).map(g => g.variosCnpjs), [false])
    assert.equal(propsDe<Editar>(html, `data-editar="${c.a1.lojaId}"`)!.cnpjs, undefined)
  })
})

// A tabela do admin_geral mede 1075 px e a caixa dela tem 974 px aos 1280 px (Etapa 6): abaixo de 1280 px o Desativar só aparecia rolando
// a tabela para o lado. O JSDOM não mede largura; o que dá para observar é o ponto de corte que a página escreve, e a medida em px fica
// para o navegador.
test('lista em cartões até 1279 px e tabela só a partir de 1280 px (xl), não a partir de 1024 px (lg)', async () => {
  const { a1 } = await cenario()
  const html = await pagina.renderizarComo(Pagina, a1, 'admin_geral', 'geral-corte')

  const lista = classesDe(html, /<ul class="([^"]*)"/)
  const caixaDaTabela = classesDe(html, /<div class="([^"]*)"><div data-slot="table-container"/)
  assert.ok(lista.includes('xl:hidden'), `lista em cartões: ${lista.join(' ')}`)
  assert.ok(caixaDaTabela.includes('hidden') && caixaDaTabela.includes('xl:block'), `caixa da tabela: ${caixaDaTabela.join(' ')}`)
  assert.deepEqual([...lista, ...caixaDaTabela].filter(classe => classe.startsWith('lg:')), [])
})

// Nome, grupo e cidade passam a ser cortados na largura da coluna (é o que faz a tabela caber aos 1280 px): o texto inteiro tem de ficar no title.
test('admin_geral: nome, grupo e cidade que a coluna corta ficam inteiros no title da tabela', async () => {
  const { a1 } = await cenario()
  const cidade = `Cidade com nome comprido ${randomUUID().slice(0, 8)}`
  await pagina.db().execute(sql`update lojas set cidade = ${cidade} where id = ${a1.lojaId}`)
  const html = await pagina.renderizarComo(Pagina, a1, 'admin_geral', 'geral-title')

  for (const texto of [await nomeDaLoja(a1.lojaId), await grupoDaLoja(a1.lojaId), cidade]) assert.ok(html.includes(`title="${texto}"`), texto)
})

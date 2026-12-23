// Teste de banco da página /admin/grupos (#632, PR5c), contra o Postgres descartável: a lista lê os CNPJs de `cnpjs_grupo`, e não mais as colunas
// do grupo. Coluna CNPJ (o número, "N CNPJs" ou um traço), selo Contrato por todos os CNPJs, cartões do celular com os dois botões em texto e a tabela só
// com os ícones. Só a fronteira de fora é simulada (sessão, cookies e redirect do Next, em `paginaPorConta`) e os botões de cliente, trocados por um que
// escreve as props que recebem; a lista, os papéis e a consulta rodam de verdade. O guarda async da página sai da árvore (o renderizador não o resolve):
// a checagem de papel é a `exigirAcessoPagina` da primeira linha, que roda.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, semearGrupo } from '@/test/semear-conta'

const PREFIXO = 'GRP632P'
const pagina = paginaPorConta(PREFIXO)
// O que a página entrega aos botões de cliente: é o que o React serializa para o navegador, mesmo com o diálogo fechado.
const propsDoEditar: unknown[] = []
const stubs = [
  mock.module('./components/grupo-dialog', { namedExports: {
    NovoGrupoButton: () => createElement('output', { id: 'novo' }),
    EditarGrupoButton: (props: { grupo: { id: string }; comTexto?: boolean }) => {
      propsDoEditar.push(props.grupo)
      return createElement('output', { 'data-editar': props.grupo.id, 'data-texto': String(!!props.comTexto) })
    },
  } }),
  mock.module('./components/mover-grupo-dialog', { namedExports: {
    MoverGrupoButton: (props: { grupo: { id: string }; comTexto?: boolean }) => createElement('output', { 'data-mover': props.grupo.id, 'data-texto': String(!!props.comTexto) }),
  } }),
  mock.module('./components/transferencia-contas', { namedExports: { TransferenciaContas: () => null } }),
]
after(() => { for (const m of stubs) m.restore() })

let Pagina: typeof import('./page')['default']
before(async () => { ({ default: Pagina } = await import('./page')) })
const semGuard = async () => ((await Pagina()) as ReactElement<{ children: ReactNode }>).props.children

const linhas = async <T,>(q: ReturnType<typeof sql>) => ((await pagina.db().execute(q)) as unknown as { rows: T[] }).rows
const nomeDo = async (grupoId: string) => (await linhas<{ nome: string }>(sql`select nome from grupos where id = ${grupoId}`))[0].nome
const tirarTags = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const colunas = (html: string) => [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map(m => m[1])
/** As células da linha da tabela do grupo, achada pela 1ª célula: a Conta repete o nome do grupo que a criou, e outro grupo da mesma Conta citaria o nome na célula dela. */
const celulas = (html: string, nome: string) => {
  const linhasDaTabela = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(c => tirarTags(c[1])))
  const linha = linhasDaTabela.find(cs => cs[0] === nome)
  assert.ok(linha, `linha de ${nome}`)
  return linha
}
/** O cartão do celular (o `<li>`) do grupo: o texto dele começa pelo nome. */
const cartao = (html: string, nome: string) => {
  const li = [...html.matchAll(/<li[ >].*?<\/li>/g)].map(m => m[0]).find(item => tirarTags(item).startsWith(`${nome} `))
  assert.ok(li, `cartão de ${nome}`)
  return li
}
const classesDe = (html: string, abertura: RegExp) => (abertura.exec(html)?.[1] ?? '').split(' ').filter(Boolean)

const EMPRESA_COMPLETA = sql`razao_social = 'EMPRESA LISTA', endereco_sede = 'Sede LISTA', cidade_sede = 'Cidade LISTA', comarca_foro = 'Comarca LISTA'`

/**
 * Conta A: o grupo A1 (2 CNPJs completos; o grupo guarda a cópia completa), o A2 (1 CNPJ com o cadastro todo só na linha: o grupo tem tudo vazio e o
 * número da linha é outro) e o A3 (sem nenhum CNPJ). Conta B: o grupo B1, com 2 CNPJs completos. A lista não pode ler o que o grupo guarda.
 */
async function cenario() {
  const a1 = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const a2 = await semearGrupo(pagina.db(), a1.contaId, { prefixo: PREFIXO, nome: `A2 ${randomUUID().slice(0, 8)}`, cnpj: cnpjDeTeste() })
  const numeroDoA2 = cnpjDeTeste()
  await pagina.db().execute(sql`update cnpjs_grupo set cnpj = ${numeroDoA2}, ${EMPRESA_COMPLETA} where grupo_id = ${a2.grupoId}`)
  const a3 = (await linhas<{ id: string }>(sql`insert into grupos (nome, conta_id) values (${`GRP632P A3 ${randomUUID().slice(0, 8)}`}, ${a1.contaId}) returning id`))[0].id
  const b1 = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  return { a1, a2, numeroDoA2, a3, b1 }
}
const comoAdminGeral = async (c: Awaited<ReturnType<typeof cenario>>) => pagina.renderizarComo(semGuard, c.a1, 'admin_geral', 'geral')

test('aux_adm e vendedor voltam ao Dashboard, sem ler grupo nenhum', async () => {
  const { a1 } = await cenario()
  for (const papel of ['aux_adm', 'vendedor'] as const) {
    await assert.rejects(pagina.renderizarComo(semGuard, a1, papel, `fora-${papel}`), /redirect \/dashboard/, papel)
  }
})

test('admin_geral abre a lista: o subtítulo novo, as 6 colunas e um grupo por linha, de todas as Contas', async () => {
  const c = await cenario()
  const html = await comoAdminGeral(c)

  assert.match(html, /Grupos de empresas e os CNPJs de cada um/)
  assert.doesNotMatch(html, /Empresas \(CNPJs\) operadas no sistema/)
  assert.deepEqual(colunas(html), ['Nome', 'CNPJ', 'Conta', 'Contrato', 'Status', ''])
  for (const grupoId of [c.a1.grupoId, c.a2.grupoId, c.a3, c.b1.grupoId]) assert.ok(html.includes(await nomeDo(grupoId)), grupoId)
})

// Antes a coluna lia `grupos.cnpj`: um grupo de 2 CNPJs mostrava o número do 1º, e o conserto de um número feito só na linha não aparecia.
test('coluna CNPJ: 1 CNPJ mostra o número da linha com máscara (e não o que o grupo guarda), 2 ou mais viram "N CNPJs", e sem nenhum, um traço', async () => {
  const c = await cenario()
  const html = await comoAdminGeral(c)
  const cnpjDe = async (grupoId: string) => celulas(html, await nomeDo(grupoId))[1]

  assert.equal(await cnpjDe(c.a2.grupoId), formatarCpfCnpj(c.numeroDoA2))
  assert.equal(await cnpjDe(c.a1.grupoId), '2 CNPJs')
  assert.equal(await cnpjDe(c.b1.grupoId), '2 CNPJs')
  assert.equal(await cnpjDe(c.a3), '—')
  assert.equal(html.includes(formatarCpfCnpj(c.a1.cnpjA)), false, 'o número que o grupo guarda não aparece')
  // O mesmo no cartão do celular.
  assert.match(tirarTags(cartao(html, await nomeDo(c.a2.grupoId))), new RegExp(`CNPJ ${formatarCpfCnpj(c.numeroDoA2).replace(/[./]/g, '\\$&')}`))
  assert.match(tirarTags(cartao(html, await nomeDo(c.a1.grupoId))), /CNPJ 2 CNPJs/)
  assert.match(tirarTags(cartao(html, await nomeDo(c.a3))), /CNPJ —/)
})

// D3: "Configurado" só se todos os CNPJs têm razão social, endereço, cidade da sede e comarca. O grupo A1 guarda a cópia completa; o A2, nada.
test('selo Contrato: só "Configurado" com todos os CNPJs completos na linha; um incompleto, ou nenhum CNPJ, é "Pendente", seja o que for que o grupo guarda', async () => {
  const c = await cenario()
  await pagina.db().execute(sql`update cnpjs_grupo set comarca_foro = null where id = ${c.a1.cnpjBId}`)
  const html = await comoAdminGeral(c)
  const seloDe = async (grupoId: string) => celulas(html, await nomeDo(grupoId))[3]

  assert.equal(await seloDe(c.a1.grupoId), 'Pendente', 'o CNPJ B está sem comarca')
  assert.equal(await seloDe(c.a2.grupoId), 'Configurado', 'o único CNPJ está completo na linha, mesmo com o grupo vazio')
  assert.equal(await seloDe(c.b1.grupoId), 'Configurado', 'os 2 CNPJs completos')
  assert.equal(await seloDe(c.a3), 'Pendente', 'sem CNPJ')
  // O cartão do celular diz o mesmo.
  for (const [grupoId, selo] of [[c.a1.grupoId, 'Pendente'], [c.a2.grupoId, 'Configurado'], [c.a3, 'Pendente']] as const) {
    assert.match(tirarTags(cartao(html, await nomeDo(grupoId))), new RegExp(`Contrato ${selo}`), selo)
  }
})

// O envio de contrato é decidido por CNPJ: com um completo e outro não, só as lojas do incompleto ficam bloqueadas (um CNPJ novo, sem loja, não bloqueia ninguém).
test('a dica do selo "Pendente" diz o que falta em algum CNPJ do grupo e que o bloqueio vale para as lojas desse CNPJ, não para o grupo todo', async () => {
  const c = await cenario()
  await pagina.db().execute(sql`update cnpjs_grupo set comarca_foro = null where id = ${c.a1.cnpjBId}`)
  const html = await comoAdminGeral(c)

  const dicas = [...html.matchAll(/title="(Falta [^"]*)"/g)].map(m => m[1])
  assert.ok(dicas.length > 0, 'o selo "Pendente" tem dica')
  for (const dica of dicas) {
    assert.equal(dica, 'Falta razão social, endereço da sede, cidade da sede ou comarca em algum CNPJ do grupo. O envio de contrato fica bloqueado nas lojas desse CNPJ.')
  }
})

test('cada grupo tem um cartão no celular com Editar e Mover em texto e uma linha na tabela com os dois só em ícone', async () => {
  const c = await cenario()
  const html = await comoAdminGeral(c)

  for (const grupoId of [c.a1.grupoId, c.a2.grupoId, c.a3, c.b1.grupoId]) {
    const li = cartao(html, await nomeDo(grupoId))
    assert.ok(li.includes(`<output data-editar="${grupoId}" data-texto="true">`) && li.includes(`<output data-mover="${grupoId}" data-texto="true">`), `cartão ${grupoId}`)
    // No cartão os botões têm 44 px de altura (alvo de toque); a tabela não leva a classe.
    assert.match(li, /\[&amp;_button\]:h-11/, `botões de 44 px no cartão ${grupoId}`)
    const linhaDaTabela = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(m => m[1]).find(tr => tr.includes(`data-editar="${grupoId}"`))
    assert.ok(linhaDaTabela?.includes(`<output data-editar="${grupoId}" data-texto="false">`) && linhaDaTabela.includes(`<output data-mover="${grupoId}" data-texto="false">`), `tabela ${grupoId}`)
    assert.doesNotMatch(linhaDaTabela!, /h-11/)
  }
})

// A tabela mede mais que a caixa abaixo de 1280 px com os nomes de verdade, como a de lojas (Etapa 6 do #632): o JSDOM não mede largura, e o que dá para
// observar é o ponto de corte que a página escreve. A medida em px fica para o navegador.
test('lista em cartões até 1279 px e tabela só a partir de 1280 px (xl), como a de lojas', async () => {
  const html = await comoAdminGeral(await cenario())

  const lista = classesDe(html, /<ul class="([^"]*)"/)
  const caixaDaTabela = classesDe(html, /<div class="([^"]*)"><div data-slot="table-container"/)
  assert.ok(lista.includes('xl:hidden'), `lista em cartões: ${lista.join(' ')}`)
  assert.ok(caixaDaTabela.includes('hidden') && caixaDaTabela.includes('xl:block'), `caixa da tabela: ${caixaDaTabela.join(' ')}`)
})

// #1035: o diálogo recebe a linha do grupo como prop de cliente, e ela vai no HTML/RSC da página de todos os grupos. O Client Secret do Bling não pode ir.
test('o Client Secret do Bling não vai ao navegador: nem no HTML da página nem nas props do Editar de nenhum grupo; só se há Secret e o Client ID', async () => {
  const c = await cenario()
  const segredo = 'segredo-bling-ficticio-1035'
  await pagina.db().execute(sql`update grupos set bling_client_id = 'cliente-bling-1035', bling_client_secret = ${segredo} where id = ${c.a1.grupoId}`)
  propsDoEditar.length = 0
  const html = await comoAdminGeral(c)

  assert.equal(html.includes(segredo), false)
  assert.equal(JSON.stringify(propsDoEditar).includes(segredo), false)
  const doA1 = propsDoEditar.find(g => (g as { id: string }).id === c.a1.grupoId) as Record<string, unknown>
  assert.deepEqual([doA1.blingClientId, doA1.blingSecretConfigurado, 'blingClientSecret' in doA1], ['cliente-bling-1035', true, false])
})

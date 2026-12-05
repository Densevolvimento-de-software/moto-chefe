// Lista e filtros de Ordens de serviço com os grupos visíveis (#475). O sócio de A (grupos A e A2) vê as
// lojas e os mecânicos dos dois no filtro e as OS dos dois na lista. A Conta B não aparece na lista nem nos
// filtros do sócio de A; a sessão da B (aux_adm) não vê OS nem mecânico da A, nem com os ids da A na URL.
// O diálogo "Abrir OS" segue o grupo ativo. Página renderizada contra o banco
// (paginaPorConta): sessão e cookie são a fronteira simulada; grupos, lojas, pessoas, OS e consultas rodam de verdade.
import { afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { paginaPorConta, propsDe } from '@/test/pagina-por-conta'
import { ordenado } from '@/test/ordenado'
import { sessaoDe } from '@/test/sessao'
import { idDoInsert, semearGrupo, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'

const P = 'OSL475'
const p = paginaPorConta(P)

let execRows: typeof import('@/lib/db')['execRows']
let Page: typeof import('./page')['default']
let OSFiltros: typeof import('./components/os-filtros')['OSFiltros']
let AbrirOSDialog: typeof import('./components/abrir-os-dialog')['AbrirOSDialog']
let OSLista: typeof import('./components/os-lista')['OSLista']
let A: Base, B: Base
let grupoA2: string, lojaA2: string, grupoNomeA2: string
let socioId: string, auxId: string, auxBId: string
let mecA1: string, mecA2: string, mecB: string
let osA1: string, osA2: string, osB: string, osC: string
// Grupo C da Conta A: o sócio não o vê (fora de grupos_acesso).
let grupoC: Awaited<ReturnType<typeof semearGrupo>>

const ids = (xs: { id: string }[]) => ordenado(xs.map(x => x.id))

type Params = { loja?: string; mecanico?: string; de?: string; ate?: string }
async function telaDe(usuario: Record<string, unknown>, grupoAtivo: string, params: Params = {}) {
  p.entrar(usuario, grupoAtivo)
  p.definirUrl(params)
  return Page({ searchParams: Promise.resolve(params) })
}

const filtroLojas = (arvore: unknown) => (propsDe(arvore, OSFiltros)?.lojas ?? []) as { id: string; nome: string }[]
const filtroMecanicos = (arvore: unknown) => (propsDe(arvore, OSFiltros)?.mecanicos ?? []) as { id: string; nome: string }[]
const osNaLista = (arvore: unknown) => ids((propsDe(arvore, OSLista)?.lista ?? []) as { id: string }[])
const dialogoAbrirOS = (arvore: unknown) => propsDe(arvore, AbrirOSDialog) as { lojas: { id: string }[]; mecanicos: { id: string }[] }
const dataInicialDoFiltro = (arvore: unknown) => propsDe(arvore, OSFiltros)?.dataInicioInicial as string

const socioA = () => sessaoDe(A, 'admin_socio', socioId, { lojaId: null, gruposAcesso: [A.grupoId, grupoA2] })

// Cada OS que um teste cria passa por guardaOS e sai do banco ao fim dele: a OS de um teste não rotula o filtro do seguinte.
const osDoTeste: string[] = []
async function guardaOS(criada: Promise<string>): Promise<string> {
  const id = await criada
  osDoTeste.push(id)
  return id
}
afterEach(async () => {
  const criadas = osDoTeste.splice(0)
  if (criadas.length) await p.db().execute(sql`delete from ordens_servico where id = any(${sql.param(criadas)}::uuid[])`)
})

before(async () => {
  // Importado aqui: o módulo de banco lê DATABASE_URL, que o paginaPorConta define antes.
  ;({ execRows } = await import('@/lib/db'))
  ;({ default: Page } = await import('./page'))
  ;({ OSFiltros } = await import('./components/os-filtros'))
  ;({ AbrirOSDialog } = await import('./components/abrir-os-dialog'))
  ;({ OSLista } = await import('./components/os-lista'))
  const db = p.db()
  A = await p.conta('A', '47500000000101')
  const grupo2 = await semearGrupo(db, A.contaId, { prefixo: P, nome: 'A2', cnpj: '47500000000202' })
  grupoA2 = grupo2.grupoId
  lojaA2 = grupo2.lojaId
  grupoNomeA2 = (await execRows(sql`select nome from grupos where id = ${grupoA2}`))[0].nome
  socioId = await semearUsuario(db, A, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true, comConta: true })
  auxId = await semearUsuario(db, A, { papel: 'aux_adm', rotulo: 'aux', comConta: true })
  mecA1 = await semearUsuario(db, A, { papel: 'mecanico', rotulo: 'mecA1', comConta: true })
  mecA2 = await semearUsuario(db, { ...A, grupoId: grupoA2, lojaId: lojaA2 }, { papel: 'mecanico', rotulo: 'mecA2', comConta: true })
  osA1 = await idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${A.lojaId}, ${auxId}, 'OS sintética', ${mecA1}) returning id`)
  osA2 = await idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaA2}, ${auxId}, 'OS sintética', ${mecA2}) returning id`)

  B = await p.conta('B', '47500000000303')
  auxBId = await semearUsuario(db, B, { papel: 'aux_adm', rotulo: 'auxB', comConta: true })
  mecB = await semearUsuario(db, B, { papel: 'mecanico', rotulo: 'mecB', comConta: true })
  osB = await idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${B.lojaId}, ${auxBId}, 'OS sintética', ${mecB}) returning id`)

  grupoC = await semearGrupo(db, A.contaId, { prefixo: P, nome: 'C', cnpj: '47500000000505' })
  osC = await idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao) values (${grupoC.lojaId}, ${auxId}, 'OS sintética') returning id`)
})

test('sócio: o filtro de loja lista as lojas dos dois grupos, com o nome do grupo', async () => {
  const arvore = await telaDe(socioA(), A.grupoId)
  const lojasDoFiltro = ids(filtroLojas(arvore))
  assert.ok(lojasDoFiltro.includes(A.lojaId) && lojasDoFiltro.includes(lojaA2), 'as lojas dos dois grupos entram')
  assert.ok(!lojasDoFiltro.includes(B.lojaId) && !lojasDoFiltro.includes(grupoC.lojaId), 'nem a da Conta B nem a do grupo que o sócio não vê')
  const rotuloA2 = filtroLojas(arvore).find(l => l.id === lojaA2)?.nome ?? ''
  assert.ok(rotuloA2.includes(grupoNomeA2), `rótulo sem o grupo: "${rotuloA2}"`)
})

test('sócio: "Todas as lojas" traz as OS dos dois grupos e nenhuma da Conta B', async () => {
  const arvore = await telaDe(socioA(), A.grupoId)
  assert.deepEqual(osNaLista(arvore), ordenado([osA1, osA2]))
  assert.ok(!osNaLista(arvore).includes(osB))
})

test('sócio: loja do segundo grupo na URL traz só as OS dessa loja', async () => {
  const arvore = await telaDe(socioA(), A.grupoId, { loja: lojaA2 })
  assert.deepEqual(osNaLista(arvore), [osA2])
})

test('sócio: loja da Conta B na URL cai no padrão e nenhuma OS da B volta', async () => {
  const arvore = await telaDe(socioA(), A.grupoId, { loja: B.lojaId })
  assert.deepEqual(osNaLista(arvore), ordenado([osA1, osA2]))
})

test('sócio: o filtro de mecânico lista os mecânicos dos dois grupos, com o grupo no nome; o da B não aparece', async () => {
  const arvore = await telaDe(socioA(), A.grupoId)
  const mecanicosDoFiltro = ids(filtroMecanicos(arvore))
  assert.ok(mecanicosDoFiltro.includes(mecA1) && mecanicosDoFiltro.includes(mecA2), 'os mecânicos dos dois grupos entram')
  assert.ok(!mecanicosDoFiltro.includes(mecB), 'o mecânico da Conta B não entra')
  const rotuloA2 = filtroMecanicos(arvore).find(m => m.id === mecA2)?.nome ?? ''
  assert.ok(rotuloA2.includes(grupoNomeA2), `rótulo sem o grupo: "${rotuloA2}"`)
})

test('admin_geral: o filtro de loja e a lista seguem o grupo ativo (a loja e a OS do segundo grupo não entram)', async () => {
  const arvore = await telaDe({ ...socioA(), papel: 'admin_geral' }, A.grupoId)
  const lojasDoFiltro = ids(filtroLojas(arvore))
  assert.ok(lojasDoFiltro.includes(A.lojaId) && !lojasDoFiltro.includes(lojaA2), 'só a loja do grupo ativo entra no filtro')
  assert.ok(osNaLista(arvore).includes(osA1), 'a OS da loja do grupo ativo aparece')
  assert.ok(!osNaLista(arvore).includes(osA2), 'a OS da loja do segundo grupo não aparece')
})

test('aux_adm de um grupo só: sem filtro de loja; o filtro de mecânico fica no grupo dele, e o de outro grupo sem OS na loja própria fica de fora', async () => {
  const aux = sessaoDe(A, 'aux_adm', auxId)
  const arvore = await telaDe(aux, A.grupoId)
  assert.deepEqual(filtroLojas(arvore), [])
  const mecanicosDoFiltro = ids(filtroMecanicos(arvore))
  assert.ok(mecanicosDoFiltro.includes(mecA1) && !mecanicosDoFiltro.includes(mecA2), 'o mecânico do grupo dele entra; o do segundo grupo não')
})

// De um grupo só, vendedor e mecânico não têm filtro de loja: a lista é só da loja própria.
test('vendedor e mecânico de um grupo só: sem filtro de loja; a lista traz só as OS da loja própria', async () => {
  const vendedorId = await semearUsuario(p.db(), A, { papel: 'vendedor', rotulo: 'vendedorC10', comConta: true })
  const vendedor = sessaoDe(A, 'vendedor', vendedorId)
  const mecanico = sessaoDe(A, 'mecanico', mecA1)
  for (const usuario of [vendedor, mecanico]) {
    const arvore = await telaDe(usuario, A.grupoId)
    assert.deepEqual(filtroLojas(arvore), [])
    assert.deepEqual(osNaLista(arvore), [osA1], 'só a OS da loja própria: a de outra loja da Conta e a de outro grupo ficam fora')
  }
})

// Força TZ=UTC: à noite do último dia, em Brasília, UTC já é o mês seguinte.
test('sem "De" na URL, o início é o 1º dia do mês de Brasília, mesmo depois das 21h do último dia', async () => {
  const fusoAntes = process.env.TZ
  process.env.TZ = 'UTC'
  mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-01T01:00:00.000Z') })
  try {
    const arvore = await telaDe(socioA(), A.grupoId)
    assert.equal(dataInicialDoFiltro(arvore), '2026-12-01')
  } finally {
    mock.timers.reset()
    if (fusoAntes === undefined) delete process.env.TZ
    else process.env.TZ = fusoAntes
  }
})

test('"Abrir OS": o diálogo lista só as lojas e os mecânicos do grupo ativo', async () => {
  const arvore = await telaDe(socioA(), A.grupoId)
  assert.deepEqual(ids(dialogoAbrirOS(arvore).lojas), [A.lojaId])
  assert.deepEqual(ids(dialogoAbrirOS(arvore).mecanicos), [mecA1])
})

test('sócio: loja de grupo da Conta A que ele não vê, na URL: cai no padrão e a OS dessa loja não volta', async () => {
  const arvore = await telaDe(socioA(), A.grupoId, { loja: grupoC.lojaId })
  assert.ok(!filtroLojas(arvore).some(l => l.id === grupoC.lojaId), 'a loja fora dos grupos visíveis não entra no filtro')
  assert.deepEqual(osNaLista(arvore), ordenado([osA1, osA2]))
  assert.ok(!osNaLista(arvore).includes(osC))
})

// Mecânico fora da lista do filtro cai no padrão, como a loja (regra tudo ou nada): a lista não some.
test('sócio: mecânico da Conta B na URL cai no padrão: a lista volta com as OS dos grupos visíveis, sem a da B', async () => {
  const arvore = await telaDe(socioA(), A.grupoId, { mecanico: mecB })
  assert.deepEqual(osNaLista(arvore), ordenado([osA1, osA2]))
  assert.ok(!osNaLista(arvore).includes(osB))
})

test('sócio: mecânico válido misturado com o da Conta B na URL cai no padrão, igual a loja', async () => {
  const arvore = await telaDe(socioA(), A.grupoId, { mecanico: `${mecA1},${mecB}` })
  assert.deepEqual(osNaLista(arvore), ordenado([osA1, osA2]))
})

test('sócio: mecânico do segundo grupo na URL traz só as OS dele', async () => {
  const arvore = await telaDe(socioA(), A.grupoId, { mecanico: mecA2 })
  assert.deepEqual(osNaLista(arvore), [osA2])
})

// "Todas as lojas" não traz a OS de loja inativa, e a inativa na URL cai nele (decisão do Luis, 04/12).
test('sócio: "Todas as lojas" deixa de fora a OS de loja inativa; loja inativa na URL cai nele, sem a OS dela', async () => {
  const db = p.db()
  const lojaInativa = await semearLoja(db, A.grupoId, `${P} Loja inativa`)
  await db.execute(sql`update lojas set ativa = false where id = ${lojaInativa}`)
  const osInativa = await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao) values (${lojaInativa}, ${auxId}, 'OS sintética') returning id`))
  const todas = osNaLista(await telaDe(socioA(), A.grupoId))
  const comLojaInativa = await telaDe(socioA(), A.grupoId, { loja: lojaInativa })
  assert.ok(todas.includes(osA1), 'controle: a OS da loja ativa aparece em "Todas as lojas"')
  assert.ok(!todas.includes(osInativa), 'a OS da loja inativa não aparece em "Todas as lojas"')
  assert.deepEqual(osNaLista(comLojaInativa), todas)
  assert.ok(!filtroLojas(comLojaInativa).some(l => l.id === lojaInativa), 'loja inativa não entra no filtro')
})

// Estado do filtro como a tela o desenha: o texto dos botões e o contador do "Filtros" (mobile).
function estadoDoFiltro(arvore: unknown) {
  const props = propsDe(arvore, OSFiltros) as Parameters<typeof OSFiltros>[0]
  const html = renderToStaticMarkup(createElement(OSFiltros, props))
  const contador = html.match(/text-primary-foreground">(\d+)<\/span>/)
  return { html, ativos: contador ? Number(contador[1]) : 0 }
}

test('filtro: loja inativa da Conta A na URL não aparece no botão e não conta como filtro', async () => {
  const db = p.db()
  const lojaInativa = await semearLoja(db, A.grupoId, `${P} Loja inativa filtro`)
  await db.execute(sql`update lojas set ativa = false where id = ${lojaInativa}`)
  const controle = estadoDoFiltro(await telaDe(socioA(), A.grupoId, { loja: A.lojaId }))
  assert.equal(controle.ativos, 1, 'controle: a loja ativa da Conta A na URL conta como filtro')
  const { html, ativos } = estadoDoFiltro(await telaDe(socioA(), A.grupoId, { loja: lojaInativa }))
  assert.ok(!html.includes(lojaInativa), 'o id da loja inativa não vai para o botão')
  assert.equal(ativos, 0)
})

test('filtro: loja da Conta B na URL não aparece no botão e não conta como filtro', async () => {
  const controle = estadoDoFiltro(await telaDe(socioA(), A.grupoId, { loja: A.lojaId }))
  assert.equal(controle.ativos, 1, 'controle: a loja ativa da Conta A na URL conta como filtro')
  const { html, ativos } = estadoDoFiltro(await telaDe(socioA(), A.grupoId, { loja: B.lojaId }))
  assert.ok(!html.includes(B.lojaId), 'o id da loja da Conta B não vai para o botão')
  assert.equal(ativos, 0)
})

test('filtro: mecânico da Conta B na URL não aparece no botão e não conta como filtro', async () => {
  const controle = estadoDoFiltro(await telaDe(socioA(), A.grupoId, { mecanico: mecA1 }))
  assert.equal(controle.ativos, 1, 'controle: o mecânico da Conta A na URL conta como filtro')
  const { html, ativos } = estadoDoFiltro(await telaDe(socioA(), A.grupoId, { mecanico: mecB }))
  assert.ok(!html.includes(mecB), 'o id do mecânico da Conta B não vai para o botão')
  assert.equal(ativos, 0)
})

test('filtro: loja do segundo grupo na URL aparece no botão com o nome dela e conta 1', async () => {
  const arvore = await telaDe(socioA(), A.grupoId, { loja: lojaA2 })
  const nome = filtroLojas(arvore).find(l => l.id === lojaA2)?.nome ?? ''
  const { html, ativos } = estadoDoFiltro(arvore)
  assert.ok(nome && html.includes(nome), `o botão mostra o nome da loja: "${nome}"`)
  assert.equal(ativos, 1)
})

// Não-sócio com grupo marcado: o filtro de mecânico traz os mecânicos dos dois grupos visíveis, e o do segundo
// grupo, escolhido na URL, filtra as OS dele.
test('aux_adm com grupo marcado: o filtro de mecânico traz os dois grupos, e o mecânico do segundo grupo filtra as OS dele (459, 02/12)', async () => {
  const aux = sessaoDe(A, 'aux_adm', auxId, { gruposAcesso: [grupoA2] })
  const mecanicosDoFiltro = ids(filtroMecanicos(await telaDe(aux, A.grupoId)))
  assert.ok(mecanicosDoFiltro.includes(mecA1) && mecanicosDoFiltro.includes(mecA2), 'o filtro traz os dois grupos visíveis')
  assert.deepEqual(osNaLista(await telaDe(aux, A.grupoId, { mecanico: mecA2 })), [osA2], 'o mecânico do segundo grupo, escolhido na URL, filtra as OS dele')
})

test('aux_adm com grupo marcado: o filtro de loja traz as lojas dos dois grupos; a loja da Conta B não entra, nem com o id na URL (459, 02/12)', async () => {
  const aux = sessaoDe(A, 'aux_adm', auxId, { gruposAcesso: [grupoA2] })
  const semUrl = await telaDe(aux, A.grupoId)
  assert.deepEqual(ids(filtroLojas(semUrl)), ordenado([A.lojaId, lojaA2]), 'o filtro traz as lojas dos dois grupos visíveis')
  const comLojaB = await telaDe(aux, A.grupoId, { loja: B.lojaId })
  assert.ok(!filtroLojas(comLojaB).some(l => l.id === B.lojaId), 'a loja da Conta B não é opção do filtro')
  assert.ok(!osNaLista(comLojaB).includes(osB), 'a OS da Conta B não sai')
  assert.deepEqual(osNaLista(await telaDe(aux, A.grupoId, { loja: lojaA2 })), [osA2], 'a loja do segundo grupo escolhida no filtro filtra a lista')
})

// Prova de isolamento: a Conta B não vê OS nem mecânico da Conta A, mesmo com os ids da A na URL.
test('Conta B: aux_adm de um grupo só da B não vê OS nem mecânico da Conta A, nem pedindo os da A na URL (sem filtro de loja)', async () => {
  const auxB = sessaoDe(B, 'aux_adm', auxBId)
  const arvore = await telaDe(auxB, B.grupoId, { loja: lojaA2, mecanico: mecA1 })
  assert.deepEqual(osNaLista(arvore), [osB])
  assert.deepEqual(filtroLojas(arvore), [])
  assert.deepEqual(ids(filtroMecanicos(arvore)), [mecB])
})

// Mecânico cadastrado em outra loja do grupo, sem grupos_acesso: entra pelo cadastro, e a OS da loja própria aparece na lista.
test('aux_adm de um grupo só: mecânico cadastrado em outra loja do grupo entra no filtro sem o grupo, e a OS da loja própria aparece na lista', async () => {
  const db = p.db()
  const lojaOutra = await semearLoja(db, A.grupoId, `${P} Loja outra do grupo`)
  const lojaPropria = await semearLoja(db, A.grupoId, `${P} Loja própria do aux`)
  const auxDaPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxPropria', comConta: true })
  const mecOutra = await semearUsuario(db, { ...A, lojaId: lojaOutra }, { papel: 'mecanico', rotulo: 'mecOutra', comConta: true })
  // Sem mecânico atribuído: só o cadastro põe o mecOutra no filtro.
  const osPropria = await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao) values (${lojaPropria}, ${auxDaPropria}, 'OS sintética') returning id`))
  const aux = sessaoDe(A, 'aux_adm', auxDaPropria, { lojaId: lojaPropria })
  const arvore = await telaDe(aux, A.grupoId)
  assert.ok(ids(filtroMecanicos(arvore)).includes(mecOutra), 'o mecânico de outra loja do grupo entra: o filtro é do grupo inteiro')
  assert.ok(!ids(filtroMecanicos(arvore)).includes(mecA2), 'o mecânico do segundo grupo fica de fora')
  assert.ok(filtroMecanicos(arvore).every(m => !m.nome.includes('(')), 'um grupo só na lista: sem rótulo')
  assert.deepEqual(osNaLista(arvore), [osPropria])
})

// Grupo inteiro: quem tem loja no outro grupo e o grupo do aux em grupos_acesso entra, como na dev (usuarioDoGrupo).
// O de outra Conta, com o id deste grupo em grupos_acesso, não entra.
test('aux_adm de um grupo só: mecânico com loja no outro grupo e o grupo do aux em grupos_acesso entra no filtro; o de outra Conta com esse grupo em grupos_acesso não entra', async () => {
  const db = p.db()
  const lojaPropria = await semearLoja(db, A.grupoId, `${P} Loja própria do aux, grupo em grupos_acesso`)
  const auxDaPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxGrupoAcesso', comConta: true })
  const mecLojaA2 = await semearUsuario(db, { ...A, grupoId: grupoA2, lojaId: lojaA2 }, { papel: 'mecanico', rotulo: 'mecLojaA2GrupoAcesso', comConta: true })
  const mecOutraConta = await semearUsuario(db, B, { papel: 'mecanico', rotulo: 'mecContaBGrupoAcesso', comConta: true })
  await db.execute(sql`update usuarios set grupos_acesso = array[${A.grupoId}]::uuid[] where id = any(${sql.param([mecLojaA2, mecOutraConta])}::uuid[])`)
  const arvore = await telaDe(sessaoDe(A, 'aux_adm', auxDaPropria, { lojaId: lojaPropria }), A.grupoId)
  const noFiltro = ids(filtroMecanicos(arvore))
  assert.ok(noFiltro.includes(mecLojaA2), 'o mecânico com loja no outro grupo e o grupo do aux em grupos_acesso entra: a base é o grupo inteiro')
  assert.ok(!noFiltro.includes(mecOutraConta), 'o mecânico da Conta B, com o id deste grupo em grupos_acesso, não entra')
})

test('aux_adm de um grupo só: mecânico cadastrado em outro grupo da mesma Conta, com OS na loja própria, entra no filtro com o grupo dele', async () => {
  const db = p.db()
  const lojaPropria = await semearLoja(db, A.grupoId, `${P} Loja própria do aux de um grupo`)
  const auxDaPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxDeUmGrupo', comConta: true })
  const mecDoA2 = await semearUsuario(db, { ...A, grupoId: grupoA2, lojaId: lojaA2 }, { papel: 'mecanico', rotulo: 'mecDoA2NaOS', comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaPropria}, ${auxDaPropria}, 'OS de mecânico do A2 na loja do aux', ${mecDoA2}) returning id`))
  const arvore = await telaDe(sessaoDe(A, 'aux_adm', auxDaPropria, { lojaId: lojaPropria }), A.grupoId)
  const entrada = filtroMecanicos(arvore).find(m => m.id === mecDoA2)
  assert.ok(entrada, 'o mecânico do outro grupo da mesma Conta, com OS na loja do aux, entra no filtro')
  assert.equal(entrada.nome, `mecDoA2NaOS (${grupoNomeA2})`, 'a lista tem mais de um grupo: sai com o grupo dele')
})

test('aux_adm de um grupo só: mecânico de outra Conta com OS na loja própria não entra no filtro', async () => {
  const db = p.db()
  const lojaPropria = await semearLoja(db, A.grupoId, `${P} Loja própria do aux da Conta A`)
  const auxDaPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxContaA', comConta: true })
  const mecDaB = await semearUsuario(db, B, { papel: 'mecanico', rotulo: 'mecDaBNaOS', comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaPropria}, ${auxDaPropria}, 'OS com mecânico da Conta B na loja da A', ${mecDaB}) returning id`))
  const arvore = await telaDe(sessaoDe(A, 'aux_adm', auxDaPropria, { lojaId: lojaPropria }), A.grupoId)
  assert.ok(ids(filtroMecanicos(arvore)).includes(mecA1), 'controle: o mecânico da A entra no filtro')
  assert.ok(!ids(filtroMecanicos(arvore)).includes(mecDaB), 'o mecânico da Conta B fica fora, mesmo com OS na loja da A')
})

test('aux_adm de um grupo só: mecânico de outro grupo com OS só na loja irmã fica de fora do filtro; com OS na loja própria, entra', async () => {
  const db = p.db()
  const lojaPropria = await semearLoja(db, A.grupoId, `${P} Loja própria do aux, OS de outro grupo`)
  const lojaIrma = await semearLoja(db, A.grupoId, `${P} Loja irmã, OS de outro grupo`)
  const auxDaPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxSoPropria', comConta: true })
  const mecSoIrma = await semearUsuario(db, { ...A, grupoId: grupoA2, lojaId: lojaA2 }, { papel: 'mecanico', rotulo: 'mecSoIrmaA2', comConta: true })
  const mecPropria = await semearUsuario(db, { ...A, grupoId: grupoA2, lojaId: lojaA2 }, { papel: 'mecanico', rotulo: 'mecPropriaA2', comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaIrma}, ${auxDaPropria}, 'OS na loja irmã, com mecânico de outro grupo', ${mecSoIrma}) returning id`))
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaPropria}, ${auxDaPropria}, 'OS na loja própria, com mecânico de outro grupo', ${mecPropria}) returning id`))
  const noFiltro = ids(filtroMecanicos(await telaDe(sessaoDe(A, 'aux_adm', auxDaPropria, { lojaId: lojaPropria }), A.grupoId)))
  assert.ok(noFiltro.includes(mecPropria), 'controle: o de outro grupo com OS na loja própria entra')
  assert.ok(!noFiltro.includes(mecSoIrma), 'o de outro grupo com OS só na loja irmã fica de fora: a lista do aux mostra a loja própria')
})

test('aux_adm de um grupo só: mecânico cadastrado só em outra loja do grupo entra no filtro (o grupo inteiro); o de outro grupo sem OS na loja própria fica de fora', async () => {
  const db = p.db()
  const lojaPropria = await semearLoja(db, A.grupoId, `${P} Loja própria sem OS`)
  const lojaOutra = await semearLoja(db, A.grupoId, `${P} Loja outra sem OS`)
  const auxSemOS = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxSemOS', comConta: true })
  const mecSoOutra = await semearUsuario(db, { ...A, lojaId: lojaOutra }, { papel: 'mecanico', rotulo: 'mecSoOutra', comConta: true })
  const mecPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'mecanico', rotulo: 'mecPropria', comConta: true })
  const arvore = await telaDe(sessaoDe(A, 'aux_adm', auxSemOS, { lojaId: lojaPropria }), A.grupoId)
  assert.ok(propsDe(arvore, OSFiltros), 'o filtro renderiza: a lista vazia abaixo é resultado, não tela ausente')
  const noFiltro = ids(filtroMecanicos(arvore))
  assert.ok(noFiltro.includes(mecSoOutra), 'o cadastrado só em outra loja do grupo entra: o filtro é do grupo inteiro')
  assert.ok(noFiltro.includes(mecPropria), 'controle: o cadastrado da loja própria entra')
  assert.ok(!noFiltro.includes(mecA2), 'o mecânico do segundo grupo fica de fora')
})

test('aux_adm de um grupo: mecânico sem loja com o grupo em grupos_acesso entra no filtro, sem rótulo (um grupo só na lista)', async () => {
  const db = p.db()
  const mecSemLojaDoGrupo = await semearUsuario(db, A, { papel: 'mecanico', rotulo: 'mecSemLojaDoGrupo', semLoja: true, comGrupo: true, comConta: true })
  const arvore = await telaDe(sessaoDe(A, 'aux_adm', auxId, { lojaId: A.lojaId }), A.grupoId)
  const entrada = filtroMecanicos(arvore).find(m => m.id === mecSemLojaDoGrupo)
  assert.ok(entrada, 'o mecânico sem loja, com o grupo do aux em grupos_acesso, entra no filtro')
  assert.equal(entrada.nome, 'mecSemLojaDoGrupo', 'um grupo só na lista: sem rótulo')
})

test('aux_adm de um grupo só: mecânico inativo atribuído a OS da loja própria não entra no filtro (como a lista de mecânicos: só ativos)', async () => {
  const db = p.db()
  const lojaPropria = await semearLoja(db, A.grupoId, `${P} Loja própria do aux inativo`)
  const auxDaPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxInativo', comConta: true })
  const mecInativo = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'mecanico', rotulo: 'mecInativo', comConta: true })
  await db.execute(sql`update usuarios set ativo = false where id = ${mecInativo}`)
  const osPropria = await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaPropria}, ${auxDaPropria}, 'OS sintética', ${mecInativo}) returning id`))
  const mecAtivo = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'mecanico', rotulo: 'mecAtivo', comConta: true })
  const aux = sessaoDe(A, 'aux_adm', auxDaPropria, { lojaId: lojaPropria })
  const arvore = await telaDe(aux, A.grupoId)
  assert.ok(propsDe(arvore, OSFiltros), 'o filtro renderiza: a lista vazia abaixo é resultado, não tela ausente')
  const noFiltro = ids(filtroMecanicos(arvore))
  assert.ok(noFiltro.includes(mecAtivo), 'controle: o ativo da loja própria entra')
  assert.ok(!noFiltro.includes(mecInativo), 'o inativo com OS na loja própria não entra')
  assert.deepEqual(osNaLista(arvore), [osPropria])
})

test('aux_adm de um grupo só: pessoa de outro papel (vendedor) atribuída a OS da loja própria fica fora do filtro de mecânico', async () => {
  const db = p.db()
  const lojaPropria = await semearLoja(db, A.grupoId, `${P} Loja própria do aux de papel`)
  const lojaOutra = await semearLoja(db, A.grupoId, `${P} Loja outra do vendedor`)
  const auxDaPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxPapel', comConta: true })
  const vendedorOutra = await semearUsuario(db, { ...A, lojaId: lojaOutra }, { papel: 'vendedor', rotulo: 'vendedorOutra', comConta: true })
  const osPropria = await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaPropria}, ${auxDaPropria}, 'OS sintética', ${vendedorOutra}) returning id`))
  const mecPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'mecanico', rotulo: 'mecPropriaVend', comConta: true })
  const aux = sessaoDe(A, 'aux_adm', auxDaPropria, { lojaId: lojaPropria })
  const arvore = await telaDe(aux, A.grupoId)
  assert.ok(propsDe(arvore, OSFiltros), 'o filtro renderiza: a lista vazia abaixo é resultado, não tela ausente')
  const noFiltro = ids(filtroMecanicos(arvore))
  assert.ok(noFiltro.includes(mecPropria), 'controle: o mecânico da loja própria entra')
  assert.ok(!noFiltro.includes(vendedorOutra), 'o vendedor com OS na loja própria não entra: não é mecânico')
  assert.deepEqual(osNaLista(arvore), [osPropria])
})

test('Conta B: a consulta não traz mecânico de OS da loja da Conta A, e a lista da A não traz o mecânico da B', async () => {
  const { mecanicosComOSNasLojas } = await import('@/lib/queries/ordens-servico')
  const db = p.db()
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${A.lojaId}, ${auxId}, 'OS sintética', ${mecB}) returning id`))
  const listaDaA = ids(filtroMecanicos(await telaDe(socioA(), A.grupoId)))
  assert.ok(listaDaA.includes(mecA1), 'controle: o mecânico da A aparece na lista da A')
  assert.ok(!listaDaA.includes(mecB), 'o mecânico da Conta B, com OS na loja da A, não aparece na lista da A')
  assert.ok(ids(await mecanicosComOSNasLojas(B.contaId, [B.lojaId])).includes(mecB), 'controle: o mecânico da B aparece na loja da B')
  assert.deepEqual(await mecanicosComOSNasLojas(B.contaId, [A.lojaId]), [])
})

test('Conta B: não vê o mecânico da Conta A atribuído a OS da loja da Conta B', async () => {
  const { mecanicosComOSNasLojas } = await import('@/lib/queries/ordens-servico')
  const db = p.db()
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${B.lojaId}, ${auxBId}, 'OS sintética', ${mecA1}) returning id`))
  const donos = ids(await mecanicosComOSNasLojas(B.contaId, [B.lojaId]))
  assert.ok(donos.includes(mecB), 'controle: o mecânico da B aparece na loja da B')
  assert.ok(!donos.includes(mecA1), 'o mecânico da A não aparece, mesmo atribuído a OS da loja da B')
})

test('aux de grupo marcado: a lista traz os dois grupos, então o mecânico de outra loja do grupo sai com o grupo dele (459, 02/12)', async () => {
  const db = p.db()
  const lojaPropria = await semearLoja(db, A.grupoId, `${P} Loja própria do aux marcado`)
  const lojaOutra = await semearLoja(db, A.grupoId, `${P} Loja outra do mecânico marcado`)
  const auxDaPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxMarcado', comConta: true })
  const mecOutra = await semearUsuario(db, { ...A, lojaId: lojaOutra }, { papel: 'mecanico', rotulo: 'mecOutraMarcado', comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaPropria}, ${auxDaPropria}, 'OS sintética', ${mecOutra}) returning id`))
  const aux = sessaoDe(A, 'aux_adm', auxDaPropria, { lojaId: lojaPropria, gruposAcesso: [grupoA2] })
  const arvore = await telaDe(aux, A.grupoId)
  const entrada = filtroMecanicos(arvore).find(m => m.id === mecOutra)
  assert.ok(entrada, 'o mecânico atribuído a OS da loja própria está no filtro')
  const nomeDoGrupoA = (await execRows(sql`select nome from grupos where id = ${A.grupoId}`))[0].nome
  assert.equal(entrada.nome, `mecOutraMarcado (${nomeDoGrupoA})`, 'lista de dois grupos: o rótulo leva o grupo dele')
})

test('aux de grupo marcado: lista de dois grupos; o mecânico cadastrado no A2, com OS na loja própria, sai com o grupo dele (A2), e o cadastrado do A com o grupo A', async () => {
  const db = p.db()
  const lojaPropria = await semearLoja(db, A.grupoId, `${P} Loja própria do aux, grupo do mecânico`)
  const auxDaPropria = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxGrupoMec', comConta: true })
  const cadastradoA = await semearUsuario(db, { ...A, lojaId: lojaPropria }, { papel: 'mecanico', rotulo: 'cadastradoA', comConta: true })
  const mecDoA2 = await semearUsuario(db, { ...A, grupoId: grupoA2, lojaId: lojaA2 }, { papel: 'mecanico', rotulo: 'mecDoA2', comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaPropria}, ${auxDaPropria}, 'OS sintética', ${mecDoA2}) returning id`))
  const aux = sessaoDe(A, 'aux_adm', auxDaPropria, { lojaId: lojaPropria, gruposAcesso: [grupoA2] })
  const arvore = await telaDe(aux, A.grupoId)
  const nomeDoGrupoA = (await execRows(sql`select nome from grupos where id = ${A.grupoId}`))[0].nome
  const nomeDoMecDoA2 = filtroMecanicos(arvore).find(m => m.id === mecDoA2)?.nome
  const nomeDoCadastradoA = filtroMecanicos(arvore).find(m => m.id === cadastradoA)?.nome
  assert.equal(nomeDoMecDoA2, `mecDoA2 (${grupoNomeA2})`, 'o grupo é o do cadastro do mecânico (A2), não o da loja da OS (A)')
  assert.equal(nomeDoCadastradoA, `cadastradoA (${nomeDoGrupoA})`)
})

test('aux com grupos marcados: a lista de OS traz as OS das lojas dos dois grupos visíveis, e a OS da Conta B não sai (459, 02/12)', async () => {
  const aux = sessaoDe(A, 'aux_adm', auxId, { lojaId: A.lojaId, gruposAcesso: [grupoA2] })
  const lista = osNaLista(await telaDe(aux, A.grupoId))
  assert.ok(lista.includes(osA1), 'controle: a OS da loja própria sai')
  assert.ok(lista.includes(osA2), 'a OS da loja do segundo grupo visível sai')
  assert.ok(!lista.includes(osB), 'a OS da Conta B não sai')
})

test('aux de um grupo só: a lista de OS fica na própria loja, sem a OS de loja de outro grupo', async () => {
  const aux = sessaoDe(A, 'aux_adm', auxId, { lojaId: A.lojaId })
  const lista = osNaLista(await telaDe(aux, A.grupoId))
  assert.ok(lista.includes(osA1), 'controle: a OS da loja própria sai')
  assert.ok(!lista.includes(osA2), 'a OS da loja de outro grupo não sai')
})

test('contagem dos botões de status: a loja da Conta B pedida na URL não entra na contagem', async () => {
  const padrao = propsDe(await telaDe(socioA(), A.grupoId), OSFiltros)?.contagem as Record<string, number>
  const comLojaB = propsDe(await telaDe(socioA(), A.grupoId, { loja: B.lojaId }), OSFiltros)?.contagem as Record<string, number>
  assert.ok(Object.values(padrao).some(n => n > 0), 'controle: a contagem tem OS da visão do sócio')
  assert.deepEqual(comLojaB, padrao, 'a loja da Conta B na URL não muda a contagem')
})

test('sócio de A: mecânico de grupo da Conta A que o sócio não vê, atribuído a OS de loja visível, entra no filtro com o grupo dele', async () => {
  const db = p.db()
  const mecC = await semearUsuario(db, { ...A, grupoId: grupoC.grupoId, lojaId: grupoC.lojaId }, { papel: 'mecanico', rotulo: 'mecC', comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${A.lojaId}, ${auxId}, 'OS sintética', ${mecC}) returning id`))
  const arvore = await telaDe(socioA(), A.grupoId)
  const nomeDoGrupoC = (await execRows(sql`select nome from grupos where id = ${grupoC.grupoId}`))[0].nome
  const entrada = filtroMecanicos(arvore).find(m => m.id === mecC)
  assert.ok(entrada, 'o mecânico de grupo que o sócio não vê, atribuído a OS de loja visível, está no filtro')
  assert.ok(entrada.nome.endsWith(`(${nomeDoGrupoC})`), `rótulo sem o grupo do próprio mecânico: "${entrada.nome}"`)
})

test('admin_geral: dois homônimos, um cadastrado no grupo ativo e outro cadastrado em outro grupo com OS na loja A, saem cada um com o grupo do cadastro', async () => {
  const db = p.db()
  const nomeDoGrupoA = (await execRows(sql`select nome from grupos where id = ${A.grupoId}`))[0].nome
  const homonimoA = await semearUsuario(db, A, { papel: 'mecanico', rotulo: 'homonimoA', nomeDoUsuario: 'Homônimo', comConta: true })
  const homonimoA2 = await semearUsuario(db, { ...A, grupoId: grupoA2, lojaId: lojaA2 }, { papel: 'mecanico', rotulo: 'homonimoA2', nomeDoUsuario: 'Homônimo', comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${A.lojaId}, ${auxId}, 'OS do homônimo', ${homonimoA2}) returning id`))
  const arvore = await telaDe({ ...socioA(), papel: 'admin_geral' }, A.grupoId)
  const nomes = new Map(filtroMecanicos(arvore).map(m => [m.id, m.nome]))
  assert.equal(nomes.get(homonimoA), `Homônimo (${nomeDoGrupoA})`, 'o cadastrado do grupo ativo sai com o grupo, porque a lista tem dois grupos')
  assert.equal(nomes.get(homonimoA2), `Homônimo (${grupoNomeA2})`, 'o cadastrado em outro grupo, com OS na loja A, sai com o grupo dele')
})

test('Conta A: mecânico com loja da Conta B (dado inconsistente), atribuído a OS da loja A2, sai com o grupo da OS e sem o grupo da B', async () => {
  const db = p.db()
  const nomeDoGrupoB = (await execRows(sql`select g.nome from grupos g join lojas l on l.grupo_id = g.id where l.id = ${B.lojaId}`))[0].nome
  const mecComLojaDeB = await semearUsuario(db, A, { papel: 'mecanico', rotulo: 'mecComLojaDeB', comConta: true })
  await db.execute(sql`update usuarios set loja_id = ${B.lojaId} where id = ${mecComLojaDeB}`)
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaA2}, ${auxId}, 'OS com mecânico de outra Conta na loja', ${mecComLojaDeB}) returning id`))
  const arvore = await telaDe(socioA(), A.grupoId)
  const entrada = filtroMecanicos(arvore).find(m => m.id === mecComLojaDeB)
  assert.ok(entrada, 'o mecânico atribuído a OS da A está no filtro')
  assert.equal(entrada.nome, `mecComLojaDeB (${grupoNomeA2})`, 'sai com o grupo da loja da OS')
  assert.ok(!entrada.nome.includes(nomeDoGrupoB), 'o grupo da Conta B não aparece no nome')
})

test('admin_geral: mecânico sem loja com grupo de outra Conta em grupos_acesso, atribuído a OS da loja A, não leva o nome desse grupo', async () => {
  const db = p.db()
  const nomeDoGrupoB = (await execRows(sql`select nome from grupos where id = ${B.grupoId}`))[0].nome
  const mecDeGrupoDeB = await semearUsuario(db, { ...A, grupoId: B.grupoId }, { papel: 'mecanico', rotulo: 'mecDeGrupoDeB', semLoja: true, comGrupo: true, comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${A.lojaId}, ${auxId}, 'OS de mecânico com grupo da Conta B', ${mecDeGrupoDeB}) returning id`))
  const arvore = await telaDe({ ...socioA(), papel: 'admin_geral' }, A.grupoId)
  const entrada = filtroMecanicos(arvore).find(m => m.id === mecDeGrupoDeB)
  assert.ok(entrada, 'o mecânico atribuído a OS da loja A está no filtro')
  assert.ok(!entrada.nome.includes(nomeDoGrupoB), 'o grupo da Conta B não aparece no nome: o rótulo usa só os grupos da Conta do grupo ativo')
})

test('mecânico sem loja atribuído a OS sai com o grupo da loja da OS', async () => {
  const db = p.db()
  const mecSemLoja = await semearUsuario(db, A, { papel: 'mecanico', rotulo: 'mecSemLoja', semLoja: true, comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${lojaA2}, ${auxId}, 'OS de mecânico sem loja', ${mecSemLoja}) returning id`))
  const arvore = await telaDe(socioA(), A.grupoId)
  const entrada = filtroMecanicos(arvore).find(m => m.id === mecSemLoja)
  assert.ok(entrada, 'o mecânico sem loja atribuído a OS entra no filtro')
  assert.equal(entrada.nome, `mecSemLoja (${grupoNomeA2})`)
})

test('sócio com a loja A escolhida: mecânico sem loja, de grupos_acesso do A2 e com OS na loja do A, sai com o grupo dele (A2); o cadastrado do A sai com o A', async () => {
  const db = p.db()
  const mecDoA2SemLoja = await semearUsuario(db, { ...A, grupoId: grupoA2 }, { papel: 'mecanico', rotulo: 'mecDoA2SemLoja', semLoja: true, comGrupo: true, comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${A.lojaId}, ${auxId}, 'OS de mecânico do A2 sem loja', ${mecDoA2SemLoja}) returning id`))
  const nomeDoGrupoA = (await execRows(sql`select nome from grupos where id = ${A.grupoId}`))[0].nome
  const arvore = await telaDe(socioA(), A.grupoId, { loja: A.lojaId })
  const nomes = Object.fromEntries(filtroMecanicos(arvore).map(m => [m.id, m.nome]))
  assert.equal(nomes[mecDoA2SemLoja], `mecDoA2SemLoja (${grupoNomeA2})`, 'sai com o grupo de grupos_acesso, não com o da loja da OS')
  assert.equal(nomes[mecA1], `mecA1 (${nomeDoGrupoA})`, 'o cadastrado do A sai com o A')
})

test('sócio com loja escolhida: traz o cadastrado da loja e o atribuído a OS dela, sem o cadastrado do grupo A2; os dois saem com o grupo no nome', async () => {
  const db = p.db()
  const atribuidoDeA2 = await semearUsuario(db, { ...A, grupoId: grupoA2, lojaId: lojaA2 }, { papel: 'mecanico', rotulo: 'atribuidoDeA2', comConta: true })
  await guardaOS(idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao, mecanico_id) values (${A.lojaId}, ${auxId}, 'OS sintética', ${atribuidoDeA2}) returning id`))
  const arvore = await telaDe(socioA(), A.grupoId, { loja: A.lojaId })
  const filtro = filtroMecanicos(arvore)
  const idsDoFiltro = filtro.map(m => m.id)
  const nomeDoGrupoA = (await execRows(sql`select nome from grupos where id = ${A.grupoId}`))[0].nome
  assert.ok(idsDoFiltro.includes(mecA1), 'o cadastrado da loja escolhida entra')
  assert.ok(!idsDoFiltro.includes(mecA2), 'o cadastrado do grupo A2 sai')
  assert.ok(idsDoFiltro.includes(atribuidoDeA2), 'o atribuído a OS da loja escolhida entra, mesmo cadastrado em outra loja')
  const nomeDe = (id: string) => filtro.find(m => m.id === id)?.nome
  assert.equal(nomeDe(mecA1), `mecA1 (${nomeDoGrupoA})`, 'o cadastrado sai com o grupo dele')
  assert.equal(nomeDe(atribuidoDeA2), `atribuidoDeA2 (${grupoNomeA2})`, 'o atribuído sai com o grupo da loja dele')
})

// Sem loja, com os dois grupos em grupos_acesso: entra com a loja de qualquer um deles escolhida (regra da dev, usuarioDoGrupo).
test('sócio com loja escolhida: mecânico sem loja e com os dois grupos em grupos_acesso entra no filtro, com a loja do A2 e com a do A', async () => {
  const db = p.db()
  const mecDosDois = await semearUsuario(db, A, { papel: 'mecanico', rotulo: 'mecDosDois', semLoja: true, comConta: true })
  await db.execute(sql`update usuarios set grupos_acesso = array[${A.grupoId}, ${grupoA2}]::uuid[] where id = ${mecDosDois}`)
  const comLojaA2 = await telaDe(socioA(), A.grupoId, { loja: lojaA2 })
  const comLojaA = await telaDe(socioA(), A.grupoId, { loja: A.lojaId })
  assert.ok(ids(filtroMecanicos(comLojaA2)).includes(mecDosDois), 'com a loja do segundo grupo escolhida, entra')
  assert.ok(ids(filtroMecanicos(comLojaA)).includes(mecDosDois), 'controle: com a loja do primeiro grupo escolhida, também entra')
})

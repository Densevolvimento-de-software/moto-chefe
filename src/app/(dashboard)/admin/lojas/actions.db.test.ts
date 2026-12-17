// Teste de banco: Postgres descartável. Cadastro comum de loja (#321): criar e editar não gravam a marcação
// "Loja MotoChefe", nem com o campo a mais no formulário. Recusas de criar, editar e desativar voltam como
// valor, não lançadas (#404). Criar loja com o CNPJ e o tipo (loja ou CD), decididos pela liberação gradual do grupo
// (#632); trocar o CNPJ de uma loja (#632, PR3). Corrigir os dados de um CNPJ passou para o Editar Grupo (#632, PR5b; testes em
// admin/grupos/actions.db.test.ts). Fronteira mockada: sessão, next/cache e geocodificação.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, idDoInsert, semearContaBase, semearContaVazia, semearDoisCnpjs, semearGrupo, semearGrupoSemLoja, semearLoja, semearMoto, semearUsuario } from '@/test/semear-conta'
import { semearPrecoPadrao } from '@/test/semear-preco-padrao'
import { semearContaComMotos } from '@/test/semear-motos'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { novoEsperando, sessaoQueSegura } from '@/test/corrida'
import { falharInsertQuando, MENSAGEM_DA_FALHA } from '@/test/falhar-insert'
import { formatarCpfCnpj } from '@/lib/documento'
import { CHAVE_GRUPO_VARIOS_CNPJS } from '@/lib/liberacao-gradual-lista'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

// Quem está logado: o id do usuário no token (fronteira do Supabase). O papel vem do banco, como em produção.
let logadoComo: string | null = null
mock.module('@/lib/supabase/server', { namedExports: {
  createClient: async () => ({ auth: { getClaims: async () => ({
    data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null,
  }) } }),
} })
mock.module('next/cache', { namedExports: { revalidatePath: () => {}, revalidateTag: () => {} } })
// Sem rede: a geocodificação do CEP não entra no teste.
mock.module('@/lib/frete', { namedExports: {
  geocodificarSeInformado: async () => ({ geo: { cep: null, latitude: null, longitude: null }, geocodificado: true }),
} })

let actions: typeof import('./actions')
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let soltarTrava: (() => Promise<void>) | undefined

// Liga a liberação do grupo (só pelo helper, que exige a trava do banco de teste): do before ao after.
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('./actions')
  soltarTrava = await travarChaveDeTeste()
})
// A liberação nasce desligada em cada teste; cada teste liga o que precisa.
beforeEach(() => desligarLiberacao(db, CHAVE_GRUPO_VARIOS_CNPJS))
after(async () => {
  try {
    await desligarLiberacao(db, CHAVE_GRUPO_VARIOS_CNPJS)
  } finally {
    await soltarTrava?.()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

// Rótulo único por execução: o e-mail de usuario é único no banco, e o test:db local pode reaproveitar o banco.
const u = () => randomUUID().slice(0, 8)
const marcadaDaLoja = async (id: string) =>
  (await execRows(sql`select loja_motochefe from lojas where id = ${id}`))[0].loja_motochefe
const formulario = (campos: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(campos)) f.set(k, v)
  return f
}

test('editar loja não altera a marcação, nem com lojaMotochefe no formulário', async () => {
  logadoComo = await semearUsuario(db, await semearContaBase(db, { prefixo: 'MCL0', nome: 'Adm', cnpj: cnpjDeTeste() }), { papel: 'admin_geral', rotulo: `admin-lojas-${u()}`, semLoja: true })
  const conta = await semearContaBase(db, { prefixo: 'MCL1', nome: 'A', cnpj: cnpjDeTeste() })
  const outra = await semearLoja(db, conta.grupoId, `Loja MCL1 Outra ${randomUUID()}`)
  await db.execute(sql`update lojas set loja_motochefe = true where id = ${conta.lojaId}`)

  assert.equal((await actions.editarLojaAction(conta.lojaId, formulario({ nome: 'Loja MCL1 A', cidade: 'C', endereco: 'R', lojaMotochefe: 'false' }))).ok, true)
  assert.equal((await actions.editarLojaAction(outra, formulario({ nome: 'Loja MCL1 Outra', cidade: 'C', endereco: 'R', lojaMotochefe: 'true' }))).ok, true)

  assert.equal(await marcadaDaLoja(conta.lojaId), true, 'loja marcada não pode ser desmarcada pelo formulário')
  assert.equal(await marcadaDaLoja(outra), false, 'loja desmarcada não pode ser marcada pelo formulário')
})

test('criar loja nova nasce desmarcada, mesmo com lojaMotochefe no formulário', async () => {
  logadoComo = await semearUsuario(db, await semearContaBase(db, { prefixo: 'MCL0b', nome: 'Adm', cnpj: cnpjDeTeste() }), { papel: 'admin_geral', rotulo: `admin-lojas2-${u()}`, semLoja: true })
  const conta = await semearContaBase(db, { prefixo: 'MCL2', nome: 'A', cnpj: cnpjDeTeste() })
  const nome = `Loja MCL2 Nova ${randomUUID()}`
  const r = await actions.criarLojaAction(formulario({ grupoId: conta.grupoId, nome, cidade: 'C', endereco: 'R', lojaMotochefe: 'true' }))
  assert.deepEqual(r, { ok: true, dados: { geocodificado: true } })
  const [nova] = await execRows(sql`select loja_motochefe from lojas where nome = ${nome}`)
  assert.equal(nova.loja_motochefe, false)
})

// #626, critério 5: criar, editar e desativar loja são ações só do admin_geral. O pedido forjado da Conta B,
// com o grupo, a loja ou o CD da Conta A, recebe a recusa, e as lojas da A seguem iguais.
test('pedido forjado: aux_adm, admin_socio e admin_rede da Conta B não criam, não editam e não desativam loja nem CD da Conta A', async () => {
  const a = await semearContaBase(db, { prefixo: 'MCL3', nome: 'A', cnpj: cnpjDeTeste() })
  const cdDeA = await idDoInsert(db, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo)
    values (${`CD MCL3 ${randomUUID()}`}, 'C', 'R', ${a.grupoId}, 'cd') returning id`)
  const b = await semearContaBase(db, { prefixo: 'MCL4', nome: 'B', cnpj: cnpjDeTeste() })
  const lojasDeA = sql`select id, nome, cidade, endereco, ativa, tipo from lojas where grupo_id = ${a.grupoId} order by id`
  const antes = await execRows(lojasDeA)
  const forjado = formulario({ grupoId: a.grupoId, nome: `Loja MCL4 Forjada ${randomUUID()}`, cidade: 'X', endereco: 'X' })
  const recusa = { ok: false, erro: 'Acesso restrito ao Admin Geral' }
  for (const papel of ['aux_adm', 'admin_socio', 'admin_rede']) {
    logadoComo = await semearUsuario(db, b, { papel, rotulo: `forjado-${papel}-${u()}` })
    assert.deepEqual(await actions.criarLojaAction(forjado), recusa, papel)
    for (const id of [a.lojaId, cdDeA]) {
      assert.deepEqual(await actions.editarLojaAction(id, forjado), recusa, papel)
      assert.deepEqual(await actions.desativarLojaAction(id), recusa, papel)
    }
  }
  assert.equal(antes.length, 2)
  assert.deepEqual(await execRows(lojasDeA), antes)
})

const ativaDaLoja = async (id: string) => (await execRows(sql`select ativa from lojas where id = ${id}`))[0].ativa

const logarAdmin = async (prefixo: string) => {
  logadoComo = await semearUsuario(db, await semearContaBase(db, { prefixo, nome: 'Adm', cnpj: cnpjDeTeste() }), { papel: 'admin_geral', rotulo: `admin-${prefixo}-${u()}`, semLoja: true })
}

test('desativar loja com moto ativa devolve a recusa com a frase e a loja continua ativa', async () => {
  await logarAdmin('MCL3a')
  const c = await semearContaComMotos(db, 'MCL3', `M${u()}`, cnpjDeTeste(), cnpjDeTeste())
  const loja = await semearLoja(db, c.base.grupoId, `Loja MCL3 ${randomUUID()}`)
  await c.novaMoto('X', loja)

  assert.deepEqual(await actions.desativarLojaAction(loja),
    { ok: false, erro: 'Loja possui 1 moto(s) ativa(s). Transfira-as antes de desativar.' })
  assert.equal(await ativaDaLoja(loja), true)
})

test('desativar loja com usuário lotado devolve a recusa com a frase e a loja continua ativa', async () => {
  await logarAdmin('MCL4a')
  const conta = await semearContaBase(db, { prefixo: 'MCL4', nome: 'A', cnpj: cnpjDeTeste() })
  await semearUsuario(db, conta, { papel: 'vendedor', rotulo: `vend-${u()}` })

  assert.deepEqual(await actions.desativarLojaAction(conta.lojaId),
    { ok: false, erro: 'Loja possui 1 usuário(s) associado(s). Reatribua-os antes de desativar.' })
  assert.equal(await ativaDaLoja(conta.lojaId), true)
})

test('desativar loja sem moto nem usuário desativa', async () => {
  await logarAdmin('MCL5a')
  const conta = await semearContaBase(db, { prefixo: 'MCL5', nome: 'A', cnpj: cnpjDeTeste() })

  assert.deepEqual(await actions.desativarLojaAction(conta.lojaId), { ok: true, dados: undefined })
  assert.equal(await ativaDaLoja(conta.lojaId), false)
})

test('quem não é admin_geral recebe a recusa como valor em criar, editar e desativar, e nada grava', async () => {
  const conta = await semearContaBase(db, { prefixo: 'MCL6', nome: 'A', cnpj: cnpjDeTeste() })
  logadoComo = await semearUsuario(db, conta, { papel: 'admin_socio', rotulo: `socio-${u()}`, semLoja: true, comGrupo: true })
  const recusa = { ok: false, erro: 'Acesso restrito ao Admin Geral' }
  const nome = `Loja MCL6 Nova ${randomUUID()}`

  assert.deepEqual(await actions.criarLojaAction(formulario({ grupoId: conta.grupoId, nome, cidade: 'C', endereco: 'R' })), recusa)
  assert.deepEqual(await actions.editarLojaAction(conta.lojaId, formulario({ nome: 'Renomeada', cidade: 'C', endereco: 'R' })), recusa)
  assert.deepEqual(await actions.desativarLojaAction(conta.lojaId), recusa)

  assert.equal((await execRows(sql`select 1 from lojas where nome = ${nome}`)).length, 0)
  const [loja] = await execRows(sql`select nome, ativa from lojas where id = ${conta.lojaId}`)
  assert.notEqual(loja.nome, 'Renomeada')
  assert.equal(loja.ativa, true)
})

test('criar loja sem grupo devolve a recusa com a frase', async () => {
  await logarAdmin('MCL7a')
  assert.deepEqual(await actions.criarLojaAction(formulario({ nome: `Loja MCL7 ${randomUUID()}`, cidade: 'C', endereco: 'R' })),
    { ok: false, erro: 'Selecione o grupo' })
})

// ─── #632 (PR2): o CNPJ e o tipo da loja ──────────────────────────────────────────────────────────────────────────────
// O formulário de hoje não manda tipo nem CNPJ. Os campos novos: `tipo` (loja, o padrão, ou cd) e o CNPJ, que é `cnpjGrupoId`
// (um CNPJ que o grupo já tem) ou os 6 campos de um CNPJ novo (cnpj, razaoSocial, enderecoSede, cidadeSede, comarcaForo,
// emailContador). A liberação gradual `grupo_varios_cnpjs` do grupo da loja decide o que vale. Cada recusa prova que nada gravou.
const CHAVE = CHAVE_GRUPO_VARIOS_CNPJS

// Frases aprovadas no protótipo (TEXTOS.md), por extenso: se o texto mudar, o teste avisa.
const FRASE_INVALIDO = 'O CNPJ não é válido. Confira os números.'
const FRASE_OUTRO_GRUPO = 'Este CNPJ já está em outro grupo. Cada CNPJ fica em um grupo só.'
const FRASE_JA_E_DO_GRUPO = 'Este CNPJ já é deste grupo. Escolha ele na lista, em "CNPJ da loja".'
const FRASE_NAO_ENCONTRADO = 'CNPJ não encontrado neste grupo.'
const FRASE_UM_CNPJ_SO = 'Este grupo usa um CNPJ só. A loja usa ele.'

const recusaCom = (erro: string) => ({ ok: false, erro })
const CAMPOS = sql`cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador`
const novoCnpj = (cnpj: string) => ({
  cnpj, razaoSocial: 'EMPRESA NOVA LTDA', enderecoSede: 'Rua Nova, 10', cidadeSede: 'Cidade Nova', comarcaForo: 'Comarca Nova',
  emailContador: 'contador@teste.invalid',
})
// Os mesmos 6 campos como saem do banco (`grupos` e `cnpjs_grupo` guardam com os mesmos nomes de coluna).
const gravadoDe = (cnpj: string) => ({
  cnpj, razao_social: 'EMPRESA NOVA LTDA', endereco_sede: 'Rua Nova, 10', cidade_sede: 'Cidade Nova', comarca_foro: 'Comarca Nova',
  email_contador: 'contador@teste.invalid',
})
const nomeDaLoja = () => `Loja MCL8 ${randomUUID()}`
const criar = (grupoId: string, nome: string, campos: Record<string, string> = {}) =>
  actions.criarLojaAction(formulario({ grupoId, nome, cidade: 'C', endereco: 'R', ...campos }))

const contaDe = (nome: string) => semearContaBase(db, { prefixo: 'MCL8', nome: `${nome} ${u()}`, cnpj: cnpjDeTeste() })
// Grupo sem nenhum CNPJ (a 0253 deixa): o estado em que a 1ª loja traz o CNPJ.
async function grupoSemCnpj() {
  const contaId = await semearContaVazia(db, { prefixo: 'MCL8', nome: `Sem ${u()}` })
  return idDoInsert(db, sql`insert into grupos (nome, cnpj, conta_id) values (${`MCL8 Sem CNPJ ${randomUUID()}`}, null, ${contaId}) returning id`)
}
const cadastroDoGrupo = async (grupoId: string) => ({
  grupo: (await execRows(sql`select ${CAMPOS} from grupos where id = ${grupoId}`))[0],
  cnpjs: await execRows(sql`select id, ${CAMPOS} from cnpjs_grupo where grupo_id = ${grupoId} order by id`),
})
const lojaCriada = (nome: string) => execRows(sql`select tipo, cnpj_grupo_id, grupo_id from lojas where nome = ${nome}`)
/** Tudo o que criar uma loja pode mexer num grupo. Igual antes e depois = a recusa não gravou nada. */
const fotoDoGrupo = async (grupoId: string) => ({
  ...(await cadastroDoGrupo(grupoId)),
  lojas: await execRows(sql`select id, nome, tipo, cnpj_grupo_id from lojas where grupo_id = ${grupoId} order by id`),
})

// C3: a prova da escrita dupla. Depois da 1ª loja, as colunas de `grupos` guardam os mesmos 6 campos da linha de `cnpjs_grupo`.
test('grupo sem CNPJ: a loja com CNPJ novo cria a linha com os 6 campos (só dígitos), nasce nela e o grupo recebe os mesmos 6', async () => {
  await logarAdmin('MCL8a')
  const grupoId = await grupoSemCnpj()
  const cnpj = cnpjDeTeste()
  const nome = nomeDaLoja()

  assert.deepEqual(await criar(grupoId, nome, novoCnpj(formatarCpfCnpj(cnpj))), { ok: true, dados: { geocodificado: true } })

  const { grupo, cnpjs } = await cadastroDoGrupo(grupoId)
  assert.equal(cnpjs.length, 1)
  const { id, ...campos } = cnpjs[0]
  assert.deepEqual(campos, gravadoDe(cnpj))
  assert.deepEqual(grupo, gravadoDe(cnpj))
  assert.deepEqual(await lojaCriada(nome), [{ tipo: 'loja', cnpj_grupo_id: id, grupo_id: grupoId }])
})

test('grupo sem CNPJ e sem os dados de um CNPJ novo: a recusa pede o CNPJ, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const grupoId = await grupoSemCnpj()
  const antes = await fotoDoGrupo(grupoId)

  assert.deepEqual(await criar(grupoId, nomeDaLoja()), recusaCom('Este grupo ainda não tem CNPJ. Informe os dados do CNPJ da loja.'))

  assert.deepEqual(await fotoDoGrupo(grupoId), antes)
})

// C1: guarda, não prova. O formulário de hoje (sem tipo nem CNPJ) já funcionava pelo gatilho da 0227; continua igual.
test('formulário de hoje, grupo de 1 CNPJ: a loja nasce nesse CNPJ, com tipo loja, e o cadastro do grupo não muda', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('C1')
  const antes = await cadastroDoGrupo(conta.grupoId)
  const nome = nomeDaLoja()

  assert.equal((await criar(conta.grupoId, nome)).ok, true)

  assert.deepEqual(await lojaCriada(nome), [{ tipo: 'loja', cnpj_grupo_id: await cnpjIdDoGrupo(db, conta.grupoId), grupo_id: conta.grupoId }])
  assert.deepEqual(await cadastroDoGrupo(conta.grupoId), antes)
})

test('chave ligada, grupo com 2 CNPJs: a loja escolhe o 2º CNPJ e nasce nele, sem mexer no cadastro do grupo', async () => {
  await logarAdmin('MCL8a')
  const g = await semearDoisCnpjs(db, { prefixo: 'MCL8', nome: `Dois ${u()}` })
  await ligarLiberacao(db, CHAVE, 'escolhidos', [g.grupoId])
  const antes = await cadastroDoGrupo(g.grupoId)
  const nome = nomeDaLoja()

  assert.equal((await criar(g.grupoId, nome, { cnpjGrupoId: g.cnpjBId })).ok, true)

  assert.deepEqual(await lojaCriada(nome), [{ tipo: 'loja', cnpj_grupo_id: g.cnpjBId, grupo_id: g.grupoId }])
  assert.deepEqual(await cadastroDoGrupo(g.grupoId), antes)
})

test('chave ligada, grupo com 2 CNPJs e sem escolha: a recusa pede o CNPJ da loja, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const g = await semearDoisCnpjs(db, { prefixo: 'MCL8', nome: `Dois ${u()}` })
  await ligarLiberacao(db, CHAVE, 'escolhidos', [g.grupoId])
  const antes = await fotoDoGrupo(g.grupoId)

  assert.deepEqual(await criar(g.grupoId, nomeDaLoja()), recusaCom('Escolha o CNPJ da loja.'))

  assert.deepEqual(await fotoDoGrupo(g.grupoId), antes)
})

test('chave ligada, grupo de 1 CNPJ: o CNPJ novo vira o 2º, a loja nasce nele e o cadastro do grupo não muda', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('Segundo')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [conta.grupoId])
  const antes = await cadastroDoGrupo(conta.grupoId)
  const cnpj = cnpjDeTeste()
  const nome = nomeDaLoja()

  assert.equal((await criar(conta.grupoId, nome, novoCnpj(cnpj))).ok, true)

  const depois = await cadastroDoGrupo(conta.grupoId)
  assert.deepEqual(depois.grupo, antes.grupo)
  assert.equal(depois.cnpjs.length, 2)
  const novo = depois.cnpjs.find(c => c.cnpj === cnpj)
  assert.ok(novo)
  const { id, ...campos } = novo
  assert.deepEqual(campos, gravadoDe(cnpj))
  assert.deepEqual(await lojaCriada(nome), [{ tipo: 'loja', cnpj_grupo_id: id, grupo_id: conta.grupoId }])
})

// C4: o pedido forjado com a chave desligada. A tela esconde o CD e o outro CNPJ; o servidor recusa mesmo assim.
test('chave desligada: CNPJ novo num grupo que já tem CNPJ é recusado com a frase, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('Forjado')
  const antes = await fotoDoGrupo(conta.grupoId)

  assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), novoCnpj(cnpjDeTeste())), recusaCom(FRASE_UM_CNPJ_SO))

  assert.deepEqual(await fotoDoGrupo(conta.grupoId), antes)
})

test('chave desligada: CD é recusado com a frase, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('ForjadoCd')
  const antes = await fotoDoGrupo(conta.grupoId)

  assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), { tipo: 'cd' }), recusaCom('O CD ainda não está liberado para este grupo.'))

  assert.deepEqual(await fotoDoGrupo(conta.grupoId), antes)
})

test('a chave vale pelo grupo da loja nova: liberada para outro grupo, o CNPJ novo e o CD seguem recusados', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('Desligado')
  const outro = await contaDe('Liberado')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [outro.grupoId])
  const antes = await fotoDoGrupo(conta.grupoId)

  assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), novoCnpj(cnpjDeTeste())), recusaCom(FRASE_UM_CNPJ_SO))
  assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), { tipo: 'cd' }), recusaCom('O CD ainda não está liberado para este grupo.'))

  assert.deepEqual(await fotoDoGrupo(conta.grupoId), antes)
})

// C5
test('chave ligada: o CD grava tipo cd e nenhum CNPJ, e os CNPJs do grupo ficam como estão', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('Cd')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [conta.grupoId])
  const antes = await cadastroDoGrupo(conta.grupoId)
  const nome = `CD MCL8 ${randomUUID()}`

  assert.equal((await criar(conta.grupoId, nome, { tipo: 'cd' })).ok, true)

  assert.deepEqual(await lojaCriada(nome), [{ tipo: 'cd', cnpj_grupo_id: null, grupo_id: conta.grupoId }])
  assert.deepEqual(await cadastroDoGrupo(conta.grupoId), antes)
})

test('chave ligada: o CD com um CNPJ (do grupo ou novo) é recusado, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('CdComCnpj')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [conta.grupoId])
  const antes = await fotoDoGrupo(conta.grupoId)

  assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), { tipo: 'cd', cnpjGrupoId: await cnpjIdDoGrupo(db, conta.grupoId) }), recusaCom('O CD não tem CNPJ.'))
  assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), { tipo: 'cd', ...novoCnpj(cnpjDeTeste()) }), recusaCom('O CD não tem CNPJ.'))

  assert.deepEqual(await fotoDoGrupo(conta.grupoId), antes)
})

test('tipo fora de loja e cd, ou um CNPJ da lista junto com um CNPJ novo: recusa com a frase, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('Confuso')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [conta.grupoId])
  const antes = await fotoDoGrupo(conta.grupoId)

  for (const tipo of ['CD', 'galpao']) {
    assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), { tipo }), recusaCom('Escolha se é Loja ou CD.'), tipo)
  }
  assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), { cnpjGrupoId: await cnpjIdDoGrupo(db, conta.grupoId), ...novoCnpj(cnpjDeTeste()) }),
    recusaCom('Escolha um CNPJ da lista ou cadastre um novo, não os dois.'))

  assert.deepEqual(await fotoDoGrupo(conta.grupoId), antes)
})

// Q9: o dígito verificador errado é recusado, na criação da loja como no ponto da escrita.
test('CNPJ novo com dígito verificador errado, curto ou repetido: recusa com a frase, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const grupoId = await grupoSemCnpj()
  const antes = await fotoDoGrupo(grupoId)

  // 11222333000181 tem dígito verificador válido; com o último dígito trocado, não.
  for (const cnpj of ['11222333000182', '1122233300018', '11111111111111', 'sem números']) {
    assert.deepEqual(await criar(grupoId, nomeDaLoja(), novoCnpj(cnpj)), recusaCom(FRASE_INVALIDO), cnpj)
  }
  // Só a razão social preenchida: pediu um CNPJ novo e esqueceu o número.
  assert.deepEqual(await criar(grupoId, nomeDaLoja(), { razaoSocial: 'EMPRESA SEM NUMERO' }), recusaCom(FRASE_INVALIDO))

  assert.deepEqual(await fotoDoGrupo(grupoId), antes)
})

// C9 e C9b
test('CNPJ novo que já está em outro grupo, da mesma Conta ou de outra: a mesma frase, sem dizer de quem é, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('Dono')
  const irmao = await semearGrupo(db, conta.contaId, { prefixo: 'MCL8', nome: `Irmao ${u()}`, cnpj: cnpjDeTeste() })
  const outra = await contaDe('Outra')
  const doIrmao = (await cadastroDoGrupo(irmao.grupoId)).cnpjs[0].cnpj
  const daOutra = (await cadastroDoGrupo(outra.grupoId)).cnpjs[0].cnpj
  await ligarLiberacao(db, CHAVE, 'escolhidos', [conta.grupoId])
  const semCnpj = await grupoSemCnpj()
  const antes = await fotoDoGrupo(conta.grupoId)
  const antesSemCnpj = await fotoDoGrupo(semCnpj)

  assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), novoCnpj(doIrmao)), recusaCom(FRASE_OUTRO_GRUPO))
  assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), novoCnpj(formatarCpfCnpj(daOutra))), recusaCom(FRASE_OUTRO_GRUPO))
  // O grupo sem CNPJ, com a chave desligada para ele, chega ao mesmo ponto pelo caminho do CNPJ novo.
  assert.deepEqual(await criar(semCnpj, nomeDaLoja(), novoCnpj(doIrmao)), recusaCom(FRASE_OUTRO_GRUPO))

  assert.deepEqual(await fotoDoGrupo(conta.grupoId), antes)
  assert.deepEqual(await fotoDoGrupo(semCnpj), antesSemCnpj)
})

test('CNPJ novo que já é do próprio grupo: frase própria, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('Proprio')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [conta.grupoId])
  const doProprio = (await cadastroDoGrupo(conta.grupoId)).cnpjs[0].cnpj
  const antes = await fotoDoGrupo(conta.grupoId)

  assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), novoCnpj(formatarCpfCnpj(doProprio))), recusaCom(FRASE_JA_E_DO_GRUPO))

  assert.deepEqual(await fotoDoGrupo(conta.grupoId), antes)
})

// C10: id forjado. Grupo e CNPJ que não existem ou são de outro grupo respondem igual, e nada grava.
test('grupo que não existe ou nem é um id: "Grupo não encontrado", e nenhuma loja nasce', async () => {
  await logarAdmin('MCL8a')
  for (const grupoId of [randomUUID(), 'nao-e-um-id']) {
    const nome = nomeDaLoja()
    assert.deepEqual(await criar(grupoId, nome, novoCnpj(cnpjDeTeste())), recusaCom('Grupo não encontrado'), grupoId)
    assert.deepEqual(await lojaCriada(nome), [])
  }
})

test('CNPJ da lista que é de outro grupo (da mesma Conta ou de outra), inexistente ou nem é um id: a mesma frase, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('Escolha')
  const irmao = await semearGrupo(db, conta.contaId, { prefixo: 'MCL8', nome: `Irmao ${u()}`, cnpj: cnpjDeTeste() })
  const outra = await contaDe('OutraEscolha')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [conta.grupoId])
  const antes = await fotoDoGrupo(conta.grupoId)

  for (const cnpjGrupoId of [await cnpjIdDoGrupo(db, irmao.grupoId), await cnpjIdDoGrupo(db, outra.grupoId), randomUUID(), 'nao-e-um-id']) {
    assert.deepEqual(await criar(conta.grupoId, nomeDaLoja(), { cnpjGrupoId }), recusaCom(FRASE_NAO_ENCONTRADO), cnpjGrupoId)
  }

  assert.deepEqual(await fotoDoGrupo(conta.grupoId), antes)
})

// C11: com a chave ligada, o que segura é o papel. O grupo e o CNPJ da Rede A são alvos; quem pede é da Rede B.
test('pedido forjado com CD, CNPJ da lista e CNPJ novo: aux_adm, admin_socio e admin_rede da Conta B recebem a recusa, e o grupo da Conta A segue igual', async () => {
  const a = await contaDe('RedeA')
  const b = await contaDe('RedeB')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.grupoId])
  const antes = await fotoDoGrupo(a.grupoId)
  const cnpjDeA = await cnpjIdDoGrupo(db, a.grupoId)
  const pedidos: Record<string, string>[] = [{ tipo: 'cd' }, { cnpjGrupoId: cnpjDeA }, novoCnpj(cnpjDeTeste())]

  for (const papel of ['aux_adm', 'admin_socio', 'admin_rede']) {
    logadoComo = await semearUsuario(db, b, { papel, rotulo: `forjado2-${papel}-${u()}` })
    for (const pedido of pedidos) {
      assert.deepEqual(await criar(a.grupoId, nomeDaLoja(), pedido), recusaCom('Acesso restrito ao Admin Geral'), papel)
      // Quem não é admin_geral não descobre se o grupo existe: o grupo que nem existe recebe a mesma recusa.
      assert.deepEqual(await criar(randomUUID(), nomeDaLoja(), pedido), recusaCom('Acesso restrito ao Admin Geral'), papel)
    }
  }

  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
})

test('a loja que não grava não deixa o CNPJ novo nem a escrita dupla (tudo ou nada)', async () => {
  await logarAdmin('MCL8a')
  const grupoId = await grupoSemCnpj()
  const antes = await fotoDoGrupo(grupoId)
  const nome = nomeDaLoja()
  const desfazer = await falharInsertQuando(db, 'lojas', `new.nome = '${nome}'`)
  try {
    await assert.rejects(criar(grupoId, nome, novoCnpj(cnpjDeTeste())),
      (e: unknown) => (e as { cause?: { message?: string } }).cause?.message === MENSAGEM_DA_FALHA)
  } finally {
    await desfazer()
  }

  assert.deepEqual(await fotoDoGrupo(grupoId), antes)
})

// Duas lojas criadas ao mesmo tempo no grupo sem CNPJ, com a chave desligada: o grupo usa um CNPJ só. A outra sessão faz o papel
// da 1ª criação: segura o grupo, grava o CNPJ dela e confirma enquanto a 2ª espera. A 2ª tem de ler o grupo depois disso.
test('chave desligada: a loja criada junto com outra espera a primeira terminar e vê o CNPJ dela', async () => {
  await logarAdmin('MCL8a')
  const grupoId = await grupoSemCnpj()
  const doOutro = cnpjDeTeste()
  const sessao = await sessaoQueSegura(url)
  try {
    await sessao.travar('select id from grupos where id = $1 for no key update', [grupoId])
    const nossa = criar(grupoId, nomeDaLoja(), novoCnpj(cnpjDeTeste())).then(r => r, (e: unknown) => e)
    await novoEsperando(sessao, [sessao.pid])
    await sessao.travar('insert into cnpjs_grupo (grupo_id, cnpj) values ($1, $2)', [grupoId, doOutro])
    await sessao.soltar()

    assert.deepEqual(await nossa, recusaCom(FRASE_UM_CNPJ_SO))
  } finally {
    await sessao.fim()
  }
  assert.deepEqual((await cadastroDoGrupo(grupoId)).cnpjs.map(c => c.cnpj), [doOutro])
})

// ─── #632 (PR3): trocar o CNPJ da loja ────────────────────────────────────────────────────────────────────────────────
// Só o admin_geral grava. `trocarCnpjDaLojaAction(lojaId, cnpjGrupoId)` passa a loja para outro CNPJ do mesmo grupo, só com a chave ligada
// para o grupo dela. Cada recusa prova que nada gravou. (Corrigir os dados do CNPJ era `editarCnpjDoGrupoAction`; saiu no PR5b.)
const OK = { ok: true, dados: undefined }
const FRASE_LOJA_NAO_ENCONTRADA = 'Loja não encontrada'
const FRASE_CD_SEM_CNPJ = 'O CD não tem CNPJ.'
const trocarCnpj = (lojaId: string, cnpjGrupoId: string) => actions.trocarCnpjDaLojaAction(lojaId, cnpjGrupoId)
const entradaDaMoto = async (motoId: string) => (await execRows(sql`select cnpj_entrada_id from motos where id = ${motoId}`))[0].cnpj_entrada_id
const cnpjDaLoja = async (lojaId: string) => (await execRows(sql`select cnpj_grupo_id from lojas where id = ${lojaId}`))[0].cnpj_grupo_id
const cdDo = (grupoId: string) => idDoInsert(db, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo)
  values (${`CD MCL8 ${randomUUID()}`}, 'C', 'R', ${grupoId}, 'cd') returning id`)
// Grupo com 2 CNPJs e a chave ligada para ele: o estado em que a troca vale.
async function grupoDeDoisCnpjsLigado(nome: string) {
  const g = await semearDoisCnpjs(db, { prefixo: 'MCL8', nome: `${nome} ${u()}` })
  await ligarLiberacao(db, CHAVE, 'escolhidos', [g.grupoId])
  return g
}

// C8
test('trocar o CNPJ da loja: só a loja muda de CNPJ; o CNPJ de entrada das motos dela, as linhas de CNPJ e o grupo ficam como estão', async () => {
  await logarAdmin('MCL8a')
  const g = await grupoDeDoisCnpjsLigado('Troca')
  const motoDaLojaB = await semearMoto(db, g.lojaBId, g.cnpjBId) // comprada pelo CNPJ B e parada na loja B
  const motoDaLojaA = await semearMoto(db, g.lojaId, g.cnpjAId)
  const antes = await fotoDoGrupo(g.grupoId)

  assert.deepEqual(await trocarCnpj(g.lojaBId, g.cnpjAId), OK)

  const depois = await fotoDoGrupo(g.grupoId)
  assert.deepEqual(depois.lojas, antes.lojas.map(l => (l.id === g.lojaBId ? { ...l, cnpj_grupo_id: g.cnpjAId } : l)))
  assert.deepEqual({ grupo: depois.grupo, cnpjs: depois.cnpjs }, { grupo: antes.grupo, cnpjs: antes.cnpjs })
  assert.equal(await entradaDaMoto(motoDaLojaB), g.cnpjBId)
  assert.equal(await entradaDaMoto(motoDaLojaA), g.cnpjAId)
})

// Guarda: pedir o CNPJ que a loja já tem não é erro e não muda nada.
test('trocar para o CNPJ que a loja já tem: dá certo e nada muda', async () => {
  await logarAdmin('MCL8a')
  const g = await grupoDeDoisCnpjsLigado('Mesmo')
  const antes = await fotoDoGrupo(g.grupoId)

  assert.deepEqual(await trocarCnpj(g.lojaId, g.cnpjAId), OK)

  assert.deepEqual(await fotoDoGrupo(g.grupoId), antes)
})

test('chave desligada: trocar o CNPJ da loja é recusado com a frase, também com a chave ligada só para outro grupo, e nada grava', async () => {
  await logarAdmin('MCL8a')
  // Com 2 CNPJs e a chave desligada (estado que não deveria existir) o banco aceitaria a troca: quem recusa é a chave.
  const g = await semearDoisCnpjs(db, { prefixo: 'MCL8', nome: `SemChave ${u()}` })
  const outro = await contaDe('ComChave')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [outro.grupoId])
  const antes = await fotoDoGrupo(g.grupoId)

  assert.deepEqual(await trocarCnpj(g.lojaBId, g.cnpjAId), recusaCom(FRASE_UM_CNPJ_SO))

  assert.deepEqual(await fotoDoGrupo(g.grupoId), antes)
})

// Q8: o CD não tem CNPJ, então não troca de CNPJ.
test('chave ligada: o CD não troca de CNPJ, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const g = await grupoDeDoisCnpjsLigado('TrocaCd')
  const cd = await cdDo(g.grupoId)
  const antes = await fotoDoGrupo(g.grupoId)

  assert.deepEqual(await trocarCnpj(cd, g.cnpjAId), recusaCom(FRASE_CD_SEM_CNPJ))

  assert.deepEqual(await fotoDoGrupo(g.grupoId), antes)
})

// Guarda (Q8): a loja não vira CD nem o contrário, e a troca de CNPJ tem ação própria: o editar não leva tipo nem CNPJ para a loja.
test('editar a loja não muda o tipo nem o CNPJ, nem com tipo e cnpjGrupoId no formulário', async () => {
  await logarAdmin('MCL8a')
  const g = await grupoDeDoisCnpjsLigado('Q8')
  const cd = await cdDo(g.grupoId)
  const antes = await fotoDoGrupo(g.grupoId)
  const nomeDa = (id: string) => antes.lojas.find(l => l.id === id)!.nome

  assert.equal((await actions.editarLojaAction(g.lojaBId, formulario({ nome: nomeDa(g.lojaBId), cidade: 'C', endereco: 'R', tipo: 'cd', cnpjGrupoId: g.cnpjAId }))).ok, true)
  assert.equal((await actions.editarLojaAction(cd, formulario({ nome: nomeDa(cd), cidade: 'C', endereco: 'R', tipo: 'loja', cnpjGrupoId: g.cnpjAId }))).ok, true)

  assert.deepEqual(await fotoDoGrupo(g.grupoId), antes)
})

// C10: ids forjados. Loja e CNPJ que não existem ou são de outro grupo respondem igual, e nada grava.
test('trocar o CNPJ com ids forjados: loja que não existe ou nem é um id, e CNPJ de outro grupo (da mesma Conta ou de outra), inexistente ou nem um id: a frase, e nada grava', async () => {
  await logarAdmin('MCL8a')
  const g = await semearDoisCnpjs(db, { prefixo: 'MCL8', nome: `Forja ${u()}` })
  const irmao = await semearGrupo(db, g.contaId, { prefixo: 'MCL8', nome: `Irmao ${u()}`, cnpj: cnpjDeTeste() })
  const outra = await contaDe('ForjaOutra')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [g.grupoId, irmao.grupoId, outra.grupoId])
  const fotos = async () => [await fotoDoGrupo(g.grupoId), await fotoDoGrupo(irmao.grupoId), await fotoDoGrupo(outra.grupoId)]
  const antes = await fotos()

  for (const lojaId of [randomUUID(), 'nao-e-um-id']) {
    assert.deepEqual(await trocarCnpj(lojaId, g.cnpjAId), recusaCom(FRASE_LOJA_NAO_ENCONTRADA), lojaId)
  }
  for (const cnpjGrupoId of [await cnpjIdDoGrupo(db, irmao.grupoId), await cnpjIdDoGrupo(db, outra.grupoId), randomUUID(), 'nao-e-um-id', '']) {
    assert.deepEqual(await trocarCnpj(g.lojaBId, cnpjGrupoId), recusaCom(FRASE_NAO_ENCONTRADO), cnpjGrupoId)
  }
  // A loja é de outro grupo e o CNPJ é deste: o par não fecha.
  assert.deepEqual(await trocarCnpj(irmao.lojaId, g.cnpjAId), recusaCom(FRASE_NAO_ENCONTRADO))

  assert.deepEqual(await fotos(), antes)
})

// C11 e C12: só o admin_geral grava. A Rede B e o sócio do próprio grupo recebem a recusa, e o grupo da Rede A segue igual.
test('pedido forjado: aux_adm, admin_socio e admin_rede da Conta B, e o admin_socio do próprio grupo, não trocam o CNPJ da loja', async () => {
  const a = await grupoDeDoisCnpjsLigado('RedeA')
  const b = await contaDe('RedeB')
  const antes = await fotoDoGrupo(a.grupoId)
  const recusa = recusaCom('Acesso restrito ao Admin Geral')
  const pedidos = async (quem: string) => {
    assert.deepEqual(await trocarCnpj(a.lojaBId, a.cnpjAId), recusa, quem)
    // Quem não é admin_geral não descobre se a loja existe: ids que nem existem recebem a mesma recusa.
    assert.deepEqual(await trocarCnpj(randomUUID(), randomUUID()), recusa, quem)
  }

  for (const papel of ['aux_adm', 'admin_socio', 'admin_rede']) {
    logadoComo = await semearUsuario(db, b, { papel, rotulo: `forjado3-${papel}-${u()}` })
    await pedidos(`${papel} da Conta B`)
  }
  logadoComo = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: `socio3-${u()}`, semLoja: true, comGrupo: true })
  await pedidos('admin_socio do próprio grupo')

  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
})

// A troca lê os CNPJs do grupo depois de trancá-lo: um CNPJ criado nesse meio-tempo já vale como destino. A outra sessão faz o
// papel de quem cria o 2º CNPJ do grupo.
test('trocar o CNPJ da loja espera quem está mexendo no grupo e vê o CNPJ que ele criou', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('CorridaTroca')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [conta.grupoId])
  const novoId = randomUUID()
  const sessao = await sessaoQueSegura(url)
  try {
    await sessao.travar('select id from grupos where id = $1 for no key update', [conta.grupoId])
    const nossa = trocarCnpj(conta.lojaId, novoId).then(r => r, (e: unknown) => e)
    await novoEsperando(sessao, [sessao.pid])
    await sessao.travar('insert into cnpjs_grupo (id, grupo_id, cnpj) values ($1, $2, $3)', [novoId, conta.grupoId, cnpjDeTeste()])
    await sessao.soltar()

    assert.deepEqual(await nossa, OK)
  } finally {
    await sessao.fim()
  }

  assert.equal(await cnpjDaLoja(conta.lojaId), novoId)
})

// ─── #882 (PR1): a loja nova já nasce com as taxas e os preços de uma loja irmã ───────────────────────────────────────
// As tabelas por loja (0262) ainda não têm leitor; o que se confere aqui é o que a criação grava. A origem e as recusas em detalhe estão
// em src/lib/loja-nova.db.test.ts.
const semearTaxasEPrecos = async (lojaId: string, marca: number, modelo = `Modelo MCL8 ${randomUUID()}`) => {
  await db.execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao, frete_km_gratis) values (${lojaId}, ${JSON.stringify({ 12: marca })}::jsonb, ${marca})`)
  await db.execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, ativo) values
    (${lojaId}, ${modelo}, ${10000 + marca}, true), (${lojaId}, ${`${modelo} inativo`}, ${9000 + marca}, false)`)
  return modelo
}
const taxasEPrecosDaLoja = async (lojaId: string) => ({
  taxas: await execRows(sql`select to_jsonb(t) - 'loja_id' - 'atualizado_em' as linha from configuracao_taxas_loja t where t.loja_id = ${lojaId}`),
  precos: await execRows(sql`select to_jsonb(p) - 'id' - 'loja_id' - 'criado_em' as linha from precificacao_loja p where p.loja_id = ${lojaId} order by p.nome`),
})
const idDaLojaCriada = async (nome: string) => (await execRows(sql`select id from lojas where nome = ${nome}`))[0]?.id as string | undefined
const linhasDasLojasDoGrupo = async (grupoId: string) =>
  (await execRows(sql`select count(*)::int as n from configuracao_taxas_loja where loja_id in (select id from lojas where grupo_id = ${grupoId})`))[0].n

// Cenário 8 do plano.
test('loja nova em grupo com loja nasce com as mesmas taxas e preços, ativos e inativos, da loja que já existe', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('Copia')
  await semearTaxasEPrecos(conta.lojaId, 3)
  const origem = await taxasEPrecosDaLoja(conta.lojaId)
  assert.equal(origem.precos.length, 2)
  const nome = nomeDaLoja()

  assert.equal((await criar(conta.grupoId, nome)).ok, true)

  const nova = await idDaLojaCriada(nome)
  assert.ok(nova)
  assert.deepEqual(await taxasEPrecosDaLoja(nova), origem)
  assert.deepEqual(await taxasEPrecosDaLoja(conta.lojaId), origem)
})

test('loja nova num CNPJ do grupo copia da loja desse CNPJ, e não da outra', async () => {
  await logarAdmin('MCL8a')
  const g = await semearDoisCnpjs(db, { prefixo: 'MCL8', nome: `Dois ${u()}` })
  await ligarLiberacao(db, CHAVE, 'escolhidos', [g.grupoId])
  await semearTaxasEPrecos(g.lojaId, 1)
  await semearTaxasEPrecos(g.lojaBId, 2)
  const nome = nomeDaLoja()

  assert.equal((await criar(g.grupoId, nome, { cnpjGrupoId: g.cnpjAId })).ok, true)

  const nova = await idDaLojaCriada(nome)
  assert.ok(nova)
  assert.deepEqual(await taxasEPrecosDaLoja(nova), await taxasEPrecosDaLoja(g.lojaId))
  assert.notDeepEqual(await taxasEPrecosDaLoja(nova), await taxasEPrecosDaLoja(g.lojaBId))
})

// Cenário 10 do plano (a metade do preço padrão está em `preco-padrao-auto.db.test.ts`).
test('CD novo não recebe linha de taxa nem de preço, mesmo com loja irmã que tem as duas', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('CdSemLinha')
  await ligarLiberacao(db, CHAVE, 'escolhidos', [conta.grupoId])
  await semearTaxasEPrecos(conta.lojaId, 3)
  const nome = `CD MCL8 ${randomUUID()}`

  assert.equal((await criar(conta.grupoId, nome, { tipo: 'cd' })).ok, true)

  const cd = await idDaLojaCriada(nome)
  assert.ok(cd)
  assert.deepEqual(await taxasEPrecosDaLoja(cd), { taxas: [], precos: [] })
})

test('a 1ª loja de um grupo sem loja irmã e sem preço padrão nasce sem linha de taxa nem de preço, e a criação não dá erro', async () => {
  await logarAdmin('MCL8a')
  const contaId = await semearContaVazia(db, { prefixo: 'MCL8', nome: `SemIrma ${u()}` })
  const grupoId = await semearGrupoSemLoja(db, contaId, { prefixo: 'MCL8', nome: `SemIrma ${u()}`, cnpj: cnpjDeTeste() })
  const nome = nomeDaLoja()

  assert.equal((await criar(grupoId, nome)).ok, true)

  const nova = await idDaLojaCriada(nome)
  assert.ok(nova)
  assert.deepEqual(await taxasEPrecosDaLoja(nova), { taxas: [], precos: [] })
})

// Cenário 9 do plano (o outro caminho, o grupo novo, está em admin/grupos).
test('a 1ª loja de um grupo sem loja irmã, mesmo com um CD, nasce sem taxa e com o preço padrão das marcas da Conta; o CD segue sem linha', async () => {
  await logarAdmin('MCL8a')
  const contaId = await semearContaVazia(db, { prefixo: 'MCL8', nome: `ComPadrao ${u()}` })
  const grupoId = await semearGrupoSemLoja(db, contaId, { prefixo: 'MCL8', nome: `ComPadrao ${u()}`, cnpj: cnpjDeTeste() })
  await ligarLiberacao(db, CHAVE, 'escolhidos', [grupoId])
  const padrao = await semearPrecoPadrao(db, contaId, '6666.00')
  try {
    const nomeDoCd = `CD MCL8 ${randomUUID()}`
    assert.equal((await criar(grupoId, nomeDoCd, { tipo: 'cd' })).ok, true)
    const nome = nomeDaLoja()
    assert.equal((await criar(grupoId, nome)).ok, true)

    const nova = (await idDaLojaCriada(nome))!
    const cd = (await idDaLojaCriada(nomeDoCd))!
    const daNova = await taxasEPrecosDaLoja(nova)
    assert.deepEqual(daNova.taxas, [])
    assert.deepEqual(daNova.precos.map(p => [p.linha.nome, Number(p.linha.valor_minimo)]), [[padrao.nome, 6666]])
    assert.deepEqual(await taxasEPrecosDaLoja(cd), { taxas: [], precos: [] })
  } finally {
    await padrao.apagar()
  }
})

test('a 2ª loja copia da irmã e não ganha o preço padrão por cima: nasce igual à origem', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('CopiaSemPadrao')
  await semearTaxasEPrecos(conta.lojaId, 3)
  const padrao = await semearPrecoPadrao(db, conta.contaId, '5555.00')
  try {
    const nome = nomeDaLoja()
    assert.equal((await criar(conta.grupoId, nome)).ok, true)
    assert.deepEqual(await taxasEPrecosDaLoja((await idDaLojaCriada(nome))!), await taxasEPrecosDaLoja(conta.lojaId))
  } finally {
    await padrao.apagar()
  }
})

test('se a cópia falha, a loja não fica criada nem deixa taxa gravada (tudo ou nada)', async () => {
  await logarAdmin('MCL8a')
  const conta = await contaDe('CopiaFalha')
  const modelo = await semearTaxasEPrecos(conta.lojaId, 3)
  const nome = nomeDaLoja()
  const desfazer = await falharInsertQuando(db, 'precificacao_loja', `new.nome = '${modelo}'`)
  try {
    await assert.rejects(criar(conta.grupoId, nome),
      (e: unknown) => (e as { cause?: { message?: string } }).cause?.message === MENSAGEM_DA_FALHA)
  } finally {
    await desfazer()
  }

  assert.equal(await idDaLojaCriada(nome), undefined)
  assert.equal(await linhasDasLojasDoGrupo(conta.grupoId), 1)
})

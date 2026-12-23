// Teste de banco: credencial do Mercado Pago no Editar Grupo (#51, PR5), recusas que voltam como valor
// (#404), o Novo Grupo, que cria numa transação só o grupo, o CNPJ dele e a 1ª loja (#632, PR5a), e o Editar Grupo,
// que grava o grupo e os CNPJs dele num Salvar só (#632, PR5b). Fronteira simulada: sessão, next/cache e a rede
// (Mercado Pago, mcp.ai e CEP, pelo fetch); grupo, loja, CNPJ, credencial cifrada e transação rodam no Postgres
// descartável. Conta já ligada a outro grupo: mesma frase e nada grava (barrada pela consulta antes do insert; a
// corrida que cai no índice único não é reproduzida aqui).
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearPrecoPadrao } from '@/test/semear-preco-padrao'
import { cnpjDeTeste, cnpjIdDoGrupo, idDoInsert, nomeDeTeste, semearCd, semearContaBase, semearContaVazia, semearDoisCnpjs, semearGrupo, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { novoEsperando, sessaoQueSegura } from '@/test/corrida'
import { CHAVE_GRUPO_VARIOS_CNPJS } from '@/lib/liberacao-gradual-lista'
import { cifrar, decifrar, lerSegredo, pacoteCifrado } from '@/lib/cripto'
import { formatarCpfCnpj } from '@/lib/documento'

const CNPJ_VALIDO = '11111111000111'
const FRASE_CNPJ_REPETIDO = 'Este CNPJ já está em outro grupo. Cada CNPJ fica em um grupo só.'
// Frases do Novo Grupo, por extenso: se o texto mudar, o teste avisa (a 1ª está no TEXTOS.md do protótipo; a 2ª é a de criarLojaDaAdesao).
const FRASE_CNPJ_INVALIDO = 'O CNPJ não é válido. Confira os números.'
const FRASE_LOJA_INCOMPLETA = 'Preencha nome, cidade e endereço da loja'
const valor = <T,>(p: Promise<T>) => p.catch((e: Error) => ({ lancou: e.message }))

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
// A conta da mensalidade vem do shell se estiver exportada; os cenários aqui não dependem dela.
delete process.env.MP_ACCESS_TOKEN

// mcp.ai falso (fronteira de fora): responde por chave (a URL carrega o segredo) e anota quais chaves foram usadas.
const MCP_FALSO = 'https://api.mcp.ai/'
const chavesUsadas: string[] = []
let mcpFalha = false
const contasDaChave = new Map<string, { bank: unknown[]; credit: unknown[] }>()
const sse = (corpo: unknown, sessao?: string) => new Response(`event: message\ndata: ${JSON.stringify(corpo)}\n\n`, { headers: sessao ? { 'mcp-session-id': sessao } : {} })
function mcpFalso(chave: string, init?: RequestInit): Response {
  chavesUsadas.push(chave)
  const corpo = JSON.parse(String(init?.body ?? '{}')) as { id: number; method: string; params?: { arguments?: { type?: string } } }
  if (mcpFalha) return sse({ jsonrpc: '2.0', id: corpo.id, error: { message: `recusou ${chave}` } })
  if (corpo.method === 'initialize') return sse({ jsonrpc: '2.0', id: corpo.id, result: {} }, 's1')
  const contas = contasDaChave.get(chave) ?? { bank: [], credit: [] }
  const results = corpo.params?.arguments?.type === 'CREDIT' ? contas.credit : contas.bank
  return sse({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify({ results }) }] } })
}

let sessao: Record<string, unknown> = {}
const revalidados: string[] = []
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/cache', { namedExports: { revalidatePath: (rota: string) => { revalidados.push(rota) } } }),
]

// /users/me: cada token responde a sua conta; token desconhecido = 401.
const contasNoMp = new Map<string, { id: number; nickname: string; tags: string[]; identification?: { type: string; number: string } }>()
let chamadasMp = 0
// CEP: o ViaCEP só acha o CEP_ACHADO e o Nominatim devolve sempre as mesmas coordenadas.
const CEP_ACHADO = '37550000'
const CEP_NAO_ACHADO = '00000000'
let consultasDeCep = 0
const fetchOriginal = globalThis.fetch
before(() => {
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const alvo = String(_url)
    if (alvo.startsWith(MCP_FALSO)) return mcpFalso(alvo, init)
    if (alvo.includes('viacep.com.br')) {
      consultasDeCep++
      return new Response(JSON.stringify(alvo.includes(CEP_ACHADO) ? { logradouro: 'Rua Nova', bairro: 'Centro', localidade: 'Cidade Nova', uf: 'MG' } : { erro: true }))
    }
    if (alvo.includes('nominatim.openstreetmap.org')) return new Response(JSON.stringify([{ lat: '-22.43', lon: '-45.45' }]))
    chamadasMp++
    const token = String((init?.headers as Record<string, string>).Authorization).replace('Bearer ', '')
    const conta = contasNoMp.get(token)
    return { ok: !!conta, status: conta ? 200 : 401, json: async () => conta ?? { message: 'unauthorized' } } as Response
  }) as typeof fetch
})

let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let acoes: typeof import('./actions')
let FRASES_MP: typeof import('@/lib/mercadopago/frases')['FRASES_MP']
let contaDoGrupoUsaBling: typeof import('@/lib/conta')['contaDoGrupoUsaBling']
let soltarTrava: (() => Promise<void>) | undefined
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  acoes = await import('./actions')
  ;({ FRASES_MP } = await import('@/lib/mercadopago/frases'))
  ;({ contaDoGrupoUsaBling } = await import('@/lib/conta'))
  // A lista de grupos diz em quais a chave `grupo_varios_cnpjs` vale: o teste que a liga segura a trava das liberações do banco de teste.
  soltarTrava = await travarChaveDeTeste()
})
after(async () => {
  globalThis.fetch = fetchOriginal
  for (const m of mocks) m.restore()
  try {
    await desligarLiberacao(db, CHAVE_GRUPO_VARIOS_CNPJS)
  } finally {
    await soltarTrava?.()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})
beforeEach(() => { chamadasMp = 0; consultasDeCep = 0; chavesUsadas.length = 0; mcpFalha = false })

/** Token novo no MP, de uma conta nova (id único: os arquivos do test:db rodam em paralelo). */
function tokenDeConta(o: { tags?: string[]; documento?: string } = {}) {
  const token = `APP_USR-${randomUUID()}-${randomUUID()}`
  const id = Math.floor(Math.random() * 1e12) + 1e11
  contasNoMp.set(token, {
    id, nickname: 'LOJA FICTICIA', tags: o.tags ?? ['normal'],
    ...(o.documento ? { identification: { type: 'CNPJ', number: o.documento } } : {}),
  })
  return { token, userId: String(id) }
}

async function conta(nome: string): Promise<Base & { adminId: string; auxId: string }> {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'MPCRED', nome: `${nome} ${suf}`, cnpj: cnpjDeTeste() })
  const adminId = await semearUsuario(db, base, { papel: 'admin_geral' })
  const auxId = await semearUsuario(db, base, { papel: 'aux_adm' })
  return { ...base, adminId, auxId }
}
const comoAdmin = (c: { adminId: string }) => { sessao = { id: c.adminId, papel: 'admin_geral' } }

// Novo Grupo (#632, PR5a): grupo + CNPJ + 1ª loja. Cada pedido leva nomes únicos (a Conta nova leva o nome do grupo).
type NovoGrupo = Parameters<typeof acoes.criarGrupoAction>[0]
const novoGrupo = (extra: Partial<NovoGrupo> = {}): NovoGrupo => ({
  nome: `MPCRED novo ${randomUUID()}`, cnpj: cnpjDeTeste(), ativo: true,
  razaoSocial: 'EMPRESA NOVA LTDA', enderecoSede: 'Rua Nova, 10', cidadeSede: 'Cidade Nova', comarcaForo: 'Comarca Nova', emailContador: 'contador@teste.invalid',
  loja: { nome: `Loja MPCRED ${randomUUID()}`, cidade: 'Cidade Nova', endereco: 'Rua Nova, 10', cep: '' },
  ...extra,
})
const recusaCom = (erro: string) => ({ ok: false, erro })
/** O que um pedido deixou no banco, pelo nome do grupo: a Conta nova leva o mesmo nome; a loja e a linha do CNPJ só existem dentro de um grupo. */
const doPedido = async (nome: string) => ({
  contas: await execRows(sql`select id from contas where nome = ${nome}`),
  grupos: await execRows(sql`select id from grupos where nome = ${nome}`),
  lojas: await execRows(sql`select l.id from lojas l join grupos g on g.id = l.grupo_id where g.nome = ${nome}`),
  cnpjs: await execRows(sql`select c.id from cnpjs_grupo c join grupos g on g.id = c.grupo_id where g.nome = ${nome}`),
})
const NADA = { contas: [], grupos: [], lojas: [], cnpjs: [] }

const dadosDoGrupo = async (grupoId: string) => (await execRows(sql`select nome, cnpj from grupos where id = ${grupoId}`))[0] as { nome: string; cnpj: string }
const siglaDo = async (grupoId: string) => (await execRows(sql`select sigla from grupos where id = ${grupoId}`))[0].sigla as string | null
// Editar Grupo (#632, PR5b): o pedido leva só o que é do grupo e, em `cnpjs`, os CNPJs que a pessoa mudou (o id da linha e os 5 dados da empresa).
const editar = async (grupoId: string, extra: Record<string, unknown>) => {
  const g = await dadosDoGrupo(grupoId)
  return acoes.editarGrupoAction(grupoId, { nome: g.nome, ativo: true, cnpjs: [], ...extra })
}
const DADOS_DA_EMPRESA = {
  razaoSocial: 'EMPRESA CORRIGIDA LTDA', enderecoSede: 'Rua Corrigida, 20', cidadeSede: 'Cidade Corrigida', comarcaForo: 'Comarca Corrigida',
  emailContador: 'corrigido@teste.invalid',
}
// Os mesmos 5 campos como saem do banco.
const DADOS_NO_BANCO = {
  razao_social: 'EMPRESA CORRIGIDA LTDA', endereco_sede: 'Rua Corrigida, 20', cidade_sede: 'Cidade Corrigida', comarca_foro: 'Comarca Corrigida',
  email_contador: 'corrigido@teste.invalid',
}
const empresa = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...DADOS_DA_EMPRESA, ...extra })
const SEM_AVISO = { ok: true, dados: { aviso: null } }
// Frases por extenso: se o texto mudar, o teste avisa (a 1ª é a de editarCnpjDoGrupo, a 2ª só a tela velha ou um pedido forjado chega a ver).
const FRASE_CNPJ_NAO_ENCONTRADO = 'CNPJ não encontrado neste grupo.'
const FRASE_PEDIDO_INCOMPLETO = 'O pedido está incompleto ou desatualizado. Recarregue a página e tente de novo.'
/** Estado do grupo e das suas linhas de cnpjs_grupo: serve para provar que um pedido recusado não mexeu em nada. */
const fotoDoGrupo = async (grupoId: string) => ({
  grupo: (await execRows(sql`select nome, cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador, sigla, ativo
    from grupos where id = ${grupoId}`))[0],
  cnpjs: await execRows(sql`select id, cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador, ativo
    from cnpjs_grupo where grupo_id = ${grupoId} order by id`),
})
const config = async (grupoId: string) => (await execRows(sql`select token, user_id, atualizado_por, ultima_importacao_em,
  ultimo_resumo, ultima_falha_em, ultima_falha_erro, titular_documento from mercadopago_config where grupo_id = ${grupoId}`))[0]

/** Conta com um grupo de 2 CNPJs (A na loja da base, B na loja B; cada um com os seus dados), com o admin_geral e o aux_adm do arquivo. */
async function contaComDoisCnpjs(nome: string) {
  const g = await semearDoisCnpjs(db, { prefixo: 'MPCRED', nome: `${nome} ${randomUUID()}` })
  return { ...g, adminId: await semearUsuario(db, g, { papel: 'admin_geral' }), auxId: await semearUsuario(db, g, { papel: 'aux_adm' }) }
}

test('admin_geral grava o token cifrado e a conta do /users/me; a lista leva só "conectado" e o final', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const { token, userId } = tokenDeConta()
  assert.deepEqual(await editar(a.grupoId, { mpToken: token }), { ok: true, dados: { aviso: null } })
  const c = await config(a.grupoId)
  assert.equal(c.user_id, userId)
  assert.equal(c.atualizado_por, a.adminId)
  assert.notEqual(c.token, token)
  assert.equal(String(c.token).includes(token), false)

  const linha = (await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!
  assert.deepEqual([linha.mpConectado, linha.mpFinal], [true, userId.slice(-3)])
  const serializado = JSON.stringify(linha)
  assert.equal(serializado.includes(userId), false)
  assert.equal(serializado.includes(String(c.token)), false)
})

test('campo vazio mantém a credencial sem chamar o Mercado Pago; remover apaga', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await editar(a.grupoId, { mpToken: tokenDeConta().token })
  const antes = await config(a.grupoId)
  chamadasMp = 0
  assert.deepEqual(await editar(a.grupoId, { mpToken: '' }), { ok: true, dados: { aviso: null } })
  assert.equal(chamadasMp, 0)
  assert.deepEqual(await config(a.grupoId), antes)

  assert.equal((await editar(a.grupoId, { mpRemover: true })).ok, true)
  assert.equal(await config(a.grupoId), undefined)
})

// #891: o servidor não confia no navegador.
test('pedido forjado: conta, autor e grupo saem do servidor, nunca dos campos a mais', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const { token, userId } = tokenDeConta()
  const r = await editar(a.grupoId, { mpToken: token, userId: 'forjado', user_id: 'forjado', atualizadoPor: b.adminId, grupoId: b.grupoId })
  assert.equal(r.ok, true)
  const c = await config(a.grupoId)
  assert.deepEqual([c.user_id, c.atualizado_por], [userId, a.adminId])
  assert.equal(await config(b.grupoId), undefined)
})

test('criar grupo com token forjado não grava credencial do Mercado Pago', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const { nome, ...resto } = novoGrupo()
  const r = await acoes.criarGrupoAction({ nome, ...resto, mpToken: tokenDeConta().token } as NovoGrupo)
  assert.deepEqual(r, { ok: true, dados: { geocodificado: true } })
  const [novo] = await execRows(sql`select g.id, c.grupo_id as cfg from grupos g left join mercadopago_config c on c.grupo_id = g.id where g.nome = ${nome}`)
  assert.equal(novo.cfg, null)
  assert.equal(chamadasMp, 0)
})

test('a conta do Mercado Pago já ligada a um grupo de outra Conta: mesma frase, e nada do grupo muda', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const { token } = tokenDeConta()
  await editar(b.grupoId, { mpToken: token })
  const antes = await fotoDoGrupo(a.grupoId)
  // Os dados do CNPJ já foram gravados quando o Mercado Pago recusa, dentro da mesma transação: a recusa desfaz o grupo e o CNPJ.
  const r = await editar(a.grupoId, { nome: 'Nome novo que não grava', mpToken: token, cnpjs: [empresa(await cnpjIdDoGrupo(db, a.grupoId))] })
  assert.deepEqual(r, { ok: false, erro: FRASES_MP.jaLigada })
  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
  assert.equal(await config(a.grupoId), undefined)
})

test('token recusado pelo Mercado Pago volta como frase (não como erro lançado) e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const r = await editar(a.grupoId, { mpToken: `APP_USR-${randomUUID()}-desconhecido` })
  assert.deepEqual(r, { ok: false, erro: FRASES_MP.recusado })
  assert.equal(await config(a.grupoId), undefined)
})

// #404: com throw, o build de produção troca a frase por "Minified React error #441".
// #626: CNPJ do grupo com 13 ou 15 números: a action responde com a frase e nenhum grupo grava esse CNPJ. O Editar Grupo não leva mais o número (#632, PR5b).
test('CNPJ com 13 ou 15 números no Novo Grupo: a action recusa com a frase, e nada grava', async () => {
  comoAdmin(await conta('A'))
  const treze = CNPJ_VALIDO.slice(0, 13)
  const quinze = `${CNPJ_VALIDO}2`
  for (const errado of [treze, quinze]) {
    const dados = novoGrupo({ cnpj: errado })
    assert.deepEqual(await valor(acoes.criarGrupoAction(dados)), recusaCom(FRASE_CNPJ_INVALIDO))
    assert.deepEqual(await doPedido(dados.nome), NADA)
  }
  assert.equal((await execRows(sql`select id from grupos where cnpj in (${treze}, ${quinze})`)).length, 0)
})

test('recusas de criar e editar voltam como valor: nome vazio, Conta inexistente, grupo inexistente', async () => {
  const a = await conta('A')
  comoAdmin(a)
  assert.deepEqual(await valor(acoes.criarGrupoAction(novoGrupo({ nome: ' ' }))), { ok: false, erro: 'Nome obrigatório' })
  const semConta = novoGrupo({ contaId: randomUUID() })
  assert.deepEqual(await valor(acoes.criarGrupoAction(semConta)), { ok: false, erro: 'Conta não encontrada' })
  assert.deepEqual(await doPedido(semConta.nome), NADA)
  assert.deepEqual(await valor(editar(a.grupoId, { nome: ' ' })), { ok: false, erro: 'Nome obrigatório' })
  chamadasMp = 0
  for (const id of [randomUUID(), 'nao-e-uuid']) {
    assert.deepEqual(await valor(acoes.editarGrupoAction(id, { nome: 'X', ativo: true, cnpjs: [], mpToken: tokenDeConta().token })), { ok: false, erro: 'Grupo não encontrado' })
  }
  assert.equal(chamadasMp, 0)
  assert.deepEqual(await valor(editar(a.grupoId, { mcpaiEndpointUrl: 'http://x' })),
    { ok: false, erro: 'A chave do mcp.ai precisa ser a URL do endpoint, começando com https://' })
})

test('quem não é admin_geral é recusado no início, sem chamar o Mercado Pago', async () => {
  const a = await conta('A')
  for (const papel of ['aux_adm', 'admin_socio']) {
    sessao = { id: a.auxId, papel }
    assert.deepEqual(await editar(a.grupoId, { mpToken: tokenDeConta().token }), { ok: false, erro: 'Acesso restrito ao Admin Geral' })
  }
  assert.equal(chamadasMp, 0)
  assert.equal(await config(a.grupoId), undefined)
})

test('token novo apaga a falha da última rodada; outra conta apaga também o resumo e a hora', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const primeira = tokenDeConta()
  await editar(a.grupoId, { mpToken: primeira.token })
  const marcarRodadas = () => db.execute(sql`update mercadopago_config set ultima_importacao_em = now(), ultimo_resumo = '{"pendentes":1}'::jsonb,
    ultima_falha_em = now(), ultima_falha_erro = 'falhou' where grupo_id = ${a.grupoId}`)

  // Outro token da mesma conta: o resumo segue, a falha some.
  await marcarRodadas()
  const mesmaConta = `APP_USR-${randomUUID()}-mesma-conta`
  contasNoMp.set(mesmaConta, contasNoMp.get(primeira.token)!)
  await editar(a.grupoId, { mpToken: mesmaConta })
  let c = await config(a.grupoId)
  assert.deepEqual([c.ultimo_resumo, c.ultima_falha_em, c.ultima_falha_erro], [{ pendentes: 1 }, null, null])
  assert.notEqual(c.ultima_importacao_em, null)

  // Conta diferente: nada da antiga fica.
  await marcarRodadas()
  const outra = tokenDeConta()
  await editar(a.grupoId, { mpToken: outra.token })
  c = await config(a.grupoId)
  assert.deepEqual([c.user_id, c.ultima_importacao_em, c.ultimo_resumo, c.ultima_falha_em, c.ultima_falha_erro], [outra.userId, null, null, null, null])
})

// Decisão do Luis (#51): o aviso de CNPJ fica guardado e aparece no diálogo; a lista compara na hora e manda só o booleano.
test('titular de outro CNPJ: grava só os dígitos e a lista avisa sem mandar o documento', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const digitos = cnpjDeTeste()
  const outro = formatarCpfCnpj(digitos)
  const { token } = tokenDeConta({ documento: outro })
  const r = await editar(a.grupoId, { mpToken: token })
  assert.equal(r.ok && r.dados.aviso, FRASES_MP.outroCnpj)
  assert.equal((await config(a.grupoId)).titular_documento, digitos)

  const linha = async () => (await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!
  assert.equal((await linha()).mpOutroCnpj, true)
  assert.equal(JSON.stringify(await linha()).includes(digitos), false)
  assert.equal(JSON.stringify(await linha()).includes(outro), false)
})

test('Mercado Pago sem o documento do titular: grava nulo e não avisa', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await editar(a.grupoId, { mpToken: tokenDeConta().token })
  assert.equal((await config(a.grupoId)).titular_documento, null)
  assert.equal((await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!.mpOutroCnpj, false)
})

// #632 (Q7): grupo sem CNPJ não tem com qual comparar o titular da credencial: a lista não avisa.
test('grupo sem CNPJ com credencial do Mercado Pago de qualquer titular: a lista não avisa de outro CNPJ', async () => {
  comoAdmin(await conta('A'))
  const contaId = await semearContaVazia(db, { prefixo: 'MPCRED', nome: `Sem CNPJ ${randomUUID()}` })
  const grupoId = await idDoInsert(db, sql`insert into grupos (nome, cnpj, conta_id) values (${`MPCRED Sem CNPJ ${randomUUID()}`}, null, ${contaId}) returning id`)
  try {
    await db.execute(sql`insert into mercadopago_config (grupo_id, token, user_id, titular_documento)
      values (${grupoId}, 'cifrado-de-teste', ${tokenDeConta().userId}, ${cnpjDeTeste()})`)

    const linha = (await acoes.listarGruposAction()).find(g => g.id === grupoId)!
    assert.equal(linha.mpConectado, true)
    assert.equal(linha.mpOutroCnpj, false)
  } finally {
    await db.execute(sql`delete from grupos where id = ${grupoId}`)
    await db.execute(sql`delete from contas where id = ${contaId}`)
  }
})

// #236: contas de outro CNPJ liberadas para a tela PIX. Só grupo com chave própria do mcp.ai.
const CHAVE_PROPRIA = 'https://api.mcp.ai/ficticia/token-ficticio-0001'
const idsPix = async (grupoId: string) => ((await execRows(sql`select mcpai_contas_pix_ids as ids from grupos where id = ${grupoId}`))[0] as { ids: string[] }).ids
const comChavePropria = async (grupoId: string) => { assert.equal((await editar(grupoId, { mcpaiEndpointUrl: CHAVE_PROPRIA })).ok, true) }

test('admin_geral libera ids em grupo com chave própria; a lista devolve os ids e nunca a chave', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  assert.deepEqual(await editar(a.grupoId, { mcpaiContasPix: 'conta-1, conta-2' }), { ok: true, dados: { aviso: null } })
  assert.deepEqual(await idsPix(a.grupoId), ['conta-1', 'conta-2'])
  const linha = (await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!
  assert.deepEqual(linha.mcpaiContasPixIds, ['conta-1', 'conta-2'])
  assert.equal(JSON.stringify(linha).includes('token-ficticio-0001'), false)
})

test('grupo sem chave própria (usa a global da env): recusa os ids e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const antes = await dadosDoGrupo(a.grupoId)
  const r = await editar(a.grupoId, { nome: 'Nome que não grava', mcpaiContasPix: 'conta-1' })
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.erro, /chave própria/)
  assert.deepEqual(await idsPix(a.grupoId), [])
  assert.equal((await dadosDoGrupo(a.grupoId)).nome, antes.nome)
})

test('pedido forjado: usuário da Conta B não grava ids no grupo da Conta A', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  for (const papel of ['aux_adm', 'admin_socio']) {
    sessao = { id: b.auxId, papel }
    assert.deepEqual(await editar(a.grupoId, { mcpaiContasPix: 'conta-de-a' }), { ok: false, erro: 'Acesso restrito ao Admin Geral' })
  }
  assert.deepEqual(await idsPix(a.grupoId), [])
  assert.deepEqual(await idsPix(b.grupoId), [])
})

test('pedido forjado: campos a mais (grupo, conta e o nome da coluna) não mudam o grupo de outra Conta', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  await comChavePropria(b.grupoId)
  const r = await editar(a.grupoId, { mcpaiContasPix: 'so-da-a', mcpaiContasPixIds: ['forjado'], grupoId: b.grupoId, contaId: b.contaId })
  assert.equal(r.ok, true)
  assert.deepEqual(await idsPix(a.grupoId), ['so-da-a'])
  assert.deepEqual(await idsPix(b.grupoId), [])
  assert.equal((await execRows(sql`select conta_id from grupos where id = ${a.grupoId}`))[0].conta_id, a.contaId)
})

test('campo vazio apaga os ids; campo ausente não mexe', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  await editar(a.grupoId, { mcpaiContasPix: 'conta-1' })
  await editar(a.grupoId, { nome: 'Outro nome' })
  assert.deepEqual(await idsPix(a.grupoId), ['conta-1'])
  await editar(a.grupoId, { mcpaiContasPix: '' })
  assert.deepEqual(await idsPix(a.grupoId), [])
})

test('remover a chave apaga os ids junto; remover e mandar ids no mesmo pedido é recusado', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  await editar(a.grupoId, { mcpaiContasPix: 'conta-1' })
  const recusa = await editar(a.grupoId, { mcpaiRemover: true, mcpaiContasPix: 'conta-1' })
  assert.equal(recusa.ok, false)
  assert.deepEqual(await idsPix(a.grupoId), ['conta-1'])
  assert.equal((await editar(a.grupoId, { mcpaiRemover: true })).ok, true)
  assert.deepEqual(await idsPix(a.grupoId), [])
})

test('id com caractere inválido é recusado e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  const r = await editar(a.grupoId, { mcpaiContasPix: 'conta-1, b!2' })
  assert.equal(r.ok, false)
  assert.deepEqual(await idsPix(a.grupoId), [])
})

test('pedido forjado: ids que não são texto (número, nulo, objeto, lista) voltam como recusa e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  await editar(a.grupoId, { mcpaiContasPix: 'conta-1' })
  for (const forjado of [42, null, { a: 1 }, ['conta-9']]) {
    const r = await valor(editar(a.grupoId, { mcpaiContasPix: forjado }))
    assert.equal((r as { ok?: boolean }).ok, false, `valor ${JSON.stringify(forjado)}: ${JSON.stringify(r)}`)
  }
  assert.deepEqual(await idsPix(a.grupoId), ['conta-1'])
})

// #253: rótulo ao lado de cada ID. Só admin_geral, grupo lido pelo id no servidor, só com chave própria.
const chaveDe = (nome: string) => `https://api.mcp.ai/ficticia/${nome}-${randomUUID()}`
const NUMERO_DA_CONTA = '12345-6'
const BANK = (nome: string, itemId: string) => [
  { id: `${nome}-c1`, item_id: itemId, bank: `Banco ${nome}`, subtype: 'CHECKING_ACCOUNT', number: NUMERO_DA_CONTA, taxNumber: '99999999000199' },
  { id: `${nome}-c2`, item_id: itemId, bank: `Banco ${nome}`, subtype: 'CHECKING_ACCOUNT', number: '77777-7', taxNumber: '99999999000199' },
]
async function grupoComChave(nome: string) {
  const g = await conta(nome)
  comoAdmin(g)
  const chave = chaveDe(nome)
  assert.equal((await editar(g.grupoId, { mcpaiEndpointUrl: chave })).ok, true)
  contasDaChave.set(chave, { bank: BANK(nome, `cred-${nome}`), credit: [] })
  return { ...g, chave }
}

test('admin_geral recebe os rótulos do grupo com chave própria, sem a chave, o número da conta nem o CNPJ', async () => {
  const a = await grupoComChave('A')
  comoAdmin(a)
  const r = await acoes.rotulosDosIdsAction(a.grupoId)
  assert.deepEqual(r, { ok: true, dados: [
    { id: 'A-c1', texto: 'Banco A, conta' },
    { id: 'A-c2', texto: 'Banco A, conta' },
    { id: 'cred-A', texto: 'Banco A, credencial, 2 contas correntes' },
  ] })
  const saida = JSON.stringify(r)
  for (const proibido of [a.chave, 'ficticia', NUMERO_DA_CONTA, '99999999000199']) assert.equal(saida.includes(proibido), false, `vazou: ${proibido}`)
  assert.deepEqual([...new Set(chavesUsadas)], [a.chave])
})

test('pelo id do grupo: os rótulos usam só a chave do grupo pedido, com outro grupo com chave na base', async () => {
  const a = await grupoComChave('A')
  const b = await grupoComChave('B')
  comoAdmin(a)
  chavesUsadas.length = 0
  await acoes.rotulosDosIdsAction(b.grupoId)
  assert.deepEqual([...new Set(chavesUsadas)], [b.chave])
})

test('pedido forjado: usuário de outra Conta recebe a mesma recusa para grupo existente e inexistente, sem falar com o mcp.ai', async () => {
  const a = await grupoComChave('A')
  const b = await conta('B')
  for (const papel of ['aux_adm', 'admin_socio']) {
    sessao = { id: b.auxId, papel }
    const recusaDoExistente = await acoes.rotulosDosIdsAction(a.grupoId)
    const recusaDoInexistente = await acoes.rotulosDosIdsAction(randomUUID())
    assert.deepEqual(recusaDoExistente, { ok: false, erro: 'Acesso restrito ao Admin Geral' })
    assert.deepEqual(recusaDoInexistente, recusaDoExistente)
  }
  assert.deepEqual(chavesUsadas, [])
})

test('grupo inexistente e id que não é uuid recebem a mesma frase', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const esperado = { ok: false, erro: 'Grupo não encontrado' }
  assert.deepEqual(await acoes.rotulosDosIdsAction(randomUUID()), esperado)
  assert.deepEqual(await acoes.rotulosDosIdsAction("x' or '1'='1"), esperado)
  assert.deepEqual(chavesUsadas, [])
})

test('grupo sem chave própria devolve vazio e não fala com o mcp.ai, mesmo com ids gravados por fora', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await execRows(sql`update grupos set mcpai_contas_pix_ids = ${sql.param(['conta-gravada'])}::text[] where id = ${a.grupoId}`)
  assert.deepEqual(await acoes.rotulosDosIdsAction(a.grupoId), { ok: true, dados: [] })
  assert.deepEqual(chavesUsadas, [])
})

test('erro do mcp.ai vira a frase genérica, sem a chave nem o corpo do erro', async () => {
  const a = await grupoComChave('A')
  comoAdmin(a)
  mcpFalha = true
  const r = await acoes.rotulosDosIdsAction(a.grupoId)
  assert.deepEqual(r, { ok: false, erro: 'Não foi possível consultar o mcp.ai agora.' })
  assert.equal(JSON.stringify(r).includes('recusou'), false)
})

// #882: o grupo novo nasce com a 1ª loja, sem loja irmã de onde copiar: sem linha de taxa e com o preço padrão das marcas da Conta.
// A marca e o modelo são só deste teste, então nenhuma outra Conta recebe o preço padrão dele.
test('criar grupo: a 1ª loja nasce sem linha de taxa e com o preço padrão das marcas da Conta, e o grupo não grava preço', async () => {
  comoAdmin(await conta('A'))
  const sufixo = randomUUID()
  const contaId = await semearContaVazia(db, { prefixo: 'MPCRED', nome: `Padrao 882 ${sufixo}` })
  const padrao = await semearPrecoPadrao(db, contaId, '7777.00')
  try {
    const nome = `COM PADRAO ${sufixo}`
    assert.deepEqual(await valor(acoes.criarGrupoAction(novoGrupo({ nome, contaId }))), { ok: true, dados: { geocodificado: true } })
    const [{ lojas, taxas, grupo }] = await execRows(sql`select
      (select count(*)::int from lojas l join grupos g on g.id = l.grupo_id where g.nome = ${nome}) as lojas,
      (select count(*)::int from configuracao_taxas_loja t join lojas l on l.id = t.loja_id join grupos g on g.id = l.grupo_id where g.nome = ${nome}) as taxas,
      (select count(*)::int from precificacao p join grupos g on g.id = p.grupo_id where g.nome = ${nome}) as grupo`)
    assert.deepEqual({ lojas, taxas, grupo }, { lojas: 1, taxas: 0, grupo: 0 })
    const precos = await execRows(sql`select p.nome, p.valor_minimo from precificacao_loja p join lojas l on l.id = p.loja_id join grupos g on g.id = l.grupo_id where g.nome = ${nome}`)
    assert.deepEqual(precos, [{ nome: padrao.nome, valor_minimo: '7777.00' }])
  } finally {
    await padrao.apagar()
  }
})

test('criar grupo sem marca com preço padrão: a 1ª loja nasce sem linha de taxa nem de preço, e sem erro', async () => {
  comoAdmin(await conta('A'))
  const nome = `SEM PADRAO ${randomUUID()}`
  const contaId = await semearContaVazia(db, { prefixo: 'MPCRED', nome })
  assert.deepEqual(await valor(acoes.criarGrupoAction(novoGrupo({ nome, contaId }))), { ok: true, dados: { geocodificado: true } })
  const [{ taxas, precos }] = await execRows(sql`select
    (select count(*)::int from configuracao_taxas_loja t join lojas l on l.id = t.loja_id join grupos g on g.id = l.grupo_id where g.nome = ${nome}) as taxas,
    (select count(*)::int from precificacao_loja p join lojas l on l.id = p.loja_id join grupos g on g.id = l.grupo_id where g.nome = ${nome}) as precos`)
  assert.deepEqual({ taxas, precos }, { taxas: 0, precos: 0 })
})

// #691: a sigla sai aparada e em maiúsculas; vazia vira null; mais de 6 recusa com a frase e nada grava.
test('sigla do grupo: grava normalizada na criação e na edição, e recusa mais de 6 caracteres', async () => {
  const a = await conta('A')
  comoAdmin(a)
  assert.equal((await editar(a.grupoId, { sigla: '  bh ' })).ok, true)
  assert.equal(await siglaDo(a.grupoId), 'BH')
  assert.equal((await editar(a.grupoId, { sigla: '   ' })).ok, true)
  assert.equal(await siglaDo(a.grupoId), null)
  assert.deepEqual(await editar(a.grupoId, { sigla: 'ABCDEFG' }), { ok: false, erro: 'A sigla tem no máximo 6 caracteres.' })
  assert.equal(await siglaDo(a.grupoId), null)

  const nome = `SIGLA novo ${randomUUID()}`
  assert.deepEqual(await valor(acoes.criarGrupoAction(novoGrupo({ nome, sigla: 'nv' }))), { ok: true, dados: { geocodificado: true } })
  const [novo] = await execRows(sql`select sigla from grupos where nome = ${nome}`)
  assert.equal(novo.sigla, 'NV')
  const longa = novoGrupo({ nome: `${nome} 2`, sigla: 'SETEEEE' })
  assert.deepEqual(await valor(acoes.criarGrupoAction(longa)), { ok: false, erro: 'A sigla tem no máximo 6 caracteres.' })
  assert.deepEqual(await doPedido(longa.nome), NADA)
})

// #691: a sigla do grupo da Conta A não muda por quem é de outra Conta. Só admin_geral edita (assertAdmin),
// então aux_adm e admin_socio da Conta B recebem a frase da página, sem gravar.
test('sigla do grupo da Conta A: aux_adm e admin_socio da Conta B são recusados e a sigla segue', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  assert.equal((await editar(a.grupoId, { sigla: 'AA' })).ok, true)
  for (const papel of ['aux_adm', 'admin_socio']) {
    sessao = { id: b.auxId, papel }
    assert.deepEqual(await editar(a.grupoId, { sigla: 'XX' }), { ok: false, erro: 'Acesso restrito ao Admin Geral' })
  }
  assert.equal(await siglaDo(a.grupoId), 'AA')
})

// #626: o banco recusa CNPJ que já está em outro grupo (0232); a action devolve a frase, sem dizer de qual grupo.
test('criar grupo com CNPJ de outro grupo: a frase volta como valor, e nem Conta nova, grupo, CNPJ nem loja grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const dados = novoGrupo({ cnpj: (await dadosDoGrupo(a.grupoId)).cnpj })
  assert.deepEqual(await valor(acoes.criarGrupoAction(dados)), { ok: false, erro: FRASE_CNPJ_REPETIDO })
  assert.deepEqual(await doPedido(dados.nome), NADA)
})

test('a frase do CNPJ repetido é a mesma para a mesma Conta e para outra Conta', async () => {
  const a = await conta('A')
  const b = await conta('B')
  const irmao = await semearGrupo(db, a.contaId, { prefixo: 'MPCRED', nome: `Irmao ${randomUUID()}`, cnpj: cnpjDeTeste() })
  comoAdmin(a)
  const cnpjDoIrmao = (await dadosDoGrupo(irmao.grupoId)).cnpj
  for (const contaId of [a.contaId, b.contaId]) {
    const dados = novoGrupo({ cnpj: cnpjDoIrmao, contaId })
    assert.deepEqual(await valor(acoes.criarGrupoAction(dados)), { ok: false, erro: FRASE_CNPJ_REPETIDO })
    assert.deepEqual(await doPedido(dados.nome), NADA)
  }
})

// ─── Editar Grupo: o grupo e os CNPJs dele num Salvar só (#632, PR5b) ───────────────────────────────────────────────────────
// `cnpjs` leva os CNPJs que a pessoa mudou: o id da linha e os 5 dados da empresa. O número do CNPJ não muda e o grupo não leva mais CNPJ nem
// dados fiscais. Qualquer recusa (CNPJ que não é do grupo, pedido incompleto, Mercado Pago) não grava nada: nem o grupo, nem os CNPJs.

test('grupo com 2 CNPJs: editar um grava os 5 dados só na linha dele; o outro CNPJ, os números e os dados do grupo ficam como estavam, mesmo com os do grupo forjados', async () => {
  const g = await contaComDoisCnpjs('Dois')
  comoAdmin(g)
  const antes = await fotoDoGrupo(g.grupoId)

  assert.deepEqual(await editar(g.grupoId, {
    nome: 'Nome novo', sigla: 'nn', cnpj: cnpjDeTeste(), razaoSocial: 'RAZAO FORJADA', enderecoSede: 'FORJADO', cnpjs: [empresa(g.cnpjAId)],
  }), SEM_AVISO)

  const depois = await fotoDoGrupo(g.grupoId)
  assert.deepEqual(depois.grupo, { ...antes.grupo, nome: 'Nome novo', sigla: 'NN' })
  assert.deepEqual(depois.cnpjs.find(c => c.id === g.cnpjAId), { id: g.cnpjAId, cnpj: g.cnpjA, ...DADOS_NO_BANCO, ativo: true })
  assert.deepEqual(depois.cnpjs.find(c => c.id === g.cnpjBId), antes.cnpjs.find(c => c.id === g.cnpjBId))
})

test('grupo de 1 CNPJ: a linha do CNPJ e o grupo ficam com o digitado, nos dois lugares, e o nome e a sigla também; o número segue como estava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  const { grupo: antes } = await fotoDoGrupo(a.grupoId)

  assert.deepEqual(await editar(a.grupoId, { nome: 'Nome novo', sigla: 'nn', cnpjs: [empresa(cnpjId)] }), SEM_AVISO)

  const { grupo, cnpjs } = await fotoDoGrupo(a.grupoId)
  assert.deepEqual(cnpjs, [{ id: cnpjId, cnpj: antes.cnpj, ...DADOS_NO_BANCO, ativo: true }])
  assert.deepEqual(grupo, { ...antes, nome: 'Nome novo', sigla: 'NN', ...DADOS_NO_BANCO })
})

// O espelho da 0253 regrava a linha do CNPJ com o que está em `grupos` quando o update do grupo leva `ativo`, como o do Editar Grupo. Conserto
// de número errado feito só na linha (o caminho "no banco", sem a chave de vários CNPJs) não pode ser desfeito por um Editar Grupo qualquer.
test('conserto feito só na linha do CNPJ, com o grupo ainda no dado antigo: o Editar Grupo não o desfaz, e o grupo passa a ter o da linha', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  const consertado = cnpjDeTeste()
  await execRows(sql`update cnpjs_grupo set cnpj = ${consertado}, razao_social = 'RAZAO CONSERTADA' where id = ${cnpjId}`)

  assert.equal((await editar(a.grupoId, { nome: 'Nome novo' })).ok, true)

  const { grupo, cnpjs } = await fotoDoGrupo(a.grupoId)
  assert.deepEqual([cnpjs[0].cnpj, cnpjs[0].razao_social], [consertado, 'RAZAO CONSERTADA'])
  assert.deepEqual([grupo.cnpj, grupo.razao_social, grupo.nome], [consertado, 'RAZAO CONSERTADA', 'Nome novo'])
})

test('campo da empresa vazio ou só com espaços apaga o dado (foi a pessoa que esvaziou), nos dois lugares; o texto sai aparado', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  await editar(a.grupoId, { cnpjs: [empresa(cnpjId)] })
  const { grupo: antes } = await fotoDoGrupo(a.grupoId)

  assert.equal((await editar(a.grupoId, { cnpjs: [empresa(cnpjId, { emailContador: '', razaoSocial: '   ', cidadeSede: ' Cidade nova ' })] })).ok, true)

  const esperado = { ...DADOS_NO_BANCO, email_contador: null, razao_social: null, cidade_sede: 'Cidade nova' }
  const { grupo, cnpjs } = await fotoDoGrupo(a.grupoId)
  assert.deepEqual(cnpjs, [{ id: cnpjId, cnpj: antes.cnpj, ...esperado, ativo: true }])
  assert.deepEqual(grupo, { ...antes, ...esperado })
})

// #891: o servidor monta o que grava campo a campo. O número do CNPJ não muda por aqui, nem o grupo troca de dono.
test('pedido forjado: o número e os dados fiscais no pedido do grupo, e o número, o ativo e o grupo dentro de um CNPJ, não mudam nada', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  const { grupo: antes } = await fotoDoGrupo(a.grupoId)
  const antesB = await fotoDoGrupo(b.grupoId)
  const forjado = cnpjDeTeste()

  assert.deepEqual(await editar(a.grupoId, {
    cnpj: forjado, razaoSocial: 'RAZAO FORJADA', enderecoSede: 'FORJADO', cidadeSede: 'FORJADA', comarcaForo: 'FORJADA', emailContador: 'forjado@teste.invalid',
    cnpjs: [empresa(cnpjId, { cnpj: forjado, ativo: false, grupoId: b.grupoId })],
  }), SEM_AVISO)

  const { grupo, cnpjs } = await fotoDoGrupo(a.grupoId)
  assert.deepEqual(cnpjs, [{ id: cnpjId, cnpj: antes.cnpj, ...DADOS_NO_BANCO, ativo: true }])
  assert.deepEqual(grupo, { ...antes, ...DADOS_NO_BANCO })
  assert.deepEqual(await fotoDoGrupo(b.grupoId), antesB)
  assert.equal((await execRows(sql`select id from cnpjs_grupo where cnpj = ${forjado}`)).length, 0)
})

test('pedido forjado: admin_geral da Conta A com grupo, conta e linha de CNPJ da Conta B no pedido não muda nada na Conta B', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const antesB = await fotoDoGrupo(b.grupoId)
  const cnpjDoB = await cnpjIdDoGrupo(db, b.grupoId)
  const deB = { grupoId: b.grupoId, contaId: b.contaId, cnpjGrupoId: cnpjDoB }
  assert.equal((await editar(a.grupoId, { ...deB, id: cnpjDoB, cnpjs: [empresa(await cnpjIdDoGrupo(db, a.grupoId), deB)] })).ok, true)
  assert.deepEqual(await fotoDoGrupo(b.grupoId), antesB)
  assert.deepEqual(await execRows(sql`select razao_social from cnpjs_grupo where grupo_id = ${a.grupoId}`), [{ razao_social: DADOS_NO_BANCO.razao_social }])
})

test('pedido incompleto: um CNPJ sem um dos 5 dados ou sem id, ou "cnpjs" que não é uma lista: o pedido inteiro é recusado, e o dado salvo não vira nulo', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  await editar(a.grupoId, { cnpjs: [empresa(cnpjId)] })
  const antes = await fotoDoGrupo(a.grupoId)
  const { token } = tokenDeConta()
  const pedidos: unknown[] = [
    ...Object.keys(DADOS_DA_EMPRESA).flatMap(campo => [undefined, null, 42, ['x']].map(ruim => [empresa(cnpjId, { [campo]: ruim })])),
    [{ ...DADOS_DA_EMPRESA }], [empresa(cnpjId, { id: 42 })], [null], ['texto'], undefined, null, 'texto', { 0: empresa(cnpjId) },
  ]
  chamadasMp = 0
  for (const cnpjs of pedidos) {
    assert.deepEqual(await editar(a.grupoId, { nome: 'Nome que não grava', mpToken: token, cnpjs }), recusaCom(FRASE_PEDIDO_INCOMPLETO), JSON.stringify(cnpjs) ?? String(cnpjs))
  }
  assert.equal(chamadasMp, 0)
  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
  assert.equal(await config(a.grupoId), undefined)
})

// A razão social do CNPJ aparece no seletor "CNPJ da loja" do Nova Loja (admin/lojas): a página velha mostraria a razão de antes.
test('editar o grupo atualiza a lista de grupos e a de lojas', async () => {
  const a = await conta('A')
  comoAdmin(a)
  revalidados.length = 0
  assert.equal((await editar(a.grupoId, { cnpjs: [empresa(await cnpjIdDoGrupo(db, a.grupoId))] })).ok, true)
  assert.ok(['/admin/grupos', '/admin/lojas'].every(rota => revalidados.includes(rota)), `revalidou: ${revalidados.join(', ')}`)
})

test('a recusa no 2º CNPJ do pedido desfaz o grupo e o 1º CNPJ, e a credencial do Mercado Pago não é gravada', async () => {
  const g = await contaComDoisCnpjs('Desfaz')
  comoAdmin(g)
  const antes = await fotoDoGrupo(g.grupoId)

  const r = await editar(g.grupoId, { nome: 'Nome que não grava', ativo: false, sigla: 'xx', mpToken: tokenDeConta().token, cnpjs: [empresa(g.cnpjAId), empresa(randomUUID())] })

  assert.deepEqual(r, recusaCom(FRASE_CNPJ_NAO_ENCONTRADO))
  assert.deepEqual(await fotoDoGrupo(g.grupoId), antes)
  assert.equal(await config(g.grupoId), undefined)
})

test('CNPJ que não é do grupo (de um grupo irmão da mesma Conta ou de outra Conta, inexistente ou nem um id): a mesma frase, e nada grava em nenhum grupo', async () => {
  const a = await conta('A')
  const irmao = await semearGrupo(db, a.contaId, { prefixo: 'MPCRED', nome: `Irmao ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const b = await conta('B')
  comoAdmin(a)
  const doA = await cnpjIdDoGrupo(db, a.grupoId)
  const fotos = async () => [await fotoDoGrupo(a.grupoId), await fotoDoGrupo(irmao.grupoId), await fotoDoGrupo(b.grupoId)]
  const antes = await fotos()

  for (const alheio of [await cnpjIdDoGrupo(db, irmao.grupoId), await cnpjIdDoGrupo(db, b.grupoId), randomUUID(), 'nao-e-um-id', '']) {
    assert.deepEqual(await editar(a.grupoId, { nome: 'Nome que não grava', cnpjs: [empresa(alheio)] }), recusaCom(FRASE_CNPJ_NAO_ENCONTRADO), alheio)
  }
  // O CNPJ é deste grupo, mas o pedido aponta o grupo irmão: o par não fecha.
  assert.deepEqual(await editar(irmao.grupoId, { cnpjs: [empresa(doA)] }), recusaCom(FRASE_CNPJ_NAO_ENCONTRADO))

  assert.deepEqual(await fotos(), antes)
})

// Guarda (a recusa vem antes de tudo, como antes): quem não é admin_geral não descobre se o grupo existe.
test('aux_adm, admin_socio e admin_rede da Conta B, e o admin_socio do próprio grupo, não editam o grupo nem os CNPJs; ids que nem existem recebem a mesma recusa', async () => {
  const a = await conta('A')
  const b = await conta('B')
  const antes = await fotoDoGrupo(a.grupoId)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  const recusa = recusaCom('Acesso restrito ao Admin Geral')
  const pedidos = async (quem: string) => {
    assert.deepEqual(await editar(a.grupoId, { nome: 'Nome que não grava', cnpjs: [empresa(cnpjId)] }), recusa, quem)
    assert.deepEqual(await acoes.editarGrupoAction(randomUUID(), { nome: 'X', ativo: true, cnpjs: [empresa(randomUUID())] }), recusa, quem)
  }
  chamadasMp = 0

  for (const papel of ['aux_adm', 'admin_socio', 'admin_rede']) {
    sessao = { id: b.auxId, papel }
    await pedidos(`${papel} da Conta B`)
  }
  sessao = { id: a.auxId, papel: 'admin_socio' }
  await pedidos('admin_socio do próprio grupo')

  assert.equal(chamadasMp, 0)
  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
})

test('grupo inativo: com 1 CNPJ a linha dele acompanha o ativo do grupo, nos dois sentidos; com 2 ou mais, as linhas não mudam de ativo', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const ativos = async (grupoId: string) => { const f = await fotoDoGrupo(grupoId); return { grupo: f.grupo.ativo, linhas: f.cnpjs.map(c => c.ativo) } }

  assert.equal((await editar(a.grupoId, { ativo: false })).ok, true)
  assert.deepEqual(await ativos(a.grupoId), { grupo: false, linhas: [false] })
  assert.equal((await editar(a.grupoId, { ativo: true, cnpjs: [empresa(await cnpjIdDoGrupo(db, a.grupoId))] })).ok, true)
  assert.deepEqual(await ativos(a.grupoId), { grupo: true, linhas: [true] })

  const g = await contaComDoisCnpjs('Inativo')
  comoAdmin(g)
  assert.equal((await editar(g.grupoId, { ativo: false, cnpjs: [empresa(g.cnpjAId)] })).ok, true)
  assert.deepEqual(await ativos(g.grupoId), { grupo: false, linhas: [true, true] })
})

test('Mercado Pago: o titular que é o 2º CNPJ do grupo não avisa; o de um CNPJ que não é do grupo avisa', async () => {
  const g = await contaComDoisCnpjs('Titular')
  comoAdmin(g)

  assert.deepEqual(await editar(g.grupoId, { mpToken: tokenDeConta({ documento: formatarCpfCnpj(g.cnpjB) }).token }), SEM_AVISO)
  assert.equal((await config(g.grupoId)).titular_documento, g.cnpjB)
  assert.deepEqual(await editar(g.grupoId, { mpToken: tokenDeConta({ documento: formatarCpfCnpj(cnpjDeTeste()) }).token }), { ok: true, dados: { aviso: FRASES_MP.outroCnpj } })
})

// A edição lê os CNPJs do grupo depois de trancá-lo: o 2º CNPJ que outra gravação criou enquanto ela esperava já vale. A outra sessão faz o
// papel de quem cria o 2º CNPJ.
test('editar espera quem está mexendo no grupo e vê o 2º CNPJ que ele gravou: as linhas não mudam de ativo e o grupo não recebe a cópia', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  const antes = await fotoDoGrupo(a.grupoId)
  const segundo = cnpjDeTeste()
  const sessaoQueMexe = await sessaoQueSegura(url)
  try {
    await sessaoQueMexe.travar('select id from grupos where id = $1 for no key update', [a.grupoId])
    const nossa = editar(a.grupoId, { ativo: false, cnpjs: [empresa(cnpjId)] }).then(r => r, (e: unknown) => e)
    await novoEsperando(sessaoQueMexe, [sessaoQueMexe.pid])
    await sessaoQueMexe.travar('insert into cnpjs_grupo (grupo_id, cnpj) values ($1, $2)', [a.grupoId, segundo])
    await sessaoQueMexe.soltar()

    assert.deepEqual(await nossa, SEM_AVISO)
  } finally {
    await sessaoQueMexe.fim()
  }

  const depois = await fotoDoGrupo(a.grupoId)
  assert.equal(depois.cnpjs.length, 2)
  assert.deepEqual(depois.cnpjs.find(c => c.id === cnpjId), { id: cnpjId, cnpj: antes.grupo.cnpj, ...DADOS_NO_BANCO, ativo: true })
  assert.equal(depois.cnpjs.find(c => c.cnpj === segundo)?.ativo, true)
  // Com 2 CNPJs o grupo não recebe a cópia dos dados da linha; só o ativo dele mudou.
  assert.deepEqual(depois.grupo, { ...antes.grupo, ativo: false })
})

// Guarda: as duas gravações passam pela mesma linha do grupo, uma de cada vez.
test('duas edições ao mesmo tempo no mesmo grupo: o grupo e o CNPJ ficam com o que uma delas mandou, inteiro', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  const nomes = ['um', 'dois'].map(n => `Edicao ${n} ${randomUUID()}`)

  const respostas = await Promise.all(nomes.map((nome, i) => editar(a.grupoId, { nome, cnpjs: [empresa(cnpjId, { razaoSocial: `RAZAO ${i}` })] })))

  assert.deepEqual(respostas, [SEM_AVISO, SEM_AVISO])
  const { grupo, cnpjs } = await fotoDoGrupo(a.grupoId)
  const quem = nomes.indexOf(String(grupo.nome))
  assert.notEqual(quem, -1)
  assert.deepEqual([cnpjs[0].razao_social, grupo.razao_social], [`RAZAO ${quem}`, `RAZAO ${quem}`])
})

// ─── Editar Grupo: "Cadastrar CNPJ", o CNPJ novo no mesmo Salvar (#632, PR5c) ──────────────────────────────────────────────
// `cnpjNovo` (os 6 campos) cria um CNPJ no grupo, só com a chave `grupo_varios_cnpjs` ligada para ele, na mesma transação do resto do Salvar:
// uma recusa dele desfaz o nome, os CNPJs editados e a credencial. O CNPJ nasce ativo e sem loja.
const FRASE_UM_CNPJ_SO = 'Este grupo usa um CNPJ só. A loja usa ele.'
const FRASE_CNPJ_JA_NA_LISTA = 'Este CNPJ já é deste grupo. Ele já aparece na lista de CNPJs.'
const cnpjNovo = (cnpj = cnpjDeTeste(), extra: Record<string, unknown> = {}) => ({
  cnpj, razaoSocial: 'EMPRESA NOVA LTDA', enderecoSede: 'Rua Nova, 30', cidadeSede: 'Cidade Nova', comarcaForo: 'Comarca Nova', emailContador: 'novo@teste.invalid', ...extra,
})
const NOVO_NO_BANCO = { razao_social: 'EMPRESA NOVA LTDA', endereco_sede: 'Rua Nova, 30', cidade_sede: 'Cidade Nova', comarca_foro: 'Comarca Nova', email_contador: 'novo@teste.invalid' }
/** Liga a chave para os grupos dados enquanto o corpo roda; o arquivo todo segura a trava das liberações (no `before`). */
async function comChave(grupoIds: string[], corpo: () => Promise<void>) {
  await ligarLiberacao(db, CHAVE_GRUPO_VARIOS_CNPJS, 'escolhidos', grupoIds)
  try {
    await corpo()
  } finally {
    await desligarLiberacao(db, CHAVE_GRUPO_VARIOS_CNPJS)
  }
}
const lojasDoCnpj = async (cnpjId: string) => (await execRows(sql`select id from lojas where cnpj_grupo_id = ${cnpjId}`)).length

test('chave ligada, grupo de 1 CNPJ: um Salvar grava o nome, a edição do 1º CNPJ e o CNPJ novo (só dígitos, ativo, sem loja); o número do 1º e o do grupo não mudam', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  const { grupo: antes } = await fotoDoGrupo(a.grupoId)
  const numeroNovo = cnpjDeTeste()

  await comChave([a.grupoId], async () => {
    assert.deepEqual(await editar(a.grupoId, { nome: 'Nome novo', cnpjs: [empresa(cnpjId)], cnpjNovo: cnpjNovo(formatarCpfCnpj(numeroNovo)) }), SEM_AVISO)
  })

  const { grupo, cnpjs } = await fotoDoGrupo(a.grupoId)
  assert.equal(cnpjs.length, 2)
  assert.deepEqual(cnpjs.find(c => c.id === cnpjId), { id: cnpjId, cnpj: antes.cnpj, ...DADOS_NO_BANCO, ativo: true })
  const { id: novoId, ...novo } = cnpjs.find(c => c.cnpj === numeroNovo)!
  assert.deepEqual(novo, { cnpj: numeroNovo, ...NOVO_NO_BANCO, ativo: true })
  assert.equal(await lojasDoCnpj(novoId as string), 0)
  // O grupo segue com o número e a cópia do 1º CNPJ, já com a edição que veio no mesmo Salvar.
  assert.deepEqual(grupo, { ...antes, nome: 'Nome novo', ...DADOS_NO_BANCO })
})

test('chave ligada, grupo com 2 CNPJs: o 3º nasce ao lado dos outros, e eles e o grupo seguem como estavam', async () => {
  const g = await contaComDoisCnpjs('Tres')
  comoAdmin(g)
  const antes = await fotoDoGrupo(g.grupoId)
  const numeroNovo = cnpjDeTeste()

  await comChave([g.grupoId], async () => {
    assert.deepEqual(await editar(g.grupoId, { cnpjNovo: cnpjNovo(numeroNovo) }), SEM_AVISO)
  })

  const depois = await fotoDoGrupo(g.grupoId)
  assert.deepEqual(depois.grupo, antes.grupo)
  assert.deepEqual(depois.cnpjs.filter(c => c.cnpj !== numeroNovo), antes.cnpjs)
  assert.equal(depois.cnpjs.filter(c => c.cnpj === numeroNovo).length, 1)
})

test('chave ligada, grupo sem nenhum CNPJ: o CNPJ novo vira o único, e o grupo recebe a cópia dele', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const grupoId = await idDoInsert(db, sql`insert into grupos (nome, conta_id) values (${`MPCRED sem CNPJ ${randomUUID()}`}, ${a.contaId}) returning id`)
  const numeroNovo = cnpjDeTeste()

  await comChave([grupoId], async () => {
    assert.deepEqual(await editar(grupoId, { cnpjNovo: cnpjNovo(numeroNovo) }), SEM_AVISO)
  })

  const { grupo, cnpjs } = await fotoDoGrupo(grupoId)
  assert.deepEqual(cnpjs.map(c => c.cnpj), [numeroNovo])
  assert.deepEqual([grupo.cnpj, grupo.razao_social], [numeroNovo, 'EMPRESA NOVA LTDA'])
})

// #891: a tela esconde o botão com a chave desligada, e o pedido forjado chega ao servidor do mesmo jeito. A chave vale por grupo: ligada para outro, não serve.
test('chave desligada, ou ligada só para outro grupo, recusa o CNPJ novo mesmo com o pedido forjado, e nada do pedido grava', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  const antes = await fotoDoGrupo(a.grupoId)
  const pedido = { nome: 'Nome que não grava', ativo: false, mpToken: tokenDeConta().token, cnpjs: [empresa(cnpjId)], cnpjNovo: cnpjNovo() }

  assert.deepEqual(await editar(a.grupoId, pedido), recusaCom(FRASE_UM_CNPJ_SO))
  await comChave([b.grupoId], async () => {
    assert.deepEqual(await editar(a.grupoId, pedido), recusaCom(FRASE_UM_CNPJ_SO))
  })

  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
  assert.equal(await config(a.grupoId), undefined)
})

test('número com dígito errado, curto ou vazio: a frase volta antes de falar com o Mercado Pago, e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const antes = await fotoDoGrupo(a.grupoId)
  chamadasMp = 0

  await comChave([a.grupoId], async () => {
    for (const cnpj of ['11111111000112', '1111111100011', '', '  ']) {
      assert.deepEqual(await editar(a.grupoId, { nome: 'Nome que não grava', mpToken: tokenDeConta().token, cnpjNovo: cnpjNovo(cnpj) }), recusaCom(FRASE_CNPJ_INVALIDO), JSON.stringify(cnpj))
    }
  })

  assert.equal(chamadasMp, 0)
  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
})

test('CNPJ de outro grupo da mesma Conta ou de outra Conta: a mesma frase, que não diz de quem é; a recusa desfaz o nome, os CNPJs editados e a credencial', async () => {
  const a = await conta('A')
  const irmao = await semearGrupo(db, a.contaId, { prefixo: 'MPCRED', nome: `Irmao ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const b = await conta('B')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  const fotos = async () => [await fotoDoGrupo(a.grupoId), await fotoDoGrupo(irmao.grupoId), await fotoDoGrupo(b.grupoId)]
  const antes = await fotos()

  await comChave([a.grupoId], async () => {
    for (const alheio of [(await dadosDoGrupo(irmao.grupoId)).cnpj, (await dadosDoGrupo(b.grupoId)).cnpj]) {
      const r = await editar(a.grupoId, { nome: 'Nome que não grava', ativo: false, mpToken: tokenDeConta().token, cnpjs: [empresa(cnpjId)], cnpjNovo: cnpjNovo(formatarCpfCnpj(alheio)) })
      assert.deepEqual(r, recusaCom(FRASE_CNPJ_REPETIDO), alheio)
    }
  })

  assert.deepEqual(await fotos(), antes)
  assert.equal(await config(a.grupoId), undefined)
})

test('CNPJ que já é deste grupo, digitado com ou sem máscara: a frase da lista de CNPJs (não a de "CNPJ da loja"), e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const antes = await fotoDoGrupo(a.grupoId)
  const doGrupo = antes.cnpjs[0].cnpj as string

  await comChave([a.grupoId], async () => {
    for (const digitado of [doGrupo, formatarCpfCnpj(doGrupo)]) {
      assert.deepEqual(await editar(a.grupoId, { nome: 'Nome que não grava', cnpjNovo: cnpjNovo(digitado) }), recusaCom(FRASE_CNPJ_JA_NA_LISTA), digitado)
    }
  })

  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
})

test('pedido incompleto: o CNPJ novo sem um dos 6 campos, com campo que não é texto ou que nem é um objeto recusa o pedido inteiro; nulo ou ausente é "nada a criar"', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const antes = await fotoDoGrupo(a.grupoId)
  const completo = cnpjNovo()
  const pedidos: unknown[] = [
    ...Object.keys(completo).flatMap(campo => [undefined, null, 42, ['x']].map(ruim => ({ ...completo, [campo]: ruim }))),
    {}, 'texto', 42, [completo], true,
  ]

  await comChave([a.grupoId], async () => {
    for (const novo of pedidos) {
      assert.deepEqual(await editar(a.grupoId, { nome: 'Nome que não grava', cnpjNovo: novo }), recusaCom(FRASE_PEDIDO_INCOMPLETO), JSON.stringify(novo) ?? String(novo))
    }
    assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
    for (const nada of [undefined, null]) assert.deepEqual(await editar(a.grupoId, { cnpjNovo: nada }), SEM_AVISO)
  })

  assert.equal((await fotoDoGrupo(a.grupoId)).cnpjs.length, 1)
})

// #891: o grupo, o autor e o ativo do CNPJ novo saem do servidor, nunca de campos a mais.
test('pedido forjado: grupo, Conta, id e ativo dentro do CNPJ novo não valem; o CNPJ nasce no grupo do pedido, ativo, e a Conta B não muda', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const antesB = await fotoDoGrupo(b.grupoId)
  const numeroNovo = cnpjDeTeste()

  await comChave([a.grupoId], async () => {
    assert.deepEqual(await editar(a.grupoId, { cnpjNovo: cnpjNovo(numeroNovo, { grupoId: b.grupoId, contaId: b.contaId, id: randomUUID(), ativo: false }) }), SEM_AVISO)
  })

  assert.deepEqual(await execRows(sql`select grupo_id, ativo from cnpjs_grupo where cnpj = ${numeroNovo}`), [{ grupo_id: a.grupoId, ativo: true }])
  assert.deepEqual(await fotoDoGrupo(b.grupoId), antesB)
})

test('aux_adm, admin_socio e admin_rede da Conta B, e o admin_socio do próprio grupo, não criam CNPJ por aqui, mesmo com a chave ligada', async () => {
  const a = await conta('A')
  const b = await conta('B')
  const antes = await fotoDoGrupo(a.grupoId)
  chamadasMp = 0

  await comChave([a.grupoId], async () => {
    for (const [papel, quem] of [['aux_adm', b.auxId], ['admin_socio', b.auxId], ['admin_rede', b.auxId], ['admin_socio', a.auxId]]) {
      sessao = { id: quem, papel }
      assert.deepEqual(await editar(a.grupoId, { nome: 'Nome que não grava', cnpjNovo: cnpjNovo() }), recusaCom('Acesso restrito ao Admin Geral'), `${papel} ${quem === a.auxId ? 'da Conta A' : 'da Conta B'}`)
    }
  })

  assert.equal(chamadasMp, 0)
  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
})

// Grupo desativado e CNPJ novo no mesmo Salvar: a regra do grupo de 1 CNPJ vale para o grupo como estava ao entrar (a linha do 1º acompanha o `ativo`),
// e o CNPJ que nasce é ativo, sem herdar o do grupo. O número do grupo não muda.
test('grupo desativado no mesmo Salvar em que nasce o 2º CNPJ: a linha do 1º acompanha o grupo, a do novo nasce ativa e grupos.cnpj não muda', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)
  const { grupo: antes } = await fotoDoGrupo(a.grupoId)
  const numeroNovo = cnpjDeTeste()

  await comChave([a.grupoId], async () => {
    assert.deepEqual(await editar(a.grupoId, { ativo: false, cnpjs: [empresa(cnpjId)], cnpjNovo: cnpjNovo(numeroNovo) }), SEM_AVISO)
  })

  const { grupo, cnpjs } = await fotoDoGrupo(a.grupoId)
  assert.deepEqual(cnpjs.map(c => [c.cnpj, c.ativo]).sort(), [[antes.cnpj, false], [numeroNovo, true]].sort())
  assert.deepEqual(grupo, { ...antes, ativo: false, ...DADOS_NO_BANCO })
})

// Reativar o grupo reativa os CNPJs dele (Luis, 16/12): nenhuma tela desativa um CNPJ sozinho, então não há escolha da pessoa a preservar. Sem isto, o 1º CNPJ
// que ficou inativo ao desativar o grupo (regra do grupo de 1 CNPJ) some da tela de notas fiscais por CNPJ e só o banco o conserta.
const ativosDosCnpjs = async (grupoId: string) => (await execRows(sql`select ativo from cnpjs_grupo where grupo_id = ${grupoId}`)).map(c => c.ativo)

test('o grupo é desativado e o 2º CNPJ nasce no mesmo Salvar: reativar o grupo depois deixa os dois CNPJs ativos', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjId = await cnpjIdDoGrupo(db, a.grupoId)

  await comChave([a.grupoId], async () => {
    assert.deepEqual(await editar(a.grupoId, { ativo: false, cnpjs: [empresa(cnpjId)], cnpjNovo: cnpjNovo() }), SEM_AVISO)
  })
  assert.deepEqual((await ativosDosCnpjs(a.grupoId)).sort(), [false, true])

  assert.deepEqual(await editar(a.grupoId, { ativo: true }), SEM_AVISO)
  assert.deepEqual(await ativosDosCnpjs(a.grupoId), [true, true])
  assert.equal((await fotoDoGrupo(a.grupoId)).grupo.ativo, true)
})

test('o 2º CNPJ nasce num grupo que já estava inativo: reativar o grupo depois deixa os dois CNPJs ativos', async () => {
  const a = await conta('A')
  comoAdmin(a)
  assert.deepEqual(await editar(a.grupoId, { ativo: false }), SEM_AVISO)
  assert.deepEqual(await ativosDosCnpjs(a.grupoId), [false])

  await comChave([a.grupoId], async () => {
    assert.deepEqual(await editar(a.grupoId, { ativo: false, cnpjNovo: cnpjNovo() }), SEM_AVISO)
  })
  assert.deepEqual((await ativosDosCnpjs(a.grupoId)).sort(), [false, true])

  assert.deepEqual(await editar(a.grupoId, { ativo: true }), SEM_AVISO)
  assert.deepEqual(await ativosDosCnpjs(a.grupoId), [true, true])
})

// Guarda: já passa sem a correção. Só a volta de inativo para ativo reativa; um Salvar comum não liga a linha que está inativa por baixo da tela.
test('Salvar num grupo que já está ativo não liga o CNPJ que está inativo', async () => {
  const g = await contaComDoisCnpjs('Ativo')
  comoAdmin(g)
  await db.execute(sql`update cnpjs_grupo set ativo = false where id = ${g.cnpjBId}`)

  assert.deepEqual(await editar(g.grupoId, { ativo: true, cnpjs: [empresa(g.cnpjAId)] }), SEM_AVISO)
  const porId = Object.fromEntries((await execRows(sql`select id, ativo from cnpjs_grupo where grupo_id = ${g.grupoId}`)).map(c => [c.id, c.ativo]))
  assert.deepEqual(porId, { [g.cnpjAId]: true, [g.cnpjBId]: false })
})

// O `ativo` de antes é lido depois do lock do grupo: se outra gravação o ativou enquanto este pedido esperava, o grupo já estava ativo e nenhuma linha muda.
// Guarda: um `ativo` lido antes do lock reativaria o CNPJ. A outra sessão ativa só o grupo, e o CNPJ inativo é o que sobrou de antes.
test('reativar espera quem está mexendo no grupo: o grupo que a outra gravação já ativou não reativa os CNPJs', async () => {
  const g = await contaComDoisCnpjs('Espera')
  comoAdmin(g)
  await db.execute(sql`update grupos set ativo = false where id = ${g.grupoId}`)
  await db.execute(sql`update cnpjs_grupo set ativo = false where id = ${g.cnpjBId}`)
  const sessaoQueMexe = await sessaoQueSegura(url)
  try {
    await sessaoQueMexe.travar('select id from grupos where id = $1 for no key update', [g.grupoId])
    const nossa = editar(g.grupoId, { ativo: true, cnpjs: [empresa(g.cnpjAId)] }).then(r => r, (e: unknown) => e)
    await novoEsperando(sessaoQueMexe, [sessaoQueMexe.pid])
    await sessaoQueMexe.travar('update grupos set ativo = true where id = $1', [g.grupoId])
    await sessaoQueMexe.soltar()

    assert.deepEqual(await nossa, SEM_AVISO)
  } finally {
    await sessaoQueMexe.fim()
  }
  assert.equal((await fotoDoGrupo(g.grupoId)).grupo.ativo, true)
  const porId = Object.fromEntries((await execRows(sql`select id, ativo from cnpjs_grupo where grupo_id = ${g.grupoId}`)).map(c => [c.id, c.ativo]))
  assert.deepEqual(porId, { [g.cnpjAId]: true, [g.cnpjBId]: false })
})

test('editar com o CNPJ novo atualiza a lista de grupos e a de lojas', async () => {
  const a = await conta('A')
  comoAdmin(a)
  revalidados.length = 0
  await comChave([a.grupoId], async () => {
    assert.equal((await editar(a.grupoId, { cnpjNovo: cnpjNovo() })).ok, true)
  })
  assert.ok(['/admin/grupos', '/admin/lojas'].every(rota => revalidados.includes(rota)), `revalidou: ${revalidados.join(', ')}`)
})

// O titular do Mercado Pago é conferido contra os CNPJs que o grupo terá depois do Salvar: o CNPJ novo, cadastrado junto com o token da conta dele, não é "outro CNPJ".
test('Mercado Pago e CNPJ novo no mesmo Salvar: o titular que é o CNPJ novo não avisa; o de um CNPJ que não é do grupo continua avisando', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const doNovo = cnpjDeTeste()

  await comChave([a.grupoId], async () => {
    assert.deepEqual(await editar(a.grupoId, { mpToken: tokenDeConta({ documento: formatarCpfCnpj(doNovo) }).token, cnpjNovo: cnpjNovo(doNovo) }), SEM_AVISO)
    assert.equal((await config(a.grupoId)).titular_documento, doNovo)
    assert.deepEqual(
      await editar(a.grupoId, { mpToken: tokenDeConta({ documento: formatarCpfCnpj(cnpjDeTeste()) }).token, cnpjNovo: cnpjNovo() }),
      { ok: true, dados: { aviso: FRASES_MP.outroCnpj } },
    )
  })
})

// A corrida: as duas gravações passam pela linha do grupo, uma de cada vez; a 2ª já enxerga o CNPJ que a 1ª criou.
test('duas gravações ao mesmo tempo com o mesmo número no mesmo grupo: um CNPJ só, e a outra volta com a frase da lista, sem erro cru', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const numeroNovo = cnpjDeTeste()

  await comChave([a.grupoId], async () => {
    const respostas = await Promise.all([0, 1].map(() => editar(a.grupoId, { cnpjNovo: cnpjNovo(numeroNovo) })))
    assert.deepEqual(respostas.map(r => r.ok).sort(), [false, true])
    assert.deepEqual(respostas.find(r => !r.ok), recusaCom(FRASE_CNPJ_JA_NA_LISTA))
  })

  assert.equal((await execRows(sql`select id from cnpjs_grupo where cnpj = ${numeroNovo}`)).length, 1)
  assert.equal((await fotoDoGrupo(a.grupoId)).cnpjs.length, 2)
})

test('duas gravações ao mesmo tempo com o mesmo número em grupos diferentes: um CNPJ só, e a outra volta com a frase de outro grupo e não grava nada', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const numeroNovo = cnpjDeTeste()
  const antes = [await fotoDoGrupo(a.grupoId), await fotoDoGrupo(b.grupoId)]

  await comChave([a.grupoId, b.grupoId], async () => {
    const respostas = await Promise.all([a, b].map(g => editar(g.grupoId, { nome: 'Nome novo', cnpjNovo: cnpjNovo(numeroNovo) })))
    assert.deepEqual(respostas.map(r => r.ok).sort(), [false, true])
    assert.deepEqual(respostas.find(r => !r.ok), recusaCom(FRASE_CNPJ_REPETIDO))
  })

  const depois = [await fotoDoGrupo(a.grupoId), await fotoDoGrupo(b.grupoId)]
  assert.equal((await execRows(sql`select id from cnpjs_grupo where cnpj = ${numeroNovo}`)).length, 1)
  // O grupo que perdeu a corrida ficou como estava: nem o nome mudou.
  const quemPerdeu = depois.findIndex(f => f.grupo.nome !== 'Nome novo')
  assert.notEqual(quemPerdeu, -1)
  assert.deepEqual(depois[quemPerdeu], antes[quemPerdeu])
})

// A lista é o que a tela do Editar Grupo lê: os CNPJs de cada grupo (os 5 dados e as lojas que os usam, as inativas também) e se a chave vale.
test('lista de grupos: cada grupo leva os CNPJs com os 5 dados e os nomes das lojas que os usam, e diz se a chave de vários CNPJs vale para ele', async () => {
  const g = await contaComDoisCnpjs('Lista')
  comoAdmin(g)
  const lojaA = nomeDeTeste('MPCRED', g.nome, 'Loja')
  const lojaA2 = `Zeta ${lojaA}`
  await semearLoja(db, g.grupoId, lojaA2, g.cnpjAId)
  await execRows(sql`update lojas set ativa = false where nome = ${lojaA2}`)
  await semearCd(db, g.grupoId, `CD ${lojaA}`)
  const sem = await conta('Sem chave')
  try {
    await ligarLiberacao(db, CHAVE_GRUPO_VARIOS_CNPJS, 'escolhidos', [g.grupoId])
    const lista = await acoes.listarGruposAction()
    const doGrupo = lista.find(x => x.id === g.grupoId)!

    assert.equal(doGrupo.variosCnpjs, true)
    assert.deepEqual(doGrupo.cnpjs.find(c => c.id === g.cnpjAId), {
      id: g.cnpjAId, grupoId: g.grupoId, cnpj: g.cnpjA, razaoSocial: 'EMPRESA A', enderecoSede: 'Sede A', cidadeSede: 'Cidade A', comarcaForo: 'Comarca A', emailContador: null, lojas: [lojaA, lojaA2],
    })
    assert.deepEqual(doGrupo.cnpjs.find(c => c.id === g.cnpjBId)?.lojas, [nomeDeTeste('MPCRED', g.nome, 'Loja B')])
    assert.equal(doGrupo.cnpjs.length, 2)
    const doSem = lista.find(x => x.id === sem.grupoId)!
    assert.equal(doSem.variosCnpjs, false)
    assert.deepEqual(doSem.cnpjs.map(c => c.lojas), [[nomeDeTeste('MPCRED', sem.nome, 'Loja')]])
  } finally {
    await desligarLiberacao(db, CHAVE_GRUPO_VARIOS_CNPJS)
  }
})

// Guarda: a lista leva dado de todas as Contas, e só o admin_geral a lê.
test('lista de grupos: aux_adm, admin_socio e admin_rede são recusados', async () => {
  const a = await conta('A')
  for (const papel of ['aux_adm', 'admin_socio', 'admin_rede']) {
    sessao = { id: a.auxId, papel }
    assert.deepEqual(await valor(acoes.listarGruposAction()), { lancou: 'Acesso restrito ao Admin Geral' }, papel)
  }
})

// #633: o titular é o 2º CNPJ do grupo, e não o 1º: a lista não avisa. Antes, comparava com grupos.cnpj.
test('lista de grupos: titular do 2º CNPJ do grupo não avisa (#633)', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjB = cnpjDeTeste()
  const { token } = tokenDeConta({ documento: cnpjB })
  const r = await editar(a.grupoId, { mpToken: token })
  assert.equal(r.ok && r.dados.aviso, FRASES_MP.outroCnpj)
  // O 2º CNPJ entra depois, sem update em grupos: o espelho da 0227 regravaria as linhas.
  await execRows(sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${a.grupoId}, ${cnpjB})`)
  assert.equal((await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!.mpOutroCnpj, false)
})

test('titular de CNPJ de outra Conta avisa na lista de grupos (#633)', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const { token } = tokenDeConta({ documento: (await dadosDoGrupo(b.grupoId)).cnpj })
  const r = await editar(a.grupoId, { mpToken: token })
  assert.equal(r.ok && r.dados.aviso, FRASES_MP.outroCnpj)
  assert.equal((await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!.mpOutroCnpj, true)
})

// ─── Novo Grupo: o grupo, o CNPJ e a 1ª loja numa transação só (#632, PR5a) ───────────────────────────────────────────────
// Qualquer recusa (CNPJ inválido ou de outro grupo, Conta que não existe, loja incompleta) não deixa nada: nem a Conta nova, nem o grupo, nem a linha do CNPJ, nem a loja.

test('Novo Grupo grava o grupo, a linha do CNPJ com os 6 campos e a 1ª loja ligada a ela, numa Conta nova com o nome do grupo', async () => {
  comoAdmin(await conta('A'))
  const dados = novoGrupo({ sigla: 'nv' })
  const digitos = dados.cnpj
  // O CNPJ chega com máscara: só os dígitos ficam gravados.
  const r = await acoes.criarGrupoAction({ ...dados, cnpj: formatarCpfCnpj(digitos) })
  assert.deepEqual(r, { ok: true, dados: { geocodificado: true } })

  const [g] = await execRows(sql`select id, conta_id, ativo, sigla, cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador
    from grupos where nome = ${dados.nome}`)
  assert.deepEqual(await execRows(sql`select nome from contas where id = ${g.conta_id}`), [{ nome: dados.nome }])
  assert.deepEqual([g.ativo, g.sigla], [true, 'NV'])

  const campos = { cnpj: digitos, razao_social: 'EMPRESA NOVA LTDA', endereco_sede: 'Rua Nova, 10', cidade_sede: 'Cidade Nova', comarca_foro: 'Comarca Nova', email_contador: 'contador@teste.invalid' }
  const linhas = await execRows(sql`select id, cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador from cnpjs_grupo where grupo_id = ${g.id}`)
  assert.equal(linhas.length, 1)
  const { id: cnpjId, ...linha } = linhas[0]
  assert.deepEqual(linha, campos)
  // Enquanto o grupo tem 1 CNPJ, `grupos` leva os mesmos 6 campos: o código anterior e os leitores ainda não migrados leem dali.
  assert.deepEqual({ cnpj: g.cnpj, razao_social: g.razao_social, endereco_sede: g.endereco_sede, cidade_sede: g.cidade_sede, comarca_foro: g.comarca_foro, email_contador: g.email_contador }, campos)

  assert.deepEqual(await execRows(sql`select nome, cidade, endereco, tipo, ativa, cnpj_grupo_id from lojas where grupo_id = ${g.id}`),
    [{ nome: dados.loja.nome, cidade: 'Cidade Nova', endereco: 'Rua Nova, 10', tipo: 'loja', ativa: true, cnpj_grupo_id: cnpjId }])
})

test('grupo criado inativo: a linha do CNPJ nasce inativa também, e a loja fica ligada a ela', async () => {
  comoAdmin(await conta('A'))
  const dados = novoGrupo({ ativo: false })
  assert.equal((await acoes.criarGrupoAction(dados)).ok, true)
  const [g] = await execRows(sql`select id, ativo from grupos where nome = ${dados.nome}`)
  assert.equal(g.ativo, false)
  const linhas = await execRows(sql`select id, ativo from cnpjs_grupo where grupo_id = ${g.id}`)
  assert.deepEqual(linhas.map(l => l.ativo), [false])
  assert.deepEqual(await execRows(sql`select cnpj_grupo_id from lojas where grupo_id = ${g.id}`), [{ cnpj_grupo_id: linhas[0].id }])
})

test('Conta existente: o grupo nasce nela, com o CNPJ e a loja, e nenhuma Conta nova é criada', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const dados = novoGrupo({ contaId: a.contaId })
  assert.equal((await acoes.criarGrupoAction(dados)).ok, true)
  const resto = await doPedido(dados.nome)
  assert.deepEqual([resto.contas.length, resto.grupos.length, resto.lojas.length, resto.cnpjs.length], [0, 1, 1, 1])
  assert.deepEqual(await execRows(sql`select conta_id from grupos where nome = ${dados.nome}`), [{ conta_id: a.contaId }])
})

test('CEP da loja: localizado grava as coordenadas; não localizado grava o CEP sem elas e a tela é avisada; sem CEP não há aviso', async () => {
  comoAdmin(await conta('A'))
  const criarComCep = async (cep: string) => {
    const dados = novoGrupo()
    dados.loja.cep = cep
    const r = await acoes.criarGrupoAction(dados)
    const [loja] = await execRows(sql`select l.cep, l.latitude, l.longitude from lojas l join grupos g on g.id = l.grupo_id where g.nome = ${dados.nome}`)
    return { r, loja }
  }
  const achado = await criarComCep(CEP_ACHADO)
  assert.deepEqual(achado.r, { ok: true, dados: { geocodificado: true } })
  assert.deepEqual([achado.loja.cep, Number(achado.loja.latitude), Number(achado.loja.longitude)], [CEP_ACHADO, -22.43, -45.45])

  const perdido = await criarComCep(CEP_NAO_ACHADO)
  assert.deepEqual(perdido.r, { ok: true, dados: { geocodificado: false } })
  assert.deepEqual(perdido.loja, { cep: CEP_NAO_ACHADO, latitude: null, longitude: null })

  consultasDeCep = 0
  const sem = await criarComCep('')
  assert.deepEqual(sem.r, { ok: true, dados: { geocodificado: true } })
  assert.deepEqual(sem.loja, { cep: null, latitude: null, longitude: null })
  assert.equal(consultasDeCep, 0)
})

test('CNPJ com dígito errado: a frase volta, nada grava (nem a Conta nova) e o CEP da loja nem é consultado', async () => {
  comoAdmin(await conta('A'))
  const dados = novoGrupo({ cnpj: '12345678000199' })
  dados.loja.cep = CEP_ACHADO
  assert.deepEqual(await acoes.criarGrupoAction(dados), recusaCom(FRASE_CNPJ_INVALIDO))
  assert.deepEqual(await doPedido(dados.nome), NADA)
  assert.equal(consultasDeCep, 0)
})

test('loja incompleta (sem nome, cidade ou endereço): a frase volta e nada grava, nem a Conta nova', async () => {
  comoAdmin(await conta('A'))
  for (const campo of ['nome', 'cidade', 'endereco'] as const) {
    const dados = novoGrupo()
    dados.loja[campo] = '   '
    assert.deepEqual(await acoes.criarGrupoAction(dados), recusaCom(FRASE_LOJA_INCOMPLETA), campo)
    assert.deepEqual(await doPedido(dados.nome), NADA, campo)
  }
})

// A chave do mcp.ai é conferida antes da rede, como o CNPJ e a loja.
test('chave do mcp.ai sem https:// no Novo Grupo: a frase volta, nada grava (nem a Conta nova) e o CEP da loja nem é consultado', async () => {
  comoAdmin(await conta('A'))
  const dados = novoGrupo({ mcpaiEndpointUrl: 'http://x' })
  dados.loja.cep = CEP_ACHADO
  assert.deepEqual(await acoes.criarGrupoAction(dados), recusaCom('A chave do mcp.ai precisa ser a URL do endpoint, começando com https://'))
  assert.deepEqual(await doPedido(dados.nome), NADA)
  assert.equal(consultasDeCep, 0)
})

test('chave do mcp.ai https no Novo Grupo: a coluna não guarda a URL em claro e decifra para a URL colada', async () => {
  comoAdmin(await conta('A'))
  const chave = chaveDe('novo')
  const dados = novoGrupo({ mcpaiEndpointUrl: chave })
  assert.equal((await acoes.criarGrupoAction(dados)).ok, true)
  const [g] = await execRows(sql`select mcpai_endpoint_url as chave from grupos where nome = ${dados.nome}`)
  assert.equal(String(g.chave).includes(chave), false)
  assert.equal(decifrar(String(g.chave)).toString('utf8'), chave)
})

test('quem não é admin_geral não cria grupo, CNPJ nem loja: a recusa vem antes de tudo, nem o CEP é consultado', async () => {
  const a = await conta('A')
  const dados = novoGrupo()
  dados.loja.cep = CEP_ACHADO
  for (const papel of ['aux_adm', 'admin_socio', 'admin_rede']) {
    sessao = { id: a.auxId, papel }
    assert.deepEqual(await acoes.criarGrupoAction(dados), recusaCom('Acesso restrito ao Admin Geral'), papel)
  }
  assert.deepEqual(await doPedido(dados.nome), NADA)
  assert.equal(consultasDeCep, 0)
})

// #891: o servidor monta a loja campo a campo: o grupo, o tipo e o CNPJ dela saem dele, nunca do pedido.
test('pedido forjado: campos a mais (tipo, grupo, CNPJ e loja de outra Conta) não mudam o que o servidor grava', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const antesB = await fotoDoGrupo(b.grupoId)
  const lojasDeB = await execRows(sql`select id, nome, tipo, cnpj_grupo_id from lojas where grupo_id = ${b.grupoId} order by id`)
  const cnpjDoB = await cnpjIdDoGrupo(db, b.grupoId)
  const dados = novoGrupo()
  const extras = { tipo: 'cd', grupoId: b.grupoId, cnpjGrupoId: cnpjDoB, id: b.lojaId, ativa: false }
  assert.equal((await acoes.criarGrupoAction({ ...dados, ...extras, loja: { ...dados.loja, ...extras } } as NovoGrupo)).ok, true)

  const [g] = await execRows(sql`select id from grupos where nome = ${dados.nome}`)
  assert.notEqual(g.id, b.grupoId)
  const [linha] = await execRows(sql`select id from cnpjs_grupo where grupo_id = ${g.id}`)
  assert.deepEqual(await execRows(sql`select tipo, ativa, cnpj_grupo_id from lojas where grupo_id = ${g.id}`), [{ tipo: 'loja', ativa: true, cnpj_grupo_id: linha.id }])
  assert.deepEqual(await fotoDoGrupo(b.grupoId), antesB)
  assert.deepEqual(await execRows(sql`select id, nome, tipo, cnpj_grupo_id from lojas where grupo_id = ${b.grupoId} order by id`), lojasDeB)
})

test('duas criações ao mesmo tempo com o mesmo CNPJ: só uma grava; a outra volta com a frase e não deixa Conta, grupo, CNPJ nem loja', async () => {
  comoAdmin(await conta('A'))
  const cnpj = cnpjDeTeste()
  const pedidos = [novoGrupo({ cnpj }), novoGrupo({ cnpj })]
  const respostas = await Promise.all(pedidos.map(p => acoes.criarGrupoAction(p)))
  assert.deepEqual(respostas.map(r => r.ok).sort(), [false, true])
  const [feito, recusado] = respostas[0].ok ? [0, 1] : [1, 0]
  assert.deepEqual(respostas[recusado], recusaCom(FRASE_CNPJ_REPETIDO))
  assert.equal((await doPedido(pedidos[feito].nome)).grupos.length, 1)
  assert.deepEqual(await doPedido(pedidos[recusado].nome), NADA)
  assert.equal((await execRows(sql`select id from cnpjs_grupo where cnpj = ${cnpj}`)).length, 1)
})

// #1035: o Client Secret do Bling não volta para a tela (a lista leva só se existe). O Client ID não é segredo e segue visível. Em branco mantém,
// valor novo troca, "Remover" apaga o ID e o Secret juntos (sem o par o Bling não funciona). Valores fictícios.
const ID_BLING = 'cliente-bling-1035'
const SEGREDO_BLING = 'segredo-bling-ficticio-1035'
const colunaDoBling = async (grupoId: string) => (await execRows(sql`select bling_client_id as id, bling_client_secret as segredo from grupos where id = ${grupoId}`))[0] as { id: string | null; segredo: string | null }
// O Secret como o Bling o usa: aberto se a coluna guarda pacote (#1041), como está se ainda é texto puro antigo.
const credencialBling = async (grupoId: string) => { const c = await colunaDoBling(grupoId); return { id: c.id, segredo: lerSegredo(c.segredo) } }
const gravarBling = (grupoId: string, id: string | null = ID_BLING, segredo: string | null = SEGREDO_BLING) =>
  execRows(sql`update grupos set bling_client_id = ${id}, bling_client_secret = ${segredo} where id = ${grupoId}`)
const linhaDaLista = async (grupoId: string) => (await acoes.listarGruposAction()).find(g => g.id === grupoId)!

test('Bling: a lista leva o Client ID e se há Secret, e o Secret não aparece em nenhum grupo da lista', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  await gravarBling(a.grupoId)
  await gravarBling(b.grupoId, 'cliente-bling-1035-b', 'segredo-bling-ficticio-1035-b')

  const lista = await acoes.listarGruposAction()
  const linha = lista.find(g => g.id === a.grupoId)!
  assert.deepEqual([linha.blingClientId, linha.blingSecretConfigurado], [ID_BLING, true])
  assert.equal('blingClientSecret' in linha, false)
  const serializada = JSON.stringify(lista)
  assert.equal(serializada.includes(SEGREDO_BLING), false)
  assert.equal(serializada.includes('segredo-bling-ficticio-1035-b'), false)
})

test('Bling: grupo sem Secret, ou com Secret vazio, aparece como não configurado', async () => {
  const a = await conta('A')
  comoAdmin(a)
  assert.equal((await linhaDaLista(a.grupoId)).blingSecretConfigurado, false)
  await gravarBling(a.grupoId, ID_BLING, '')
  assert.equal((await linhaDaLista(a.grupoId)).blingSecretConfigurado, false)
})

test('Bling: Secret em branco, só com espaços ou ausente mantém o Secret salvo; o Client ID segue o pedido', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await gravarBling(a.grupoId)
  for (const extra of [{ blingClientSecret: '' }, { blingClientSecret: '   ' }, {}]) {
    assert.deepEqual(await editar(a.grupoId, { blingClientId: ID_BLING, ...extra }), SEM_AVISO)
    assert.deepEqual(await credencialBling(a.grupoId), { id: ID_BLING, segredo: SEGREDO_BLING }, JSON.stringify(extra))
  }
  assert.deepEqual(await editar(a.grupoId, { blingClientId: ' outro-cliente ', blingClientSecret: '' }), SEM_AVISO)
  assert.deepEqual(await credencialBling(a.grupoId), { id: 'outro-cliente', segredo: SEGREDO_BLING })
})

test('Bling: Secret em branco mantém o pacote cifrado salvo, sem regravar a coluna', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const pacote = cifrar(SEGREDO_BLING)
  await gravarBling(a.grupoId, ID_BLING, pacote)
  for (const extra of [{ blingClientSecret: '' }, { blingClientSecret: '   ' }, {}]) {
    assert.deepEqual(await editar(a.grupoId, { blingClientId: ID_BLING, ...extra }), SEM_AVISO)
    assert.deepEqual(await colunaDoBling(a.grupoId), { id: ID_BLING, segredo: pacote }, JSON.stringify(extra))
  }
})

test('Bling: Secret novo troca o salvo, aparado, e a coluna guarda o pacote cifrado, não o texto', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await gravarBling(a.grupoId)
  assert.deepEqual(await editar(a.grupoId, { blingClientId: ID_BLING, blingClientSecret: ' segredo-novo ' }), SEM_AVISO)
  assert.deepEqual(await credencialBling(a.grupoId), { id: ID_BLING, segredo: 'segredo-novo' })
  const coluna = String((await colunaDoBling(a.grupoId)).segredo)
  assert.equal(coluna.includes('segredo-novo'), false)
  assert.equal(pacoteCifrado(coluna), true)
  assert.equal((await linhaDaLista(a.grupoId)).blingSecretConfigurado, true)
})

test('Bling: Remover apaga o Client ID e o Secret juntos, mesmo com Secret novo no mesmo pedido, e a Conta deixa de usar o Bling', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  for (const extra of [{}, { blingClientSecret: 'segredo-novo' }, { blingClientSecret: '' }]) {
    await gravarBling(a.grupoId)
    await gravarBling(b.grupoId)
    assert.equal(await contaDoGrupoUsaBling(a.grupoId), true)
    assert.deepEqual(await editar(a.grupoId, { blingClientId: ID_BLING, blingRemover: true, ...extra }), SEM_AVISO)
    assert.deepEqual(await credencialBling(a.grupoId), { id: null, segredo: null }, JSON.stringify(extra))
    assert.equal(await contaDoGrupoUsaBling(a.grupoId), false)
    assert.equal((await linhaDaLista(a.grupoId)).blingSecretConfigurado, false)
    assert.deepEqual(await credencialBling(b.grupoId), { id: ID_BLING, segredo: SEGREDO_BLING }, 'o grupo da Conta B não muda')
  }
})

test('Bling: pedido forjado com Secret que não é texto volta como recusa, sem erro cru, e nada grava (nem o resto do pedido)', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await gravarBling(a.grupoId)
  const antes = await fotoDoGrupo(a.grupoId)
  for (const forjado of [123, true, null, {}, ['segredo-bling']]) {
    for (const extra of [{}, { blingRemover: true }]) {
      const r = await valor(editar(a.grupoId, { nome: 'Nome que não grava', blingClientId: ID_BLING, blingClientSecret: forjado, ...extra }))
      assert.deepEqual(r, recusaCom(FRASE_PEDIDO_INCOMPLETO), JSON.stringify([forjado, extra]))
    }
  }
  assert.deepEqual(await credencialBling(a.grupoId), { id: ID_BLING, segredo: SEGREDO_BLING })
  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
})

test('Bling: "remover" que não é verdadeiro de fato (texto, número) não apaga nada', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await gravarBling(a.grupoId)
  for (const forjado of ['true', 'sim', 1, {}, []]) {
    assert.deepEqual(await editar(a.grupoId, { blingClientId: ID_BLING, blingClientSecret: '', blingRemover: forjado }), SEM_AVISO)
    assert.deepEqual(await credencialBling(a.grupoId), { id: ID_BLING, segredo: SEGREDO_BLING }, JSON.stringify(forjado))
  }
})

test('Bling: recusa de outro campo (nome vazio) devolve a frase do servidor, e o Secret salvo e o novo do pedido não gravam', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await gravarBling(a.grupoId)
  assert.deepEqual(await editar(a.grupoId, { nome: '  ', blingClientId: ID_BLING, blingClientSecret: 'segredo-novo' }), recusaCom('Nome obrigatório'))
  assert.deepEqual(await editar(a.grupoId, { nome: '  ', blingClientId: ID_BLING, blingRemover: true }), recusaCom('Nome obrigatório'))
  assert.deepEqual(await credencialBling(a.grupoId), { id: ID_BLING, segredo: SEGREDO_BLING })
})

test('Bling: quem não é admin_geral não troca nem remove a credencial, e a lista é recusada', async () => {
  const a = await conta('A')
  const b = await conta('B')
  await gravarBling(a.grupoId)
  for (const [papel, usuario] of [['aux_adm', a.auxId], ['admin_socio', a.auxId], ['admin_rede', b.auxId]] as const) {
    sessao = { id: usuario, papel }
    for (const extra of [{ blingClientSecret: 'segredo-novo' }, { blingRemover: true }]) {
      assert.deepEqual(await editar(a.grupoId, { blingClientId: ID_BLING, ...extra }), recusaCom('Acesso restrito ao Admin Geral'), papel)
    }
    assert.deepEqual(await valor(acoes.listarGruposAction()), { lancou: 'Acesso restrito ao Admin Geral' }, papel)
  }
  assert.deepEqual(await credencialBling(a.grupoId), { id: ID_BLING, segredo: SEGREDO_BLING })
})

test('Bling: o Novo Grupo grava o Client ID e o Secret digitados, aparados, o Secret cifrado; em branco grava nulo; "remover" no pedido não muda nada', async () => {
  comoAdmin(await conta('A'))
  const comBling = novoGrupo({ blingClientId: ' cliente-novo ', blingClientSecret: ' segredo-do-novo ' })
  assert.equal((await acoes.criarGrupoAction({ ...comBling, blingRemover: true } as NovoGrupo)).ok, true)
  const [gravado] = await execRows(sql`select bling_client_id as id, bling_client_secret as segredo from grupos where nome = ${comBling.nome}`)
  assert.equal(gravado.id, 'cliente-novo')
  assert.equal(String(gravado.segredo).includes('segredo-do-novo'), false)
  assert.equal(pacoteCifrado(String(gravado.segredo)), true)
  assert.equal(lerSegredo(String(gravado.segredo)), 'segredo-do-novo')

  const semBling = novoGrupo({ blingClientId: '', blingClientSecret: '  ' })
  assert.equal((await acoes.criarGrupoAction(semBling)).ok, true)
  const [vazio] = await execRows(sql`select bling_client_id as id, bling_client_secret as segredo from grupos where nome = ${semBling.nome}`)
  assert.deepEqual(vazio, { id: null, segredo: null })
})

// Achado U2 do Unblocked (#1045): o Client ID e o Secret que chegam e não são texto não podem estourar com erro cru, nem no Editar nem no Novo Grupo.
const NAO_TEXTO = [123, true, null, {}, ['cliente-bling']]

test('Bling: Client ID forjado que não é texto volta como recusa no Editar, sem erro cru, e nada grava (nem o resto do pedido)', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await gravarBling(a.grupoId)
  const antes = await fotoDoGrupo(a.grupoId)
  for (const forjado of NAO_TEXTO) {
    for (const extra of [{}, { blingRemover: true }, { blingClientSecret: 'segredo-novo' }]) {
      const r = await valor(editar(a.grupoId, { nome: 'Nome que não grava', blingClientId: forjado, ...extra }))
      assert.deepEqual(r, recusaCom(FRASE_PEDIDO_INCOMPLETO), JSON.stringify([forjado, extra]))
    }
  }
  assert.deepEqual(await credencialBling(a.grupoId), { id: ID_BLING, segredo: SEGREDO_BLING })
  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
})

test('Bling: Client ID e Secret forjados no Novo Grupo voltam como recusa, sem erro cru, e nenhum grupo, conta, CNPJ ou loja nasce', async () => {
  comoAdmin(await conta('A'))
  for (const forjado of NAO_TEXTO) {
    for (const campo of [{ blingClientId: forjado }, { blingClientSecret: forjado }, { blingClientId: forjado, blingClientSecret: forjado }]) {
      const dados = novoGrupo(campo as Partial<NovoGrupo>)
      const r = await valor(acoes.criarGrupoAction(dados))
      assert.deepEqual(r, recusaCom(FRASE_PEDIDO_INCOMPLETO), JSON.stringify(campo))
      assert.deepEqual(await doPedido(dados.nome), NADA, JSON.stringify(campo))
    }
  }
})

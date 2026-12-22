// Teste de banco (#932): copiar os preços de uma loja para outras do grupo. Postgres descartável; mock só do login, dos cookies e do next/cache.
// Cada teste parte de preços iguais e confere o banco antes e depois: o que a cópia não deve tocar sai byte a byte como entrou.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearCd, semearContaBase, semearGrupo, semearLoja, semearUsuario } from '@/test/semear-conta'
import { CHAVE_COPIAR_PRECOS_LOJAS } from '@/lib/liberacao-gradual-lista'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { ate } from '@/test/corrida'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let sessao: Record<string, unknown> = {}
let grupoNoCookie: string | null = null
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', {
    namedExports: {
      cookies: async () => ({ get: (n: string) => (n === 'grupoAtivo' && grupoNoCookie ? { value: grupoNoCookie } : undefined) }),
      headers: async () => new Headers(),
    },
  }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let acoes: typeof import('./actions')
let travarPrecificacaoDaLoja: typeof import('@/lib/tabela-preco-padrao')['travarPrecificacaoDaLoja']
let soltarTrava: (() => Promise<void>) | undefined

const PREFIXO = 'CP932'
const s = { contaA: '', grupoA: '', contaB: '', grupoB: '', origem: '', d1: '', d2: '', d3: '', cd: '', fechada: '', lojaB: '', lojaB2: '', grupoA2: '', lojaA2: '', redeId: '' }
const NOMES = { origem: 'CP932 Origem', d1: 'CP932 D1', d2: 'CP932 D2', d3: 'CP932 D3' }
const NAO_ENCONTRADA = { ok: false as const, erro: 'Loja não encontrada' }
const SEM_PERMISSAO = { ok: false as const, erro: 'Sem permissão' }
const DESLIGADA = { ok: false as const, erro: MENSAGEM_LIBERACAO_DESLIGADA }

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  acoes = await import('./actions')
  ;({ travarPrecificacaoDaLoja } = await import('@/lib/tabela-preco-padrao'))
  soltarTrava = await travarChaveDeTeste()
  const a = await semearContaBase(db, { prefixo: PREFIXO, nome: 'A', cnpj: cnpjDeTeste() })
  const b = await semearContaBase(db, { prefixo: PREFIXO, nome: 'B', cnpj: cnpjDeTeste() })
  const [d1, d2, d3] = await Promise.all([NOMES.d1, NOMES.d2, NOMES.d3].map(nome => semearLoja(db, a.grupoId, nome)))
  await db.execute(sql`update lojas set nome = ${NOMES.origem} where id = ${a.lojaId}`)
  // Outro grupo da MESMA Conta A: o sócio opera o grupo A e não copia para a loja deste.
  const outroGrupo = await semearGrupo(db, a.contaId, { prefixo: PREFIXO, nome: 'A2', cnpj: cnpjDeTeste() })
  const cd = await semearCd(db, a.grupoId, 'CP932 CD')
  const fechada = await semearLoja(db, a.grupoId, 'CP932 Fechada')
  await db.execute(sql`update lojas set ativa = false where id = ${fechada}`)
  const lojaB2 = await semearLoja(db, b.grupoId, 'CP932 B2')
  const redeId = await semearUsuario(db, a, { papel: 'admin_rede', rotulo: 'rede', comGrupo: true, comConta: true })
  Object.assign(s, { contaA: a.contaId, grupoA: a.grupoId, contaB: b.contaId, grupoB: b.grupoId, origem: a.lojaId, d1, d2, d3, cd, fechada, lojaB: b.lojaId, lojaB2, grupoA2: outroGrupo.grupoId, lojaA2: outroGrupo.lojaId, redeId })
})

after(async () => {
  try {
    const grupos = sql.param([s.grupoA, s.grupoB, s.grupoA2].filter(Boolean))
    await db.execute(sql`delete from log_acoes where grupo_id = any(${grupos}::uuid[])`)
    await db.execute(sql`delete from grupos_liberados where usuario_id = ${s.redeId}`)
    await db.execute(sql`delete from usuarios where email like ${`%-${PREFIXO.toLowerCase()}-%`} or email like 'geral-cp932-%'`)
    await desligarLiberacao(db, CHAVE_COPIAR_PRECOS_LOJAS)
    await apagarContasSemeadas(db, { contaIds: [s.contaA, s.contaB].filter(Boolean), prefixo: PREFIXO })
  } finally {
    for (const m of mocks) m.restore()
    await soltarTrava?.()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

type Preco = { nome: string; valorMinimo: string; custo?: string | null; valor12x?: string | null; ativo?: boolean; imagemUrl?: string | null }
const semearPreco = (lojaId: string, p: Preco) => db.execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, custo, valor_12x, ativo, imagem_url)
  values (${lojaId}, ${p.nome}, ${p.valorMinimo}, ${p.custo ?? null}, ${p.valor12x ?? null}, ${p.ativo ?? true}, ${p.imagemUrl ?? null})`)

const M1: Preco = { nome: 'CP932 M1', valorMinimo: '7990.00', custo: '5000.00', valor12x: '9500.00', ativo: true, imagemUrl: 'https://img.teste/m1.png' }
const M2: Preco = { nome: 'CP932 M2', valorMinimo: '8490.00' }
const M3: Preco = { nome: 'CP932 M3', valorMinimo: '4990.00', custo: '3000.00', ativo: false }
const SO_NA_ORIGEM: Preco = { nome: 'CP932 MX', valorMinimo: '6000.00' }
const SO_NO_DESTINO: Preco = { nome: 'CP932 SOMENTE DESTINO', valorMinimo: '1500.00' }

/** O que a Precificação grava (nome e campos) numa loja, na ordem do nome; o `id` e o `criado_em` provam que a linha foi atualizada, não recriada. */
const fotografar = (...lojaIds: string[]) => execRows(sql`select loja_id, id, nome, valor_minimo, custo, valor_12x, ativo, imagem_url, criado_em
  from precificacao_loja where loja_id = any(${sql.param(lojaIds)}::uuid[]) order by loja_id, nome, id`)
type Fotografia = Awaited<ReturnType<typeof fotografar>>
const camposDe = (linhas: Fotografia, lojaId: string) =>
  linhas.filter(l => l.loja_id === lojaId).map(({ nome, valor_minimo, custo, valor_12x, ativo, imagem_url }) => ({ nome, valor_minimo, custo, valor_12x, ativo, imagem_url }))
const TODAS = () => [s.origem, s.d1, s.d2, s.d3, s.lojaB, s.lojaB2, s.lojaA2, s.cd, s.fechada]
const logsDoGrupoA = () => execRows(sql`select tipo, usuario_id, grupo_id, conta_id, detalhe from log_acoes where grupo_id = ${s.grupoA}`)

const chaveLigada = async () => (await execRows(sql`select 1 from liberacoes_gradual where chave = ${CHAVE_COPIAR_PRECOS_LOJAS}`)).length > 0

const sessaoDoSocio = () => ({ id: randomUUID(), papel: 'admin_socio', lojaId: null, gruposAcesso: [s.grupoA], contaId: s.contaA, grupoLiberado: null })

async function partir() {
  grupoNoCookie = null
  await db.execute(sql`delete from precificacao_loja where loja_id = any(${sql.param(TODAS())}::uuid[])`)
  await db.execute(sql`delete from log_acoes where grupo_id = any(${sql.param([s.grupoA, s.grupoB, s.grupoA2])}::uuid[])`)
  await semearPreco(s.origem, M1); await semearPreco(s.origem, M2); await semearPreco(s.origem, M3); await semearPreco(s.origem, SO_NA_ORIGEM)
  const velho = { valorMinimo: '1000.00', custo: '100.00', valor12x: '1200.00', ativo: true, imagemUrl: 'https://img.teste/velha.png' }
  for (const loja of [s.d1, s.d3]) {
    await semearPreco(loja, { ...velho, nome: M1.nome })
    await semearPreco(loja, { ...velho, nome: M2.nome, ativo: false })
    await semearPreco(loja, { ...velho, nome: M3.nome, custo: null, valor12x: null, imagemUrl: null })
    await semearPreco(loja, SO_NO_DESTINO)
  }
  // A D2 já tem o M2 igual ao da origem: não conta como mudança.
  await semearPreco(s.d2, { ...velho, nome: M1.nome }); await semearPreco(s.d2, M2); await semearPreco(s.d2, { ...velho, nome: M3.nome }); await semearPreco(s.d2, SO_NO_DESTINO)
  for (const loja of [s.lojaB, s.lojaB2, s.lojaA2, s.cd, s.fechada]) await semearPreco(loja, { ...velho, nome: M1.nome, valorMinimo: '222.00' })
  await ligarLiberacao(db, CHAVE_COPIAR_PRECOS_LOJAS, 'escolhidos', [s.grupoA])
  sessao = sessaoDoSocio()
}
beforeEach(partir)

const previa = (origem: unknown, destinos: unknown) => acoes.previaCopiaPrecosAction(origem, destinos)
const copiar = (origem: unknown, destinos: unknown) => acoes.copiarPrecosAction(origem, destinos)

/** A prévia e a cópia recusadas com a mesma frase, e nenhuma loja muda. */
async function recusada(origem: unknown, destinos: unknown, esperado: { ok: false; erro: string }, rotulo: string) {
  const antes = await fotografar(...TODAS())
  assert.deepEqual(await previa(origem, destinos), esperado, `prévia: ${rotulo}`)
  assert.deepEqual(await copiar(origem, destinos), esperado, `cópia: ${rotulo}`)
  assert.deepEqual(await fotografar(...TODAS()), antes, `nada muda: ${rotulo}`)
  assert.deepEqual(await logsDoGrupoA(), [], `sem log: ${rotulo}`)
}

const IGUAL_A_ORIGEM = [M1, M2, M3].map(p => ({ nome: p.nome, valor_minimo: p.valorMinimo, custo: p.custo ?? null, valor_12x: p.valor12x ?? null, ativo: p.ativo ?? true, imagem_url: p.imagemUrl ?? null }))
const DO_SO_DESTINO = { nome: SO_NO_DESTINO.nome, valor_minimo: '1500.00', custo: null, valor_12x: null, ativo: true, imagem_url: null }

test('copia os cinco campos dos modelos que as duas lojas têm, só nas lojas marcadas; o resto fica byte a byte como estava', async () => {
  const antes = await fotografar(...TODAS())
  const r = await copiar(s.origem, [s.d1, s.d2])
  assert.deepEqual(r, {
    ok: true,
    dados: {
      origem: NOMES.origem,
      repetidosNaOrigem: [],
      lojas: [
        { lojaId: s.d1, nome: NOMES.d1, mudam: 3, iguais: 0, ficamInativos: 1, fora: [SO_NA_ORIGEM.nome] },
        { lojaId: s.d2, nome: NOMES.d2, mudam: 2, iguais: 1, ficamInativos: 1, fora: [SO_NA_ORIGEM.nome] },
      ],
    },
  })
  const depois = await fotografar(...TODAS())
  for (const loja of [s.d1, s.d2]) {
    // O modelo só da loja de destino fica como está, e o só da origem não nasce lá.
    assert.deepEqual(camposDe(depois, loja), [...IGUAL_A_ORIGEM, DO_SO_DESTINO], NOMES.d1)
    assert.deepEqual(depois.filter(l => l.loja_id === loja).map(l => l.id), antes.filter(l => l.loja_id === loja).map(l => l.id), 'as linhas foram atualizadas, não recriadas')
  }
  // A loja não marcada (D3), a origem e as outras Contas e grupos ficam byte a byte.
  const intactas = TODAS().filter(id => ![s.d1, s.d2].includes(id))
  assert.deepEqual(await fotografar(...intactas), antes.filter(l => intactas.includes(l.loja_id as string)))
})

test('a prévia não grava e mostra o mesmo que a cópia grava', async () => {
  const antes = await fotografar(...TODAS())
  const p = await previa(s.origem, [s.d1, s.d2])
  assert.deepEqual(await fotografar(...TODAS()), antes)
  assert.deepEqual(await logsDoGrupoA(), [])
  assert.deepEqual(await copiar(s.origem, [s.d1, s.d2]), p)
})

test('modelo que só a origem tem fica de fora, avisado, e modelo que já está igual não conta como mudança', async () => {
  const r = await previa(s.origem, [s.d2])
  assert.equal(r.ok, true)
  const [d2] = r.ok ? r.dados.lojas : []
  assert.deepEqual({ mudam: d2.mudam, iguais: d2.iguais, fora: d2.fora }, { mudam: 2, iguais: 1, fora: [SO_NA_ORIGEM.nome] })
})

test('o nome casa sem olhar caixa nem espaços das pontas, e o nome da linha de destino não muda', async () => {
  await db.execute(sql`update precificacao_loja set nome = '  cp932 m1 ' where loja_id = ${s.d1} and nome = ${M1.nome}`)
  const r = await copiar(s.origem, [s.d1])
  assert.equal(r.ok && r.dados.lojas[0].mudam, 3)
  const d1 = camposDe(await fotografar(s.d1), s.d1)
  assert.deepEqual(d1.find(l => l.nome === '  cp932 m1 '), { ...IGUAL_A_ORIGEM[0], nome: '  cp932 m1 ' })
})

// O plano casa os nomes em JS (`trim` tira tab e NBSP), a gravação não pode casar de novo por outra regra: o que a prévia conta é o que grava.
test('nome com tab ou NBSP na ponta casa com o da origem, e cada mudança contada é gravada', async () => {
  const comTab = `${M1.nome}\t`
  const comNbsp = `\u00a0${M2.nome}`
  await db.execute(sql`update precificacao_loja set nome = ${comTab} where loja_id = ${s.d1} and nome = ${M1.nome}`)
  await db.execute(sql`update precificacao_loja set nome = ${comNbsp} where loja_id = ${s.d1} and nome = ${M2.nome}`)
  const r = await copiar(s.origem, [s.d1])
  assert.equal(r.ok && r.dados.lojas[0].mudam, 3)
  const d1 = camposDe(await fotografar(s.d1), s.d1)
  assert.deepEqual(d1.find(l => l.nome === comTab), { ...IGUAL_A_ORIGEM[0], nome: comTab })
  assert.deepEqual(d1.find(l => l.nome === comNbsp), { ...IGUAL_A_ORIGEM[1], nome: comNbsp })
  assert.deepEqual(d1.find(l => l.nome === M3.nome), IGUAL_A_ORIGEM[2])
})

test('nome repetido na origem não se copia (nenhuma das duas linhas vale) e é avisado; no destino, todas as linhas do nome recebem', async () => {
  await semearPreco(s.origem, { ...M1, valorMinimo: '9999.00' }) // 2ª linha do M1 na origem
  await semearPreco(s.d1, { ...M2, nome: M2.nome, valorMinimo: '55.00' }) // 2ª linha do M2 no destino
  const r = await copiar(s.origem, [s.d1])
  assert.deepEqual(r.ok && r.dados.repetidosNaOrigem, [M1.nome])
  const d1 = camposDe(await fotografar(s.d1), s.d1)
  assert.deepEqual(d1.filter(l => l.nome === M1.nome).map(l => l.valor_minimo), ['1000.00'], 'o M1 repetido na origem não mudou o destino')
  assert.deepEqual(d1.filter(l => l.nome === M2.nome).map(l => l.valor_minimo), ['8490.00', '8490.00'], 'as duas linhas do M2 no destino ficaram iguais à origem')
  assert.equal(r.ok && r.dados.lojas[0].mudam, 2, 'M2 e M3 (o M1 ficou de fora)')
})

test('pedido forjado: destino de outra Conta, de outro grupo, CD, desativado, inexistente ou lixo recusa tudo com a mesma frase, até o destino bom', async () => {
  const forjados: [string, unknown][] = [
    ['loja de outra Conta', s.lojaB], ['loja de outro grupo da Conta', s.lojaA2], ['CD', s.cd], ['loja desativada', s.fechada],
    ['id inexistente', randomUUID()], ['não é UUID', 'nao-e-uuid'], ['null', null], ['objeto', { id: s.d1 }], ['lista dentro da lista', [s.d1]],
  ]
  for (const [rotulo, ruim] of forjados) await recusada(s.origem, [s.d1, ruim], NAO_ENCONTRADA, rotulo)
  // 51 pedidos da mesma loja boa: sem o limite do pedido passariam (a repetida conta uma vez).
  await recusada(s.origem, Array.from({ length: 51 }, () => s.d1), NAO_ENCONTRADA, 'mais lojas que o limite')
  await recusada(s.origem, 'não é lista', NAO_ENCONTRADA, 'destinos que não são lista')
})
test('origem forjada (outra Conta, outro grupo, CD, desativada, inexistente, lixo) recebe a mesma frase e nada é copiado', async () => {
  for (const [rotulo, ruim] of [['outra Conta', s.lojaB], ['outro grupo', s.lojaA2], ['CD', s.cd], ['desativada', s.fechada], ['inexistente', randomUUID()], ['lixo', 'x'], ['null', null]] as [string, unknown][]) {
    await recusada(ruim, [s.d1], NAO_ENCONTRADA, rotulo)
  }
})

test('origem entre os destinos, nenhuma loja marcada e repetida na lista', async () => {
  await recusada(s.origem, [s.d1, s.origem], { ok: false, erro: 'A loja de origem não entra entre as de destino' }, 'origem entre os destinos')
  await recusada(s.origem, [], { ok: false, erro: 'Marque ao menos uma loja' }, 'lista vazia')
  const r = await copiar(s.origem, [s.d1, s.d1, s.d1])
  assert.deepEqual(r.ok && r.dados.lojas.map(l => l.lojaId), [s.d1], 'repetida conta uma vez')
})

test('só sócio e admin_geral copiam: os demais papéis recebem "Sem permissão", com a chave ligada ou não', async () => {
  for (const papel of ['aux_adm', 'vendedor', 'mecanico']) {
    for (const ligada of [true, false]) {
      if (ligada) await ligarLiberacao(db, CHAVE_COPIAR_PRECOS_LOJAS, 'escolhidos', [s.grupoA])
      else await desligarLiberacao(db, CHAVE_COPIAR_PRECOS_LOJAS)
      assert.equal(await chaveLigada(), ligada, `a chave está como o rótulo diz (${papel})`)
      sessao = { id: randomUUID(), papel, lojaId: s.origem, gruposAcesso: [], contaId: s.contaA, grupoLiberado: null }
      await recusada(s.origem, [s.d1], SEM_PERMISSAO, `${papel}, chave ${ligada ? 'ligada' : 'desligada'}`)
    }
  }
})

test('chave desligada: a prévia e a cópia recusam com a frase da liberação e nada grava; pedido forjado direto na action também', async () => {
  await desligarLiberacao(db, CHAVE_COPIAR_PRECOS_LOJAS)
  await recusada(s.origem, [s.d1, s.d2], DESLIGADA, 'chave desligada')
  // Origem e destino de outra Conta, com a chave desligada para o grupo do usuário: a frase é a da liberação, não a da loja.
  await recusada(s.lojaB, [s.lojaB2], DESLIGADA, 'forjado com a chave desligada')
})

test('chave ligada só para outro grupo não vale para este: a do grupo da loja de origem é que decide', async () => {
  await ligarLiberacao(db, CHAVE_COPIAR_PRECOS_LOJAS, 'escolhidos', [s.grupoB, s.grupoA2])
  await recusada(s.origem, [s.d1], DESLIGADA, 'ligada em outros grupos')
  await ligarLiberacao(db, CHAVE_COPIAR_PRECOS_LOJAS, 'todos')
  assert.equal((await copiar(s.origem, [s.d1])).ok, true, 'ligada para todos vale')
})

test('admin_geral copia no grupo que está operando, e a loja de outra Conta é "não encontrada"', async () => {
  sessao = { id: randomUUID(), papel: 'admin_geral', lojaId: null, gruposAcesso: [], contaId: null, grupoLiberado: null }
  grupoNoCookie = s.grupoA
  assert.equal((await copiar(s.origem, [s.d1])).ok, true)
  assert.deepEqual(camposDe(await fotografar(s.d1), s.d1), [...IGUAL_A_ORIGEM, DO_SO_DESTINO])
  const geral = sessao
  await partir() // preços e log como antes da cópia, para `recusada` provar que nada muda
  sessao = geral
  grupoNoCookie = s.grupoA
  await recusada(s.origem, [s.lojaB], NAO_ENCONTRADA, 'loja de outra Conta')
})

test('admin_rede no grupo liberado de outra Conta copia lá, e a loja da própria Conta é "não encontrada"; em grupo NÃO liberado, nada', async () => {
  await ligarLiberacao(db, CHAVE_COPIAR_PRECOS_LOJAS, 'escolhidos', [s.grupoA, s.grupoB])
  const { gruposLiberadosVivos, usuarioDaRede } = await import('@/lib/grupos-liberados')
  const sessaoDaRede = async () => {
    sessao = usuarioDaRede({ id: s.redeId, papel: 'admin_rede', lojaId: null, contaId: s.contaA, gruposAcesso: [s.grupoA], gruposAprovacao: [] as string[] }, await gruposLiberadosVivos(s.redeId), grupoNoCookie)
  }
  // A origem (lojaB) tem o M1 a 333, o destino (lojaB2) tem dois a 222 e a 1: nenhum igual ao que a cópia deve gravar.
  await db.execute(sql`update precificacao_loja set valor_minimo = '333.00' where loja_id = ${s.lojaB} and nome = ${M1.nome}`)
  await semearPreco(s.lojaB2, { ...M1, valorMinimo: '1.00' })
  const m1DaB2 = async () => (await fotografar(s.lojaB2)).filter(l => l.nome === M1.nome).map(l => l.valor_minimo).sort()
  assert.deepEqual(await m1DaB2(), ['1.00', '222.00'])
  grupoNoCookie = s.grupoB // o navegador aponta para o grupo da Conta B, que ninguém liberou ainda
  await sessaoDaRede()
  await recusada(s.lojaB, [s.lojaB2], NAO_ENCONTRADA, 'grupo não liberado')

  const [geral] = await execRows(sql`insert into usuarios (id, nome, email, papel) values (${randomUUID()}, 'geral cp932', ${`geral-cp932-${randomUUID()}@teste.invalid`}, 'admin_geral') returning id`)
  await db.execute(sql`insert into grupos_liberados (usuario_id, grupo_id, liberado_por) values (${s.redeId}, ${s.grupoB}, ${geral.id})`)
  await sessaoDaRede()
  const r = await copiar(s.lojaB, [s.lojaB2])
  assert.equal(r.ok, true)
  assert.deepEqual(await m1DaB2(), ['333.00', '333.00'], 'as duas linhas do M1 no destino receberam o preço da origem')
  assert.deepEqual(await copiar(s.lojaB, [s.d1]), NAO_ENCONTRADA, 'loja da própria Conta')
  assert.equal((await fotografar(s.d1)).find(l => l.nome === M1.nome)?.valor_minimo, '1000.00')
})

test('o log registra uma linha com a origem, as lojas e as contagens, sem preço, no grupo e na Conta do servidor; a prévia não registra', async () => {
  await previa(s.origem, [s.d1])
  assert.deepEqual(await logsDoGrupoA(), [])
  const logado = sessao.id as string
  await copiar(s.origem, [s.d1, s.d2])
  const [linha, ...resto] = await logsDoGrupoA()
  assert.equal(resto.length, 0)
  assert.deepEqual({ tipo: linha.tipo, usuario: linha.usuario_id, grupo: linha.grupo_id, conta: linha.conta_id }, { tipo: 'opcao_grupo_alterada', usuario: logado, grupo: s.grupoA, conta: s.contaA })
  assert.deepEqual(linha.detalhe, {
    opcao: 'precos_copiados', origemId: s.origem, origem: NOMES.origem,
    lojas: [{ lojaId: s.d1, nome: NOMES.d1, mudam: 3, iguais: 0, fora: 1 }, { lojaId: s.d2, nome: NOMES.d2, mudam: 2, iguais: 1, fora: 1 }],
  })
  assert.doesNotMatch(JSON.stringify(linha.detalhe), /7990|8490|4990/)
})

/** Outra sessão segura a trava de preços da loja, como quem grava preço dela faz até confirmar; `soltar` confirma, `fim` limpa (chame no finally). */
async function segurarTravaDePrecos(lojaId: string, enquantoSegura: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<void> = async () => {}) {
  let travou!: () => void
  const aTravaEstaComEla = new Promise<void>(r => { travou = r })
  let soltar!: () => void
  const podeSoltar = new Promise<void>(r => { soltar = r })
  let pid = 0
  const sessaoQueSegura = db.transaction(async tx => {
    await travarPrecificacaoDaLoja(tx, lojaId)
    pid = Number(((await tx.execute(sql`select pg_backend_pid() as pid`)) as unknown as { rows: { pid: number }[] }).rows[0].pid)
    await enquantoSegura(tx)
    travou()
    await podeSoltar
  })
  await aTravaEstaComEla
  return {
    /** Alguém já está esperando por ela. */
    async temQuemEspera(oQue: string) {
      await ate(async () => (await execRows(sql`select pid from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`)).length > 0, oQue)
    },
    async soltar() { soltar(); await sessaoQueSegura },
    async fim() { soltar(); await sessaoQueSegura.catch(() => {}) },
  }
}

// Quem salva (precificacao-modelos) ou importa preço da loja segura a trava `precificacao_loja:<id>` até confirmar. Aqui "outra gravação" faz o mesmo na origem
// e muda um preço dela. Prova: a sessão da cópia fica bloqueada por ela e, quando ela confirma, o preço novo vai para os destinos, também para o que ainda
// tinha o preço antigo da origem (que um plano feito antes da trava daria como "igual").
test('com outra gravação segurando a trava de preços da origem, a cópia espera e leva o preço que a outra gravou', async () => {
  const outra = await segurarTravaDePrecos(s.origem, tx => tx.execute(sql`update precificacao_loja set valor_minimo = '8888.00' where loja_id = ${s.origem} and nome = ${M2.nome}`).then(() => {}))
  let copia: ReturnType<typeof copiar> | undefined
  try {
    copia = copiar(s.origem, [s.d1, s.d2])
    await outra.temQuemEspera('a cópia esperar a trava da origem')
    const m2DaD2 = async () => camposDe(await fotografar(s.d2), s.d2).find(l => l.nome === M2.nome)?.valor_minimo
    assert.equal(await m2DaD2(), '8490.00', 'enquanto espera, nada foi gravado')
    assert.deepEqual(await logsDoGrupoA(), [])
    await outra.soltar()
    const r = await copia
    assert.equal(r.ok && r.dados.lojas.find(l => l.lojaId === s.d2)?.mudam, 3, 'o M2 da D2, que era igual ao antigo da origem, conta como mudança')
    assert.equal(await m2DaD2(), '8888.00')
    assert.deepEqual(camposDe(await fotografar(s.d1), s.d1).find(l => l.nome === M2.nome)?.valor_minimo, '8888.00')
  } finally {
    await outra.fim()
    await copia?.catch(() => {})
  }
})

// A cópia segura a trava das lojas até confirmar. Editar, ativar ou desativar e excluir um preço que já existe na origem ou num destino passa pela mesma trava:
// sem ela, a edição entra entre o plano e o `update` da cópia e deixa a loja com uma mistura do antes e do depois.
test('salvar, ativar ou desativar e excluir um preço que já existe espera a trava da loja (origem ou destino) e só então grava', async () => {
  for (const lojaId of [s.origem, s.d1]) {
    const doInicio = await fotografar(lojaId)
    const ids = Object.fromEntries(doInicio.map(l => [l.nome, l.id as string]))
    const m2Ativo = doInicio.find(l => l.nome === M2.nome)?.ativo
    const casos = [
      { quem: 'salvar', pedir: () => acoes.salvarPrecoAction(lojaId, { precId: ids[M1.nome], nome: M1.nome, valorMinimo: '9000.00' }),
        gravou: (l: Fotografia) => l.find(x => x.nome === M1.nome)?.valor_minimo === '9000.00' },
      { quem: 'alternar o ativo', pedir: () => acoes.toggleAtivoAction(lojaId, ids[M2.nome], !m2Ativo),
        gravou: (l: Fotografia) => l.find(x => x.nome === M2.nome)?.ativo === !m2Ativo },
      { quem: 'excluir', pedir: () => acoes.excluirModeloAction(lojaId, ids[M3.nome]),
        gravou: (l: Fotografia) => !l.some(x => x.nome === M3.nome) },
    ]
    for (const { quem, pedir, gravou } of casos) {
      const rotulo = `${quem} em ${lojaId === s.origem ? 'origem' : 'destino'}`
      const antes = await fotografar(lojaId)
      assert.equal(gravou(antes), false, `${rotulo}: ainda não gravado`)
      const copia = await segurarTravaDePrecos(lojaId)
      let pedido: ReturnType<typeof pedir> | undefined
      try {
        pedido = pedir()
        await copia.temQuemEspera(`${rotulo}: esperar a trava da loja`)
        assert.deepEqual(await fotografar(lojaId), antes, `${rotulo}: enquanto espera, nada gravou`)
        await copia.soltar()
        assert.equal((await pedido).ok, true, rotulo)
        assert.equal(gravou(await fotografar(lojaId)), true, `${rotulo}: gravou depois da trava`)
      } finally {
        await copia.fim()
        await pedido?.catch(() => {})
      }
    }
  }
})

test('tudo ou nada: se o insert no log falha (usuário que não é UUID), a cópia não deixa nenhum preço gravado', async () => {
  sessao = { ...sessaoDoSocio(), id: 'nao-e-uuid' }
  const antes = await fotografar(...TODAS())
  // Confere de onde veio o erro (o insert em log_acoes com UUID inválido, 22P02) e não outra falha.
  await assert.rejects(copiar(s.origem, [s.d1, s.d2]), (e: unknown) => {
    assert.match((e as Error).message, /insert into "log_acoes"/)
    assert.equal((e as { cause?: { code?: string } }).cause?.code, '22P02')
    return true
  })
  assert.deepEqual(await fotografar(...TODAS()), antes)
})

test('argumentos a mais no pedido (preço, grupo) são ignorados: o preço vem da origem lida no servidor', async () => {
  const comMais = acoes.copiarPrecosAction as (...a: unknown[]) => ReturnType<typeof acoes.copiarPrecosAction>
  assert.equal((await comMais(s.origem, [s.d1], { valorMinimo: '1.00', grupoId: s.grupoB, lojaId: s.lojaB })).ok, true)
  assert.deepEqual(camposDe(await fotografar(s.d1), s.d1), [...IGUAL_A_ORIGEM, DO_SO_DESTINO])
  assert.equal((await fotografar(s.lojaB)).find(l => l.nome === M1.nome)?.valor_minimo, '222.00')
})

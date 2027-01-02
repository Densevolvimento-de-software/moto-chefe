// Teste de banco da página /mensalidade por loja (#704, PR3), contra o Postgres descartável: o que cada um recebe (variante A do protótipo)
// e que quem trabalha numa loja não recebe nada de outra, nem nome nem valor, nem no HTML. Só a fronteira de fora é simulada (sessão, cookie
// do grupo ativo, o seletor de grupo e o "Sair"); a leitura, a regra de quem cai e o texto rodam de verdade. No grupo, a loja Centro é a
// que paga (tem a ficha) e a Bairro só tem cobrança. Datas relativas a um hoje fixo: a página lê o dia na hora de renderizar.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { addDias } from '@/lib/calendario'
import { hojeBrt } from '@/lib/data-venda'
import { apagarContasSemeadas, cnpjDeTeste, semearAdesao, semearCd, semearContaBase, semearGrupo, semearLoja, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const P = 'MEN704P'
let sessao: Record<string, unknown> = {}
let grupoNoCookie: string | undefined
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && grupoNoCookie ? { value: grupoNoCookie } : undefined) }) } }),
  mock.module('@/components/layout/group-selector', { namedExports: { GroupSelector: () => null } }),
  mock.module('@/app/(auth)/login/actions', { namedExports: { logoutAction: async () => {} } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let Pagina: typeof import('./page')['default']
let linkPagamentoAction: typeof import('./actions')['linkPagamentoAction']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

// Rede A: Grupo Norte (Loja Centro, que paga; Loja Bairro, só com cobrança; CD Norte) e Grupo Sul (Loja Única, que paga). Rede B: Grupo B.
let norte: Base
let sul: { grupoId: string; lojaId: string }
let redeB: Base
let lojaBairro = ''
let cdNorte = ''

const NOMES = { norte: 'Grupo Norte MEN704P', sul: 'Grupo Sul MEN704P', b: 'Grupo B MEN704P', centro: 'Loja Centro MEN704P', bairro: 'Loja Bairro MEN704P', unica: 'Loja Única MEN704P', cd: 'CD Norte MEN704P' }
const nomear = (tabela: 'grupos' | 'lojas', id: string, nome: string) => db.execute(sql`update ${sql.raw(tabela)} set nome = ${nome} where id = ${id}`)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ default: Pagina } = await import('./page'))
  ;({ linkPagamentoAction } = await import('./actions'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  norte = await semearContaBase(db, { prefixo: P, nome: 'Norte', cnpj: cnpjDeTeste() })
  lojaBairro = await semearLoja(db, norte.grupoId, 'Bairro')
  cdNorte = await semearCd(db, norte.grupoId, 'CD')
  sul = await semearGrupo(db, norte.contaId, { prefixo: P, nome: 'Sul', cnpj: cnpjDeTeste() })
  redeB = await semearContaBase(db, { prefixo: P, nome: 'B', cnpj: cnpjDeTeste() })
  for (const [tabela, id, nome] of [
    ['grupos', norte.grupoId, NOMES.norte], ['grupos', sul.grupoId, NOMES.sul], ['grupos', redeB.grupoId, NOMES.b],
    ['lojas', norte.lojaId, NOMES.centro], ['lojas', lojaBairro, NOMES.bairro], ['lojas', sul.lojaId, NOMES.unica], ['lojas', cdNorte, NOMES.cd],
  ] as const) await nomear(tabela, id, nome)
  await semearAdesao(db, norte, { lojaId: norte.lojaId })
  await semearAdesao(db, { prefixo: P, nome: 'Sul', grupoId: sul.grupoId }, { lojaId: sul.lojaId })
})

const gruposDaSemente = () => sql.param([norte.grupoId, sul.grupoId, redeB.grupoId])
after(async () => {
  try {
    await db.execute(sql`delete from mensalidades where grupo_id = any(${gruposDaSemente()}::uuid[])`)
    await db.execute(sql`delete from adesoes_mova where grupo_id = any(${gruposDaSemente()}::uuid[])`)
    await apagarContasSemeadas(db, { contaIds: [norte.contaId, redeB.contaId], prefixo: P })
  } finally {
    mock.timers.reset()
    for (const m of mocks) m.restore()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

// Segunda útil fixa: "vencida" depende do dia da semana em que o vencimento cai, e sem isto o teste mudaria conforme o dia do CI.
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-14T15:00:00Z') })
const hoje = hojeBrt()
/** Vencimento `n` dias antes de hoje: 6 é o 6º dia de atraso (bloqueia), 5 ainda não; negativo é a vencer. */
const venceuHa = (n: number) => addDias(hoje, -n)
type Cobranca = { grupo: string; loja: string; vencimento: string; tipo?: 'adesao' }
async function cobrancas(...itens: Cobranca[]) {
  await db.execute(sql`delete from mensalidades where grupo_id = any(${gruposDaSemente()}::uuid[])`)
  let n = 0
  for (const c of itens) {
    await db.execute(sql`insert into mensalidades (grupo_id, loja_id, tipo, competencia, valor, vencimento)
      values (${c.grupo}, ${c.loja}, ${c.tipo ?? 'mensalidade'}, ${c.tipo === 'adesao' ? null : `2026-${String(++n).padStart(2, '0')}`}, 499, ${c.vencimento})`)
  }
}
const doNorte = (loja: string, vencimento: string, tipo?: 'adesao'): Cobranca => ({ grupo: norte.grupoId, loja, vencimento, tipo })

const sessaoDe = (papel: string, lojaId: string | null, gruposAcesso: string[] = []) =>
  ({ id: randomUUID(), nome: papel, email: `${papel}@teste.invalid`, papel, papelReal: papel, lojaId, contaId: norte.contaId, gruposAcesso, gruposAprovacao: [], gruposLiberados: [], grupoLiberado: null })
const socio = () => sessaoDe('admin_socio', null, [norte.grupoId, sul.grupoId])
const adminRede = () => usuarioDaRede(sessaoDe('admin_rede', null, [norte.grupoId, sul.grupoId]), [], null)
const lotadoBairro = () => sessaoDe('aux_adm', lojaBairro)
const lotadoCentro = () => sessaoDe('vendedor', norte.lojaId)
const lotadoNoCd = () => sessaoDe('aux_adm', cdNorte)
const lotadoNaUnica = () => sessaoDe('aux_adm', sul.lojaId)

/** Devolve o HTML e o texto corrido (sem as tags): `tem` confere frases inteiras no texto; `nada` procura no HTML inteiro, atributos (`title`, `aria-label`, `data-*`) incluídos. */
async function abrir(usuario: Record<string, unknown>, grupoAtivo: string = norte.grupoId, status?: string) {
  sessao = usuario
  grupoNoCookie = grupoAtivo
  const html = renderToStaticMarkup(createElement('div', null, await Pagina({ searchParams: Promise.resolve({ status }) })))
  return { html, texto: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') }
}
const SUSPENSO_DA_LOJA = (loja: string) => `Acesso suspenso A mensalidade da loja ${loja} está vencida há mais de 5 dias. Os dados estão guardados e o acesso volta sozinho assim que o pagamento for confirmado.`
const SUSPENSO_DO_GRUPO = (grupo: string) => `Acesso suspenso A mensalidade de ${grupo} está vencida há mais de 5 dias. Os dados estão guardados e o acesso volta sozinho assim que o pagamento for confirmado.`
const AVISO_AO_LOTADO = 'Fale com o responsável da sua empresa para regularizar.'

function nada(pagina: { html: string }, ...proibidos: string[]) {
  for (const p of proibidos) assert.ok(!pagina.html.includes(p), `não devia ter "${p}": ${pagina.html}`)
}
function tem(pagina: { texto: string }, ...esperados: string[]) {
  for (const e of esperados) assert.ok(pagina.texto.includes(e), `faltou "${e}": ${pagina.texto}`)
}

test('(a) loja Bairro bloqueada: o lotado nela cai e recebe só o aviso da loja; o lotado na Centro e no CD não caem e não recebem nada da Bairro', async () => {
  await cobrancas(doNorte(lojaBairro, venceuHa(6)))
  const naBairro = await abrir(lotadoBairro())
  tem(naBairro, SUSPENSO_DA_LOJA(NOMES.bairro), AVISO_AO_LOTADO)
  nada(naBairro, 'Voltar ao sistema', 'Pagar', 'R$', 'Total em aberto', NOMES.centro, NOMES.norte)
  for (const lotado of [lotadoCentro(), lotadoNoCd()]) {
    const livre = await abrir(lotado)
    tem(livre, 'Mensalidade do MOVA Mensalidades em aberto dos grupos da sua empresa.', AVISO_AO_LOTADO, 'Voltar ao sistema')
    nada(livre, 'Acesso suspenso', 'Pagar', 'R$', NOMES.bairro, NOMES.centro)
  }
})

test('(a) loja Bairro bloqueada: o sócio e o admin_rede não caem, veem a loja na lista com o selo Bloqueada e podem voltar ao sistema', async () => {
  await cobrancas(doNorte(lojaBairro, venceuHa(6)))
  for (const usuario of [socio(), adminRede()]) {
    const pagina = await abrir(usuario)
    tem(pagina, 'Mensalidade do MOVA Mensalidades em aberto dos grupos da sua empresa.', NOMES.norte, '1 cobrança em aberto', NOMES.bairro, 'Bloqueada', 'Pagar', 'Voltar ao sistema')
    nada(pagina, 'Acesso suspenso', NOMES.centro)
  }
})

test('(b) as duas lojas bloqueadas: o sócio e o admin_rede caem, sem "Voltar ao sistema"; o lotado na Centro cai e não vê a Bairro', async () => {
  await cobrancas(doNorte(lojaBairro, venceuHa(6)), doNorte(norte.lojaId, venceuHa(9)))
  for (const usuario of [socio(), adminRede()]) {
    const pagina = await abrir(usuario)
    tem(pagina, `Acesso suspenso As mensalidades das lojas de ${NOMES.norte} estão vencidas há mais de 5 dias. Os dados estão guardados. Assim que o pagamento de uma das lojas for confirmado, o seu acesso volta; a loja que seguir em atraso continua bloqueada para quem trabalha nela.`,
      '2 cobranças em aberto', NOMES.bairro, NOMES.centro)
    assert.equal(pagina.texto.match(/Bloqueada/g)?.length, 2)
    nada(pagina, 'Voltar ao sistema')
  }
  const naCentro = await abrir(lotadoCentro())
  tem(naCentro, SUSPENSO_DA_LOJA(NOMES.centro), AVISO_AO_LOTADO)
  nada(naCentro, NOMES.bairro, 'Pagar', 'R$', 'Voltar ao sistema')
})

test('(c) sócio vindo da faixa: a Bairro vencida há 3 dias e a Única a vencer, cada uma no bloco do seu grupo, sem loja em dia', async () => {
  await cobrancas(doNorte(lojaBairro, venceuHa(3)), { grupo: sul.grupoId, loja: sul.lojaId, vencimento: venceuHa(-6) })
  const pagina = await abrir(socio())
  tem(pagina, 'Mensalidade do MOVA Mensalidades em aberto dos grupos da sua empresa.', `${NOMES.norte} 1 cobrança em aberto`, NOMES.bairro, 'Vencida',
    `${NOMES.sul} 1 cobrança em aberto`, NOMES.unica, 'Em aberto', 'Voltar ao sistema')
  assert.ok(pagina.texto.indexOf(NOMES.bairro) < pagina.texto.indexOf(NOMES.unica), 'o grupo com a cobrança mais antiga vem primeiro')
  nada(pagina, 'Em dia', NOMES.centro)
})

test('(d) adesão aberta da loja nova: o sócio segue, e o lotado nela cai e recebe o aviso da adesão, sem valor; o lotado na Centro não a vê', async () => {
  await cobrancas(doNorte(lojaBairro, hoje, 'adesao'))
  const acesso = `O acesso da loja ${NOMES.bairro} é liberado assim que o pagamento da adesão for confirmado.`
  const doSocio = await abrir(socio())
  tem(doSocio, `Adesão ao MOVA ${acesso}`, NOMES.bairro, 'Adesão', 'Pagar', 'Voltar ao sistema')
  nada(doSocio, 'Acesso suspenso')
  const naBairro = await abrir(lotadoBairro())
  tem(naBairro, `Adesão ao MOVA ${acesso}`, `O acesso ao MOVA da loja ${NOMES.bairro} é liberado depois que o responsável pagar a adesão.`)
  nada(naBairro, 'Pagar', 'R$', 'Voltar ao sistema', NOMES.centro)
  const naCentro = await abrir(lotadoCentro())
  tem(naCentro, 'Mensalidade do MOVA', AVISO_AO_LOTADO, 'Voltar ao sistema')
  nada(naCentro, 'Adesão', NOMES.bairro, 'R$')
})

test('(d) grupo de uma loja só com a adesão aberta, o cliente novo: a frase de hoje, com o grupo, para o sócio e para o lotado, e ninguém volta ao sistema', async () => {
  await cobrancas({ grupo: sul.grupoId, loja: sul.lojaId, vencimento: hoje, tipo: 'adesao' })
  const acesso = `Adesão ao MOVA O acesso de ${NOMES.sul} é liberado assim que o pagamento da adesão for confirmado.`
  const doSocio = await abrir(socio(), sul.grupoId)
  tem(doSocio, acesso, NOMES.unica, 'Adesão', 'Pagar')
  nada(doSocio, 'Voltar ao sistema', 'Acesso suspenso')
  const naUnica = await abrir(lotadoNaUnica(), sul.grupoId)
  tem(naUnica, acesso, `O acesso ao MOVA de ${NOMES.sul} é liberado depois que o responsável pagar a adesão.`)
  nada(naUnica, 'Pagar', 'R$', 'Voltar ao sistema')
})

test('adesão aberta em outro grupo da Rede: o topo segue o do grupo ativo, e a adesão aparece na lista, no bloco do outro grupo', async () => {
  await cobrancas({ grupo: sul.grupoId, loja: sul.lojaId, vencimento: hoje, tipo: 'adesao' })
  const pagina = await abrir(socio(), norte.grupoId)
  tem(pagina, 'Mensalidade do MOVA Mensalidades em aberto dos grupos da sua empresa.', `${NOMES.sul} 1 cobrança em aberto`, NOMES.unica, 'Adesão', 'Voltar ao sistema')
  nada(pagina, 'Adesão ao MOVA')
})

test('(e) grupo de uma loja só bloqueado: a frase de hoje, com o grupo, para o sócio (sem "Voltar ao sistema") e para o lotado', async () => {
  await cobrancas({ grupo: sul.grupoId, loja: sul.lojaId, vencimento: venceuHa(6) })
  const doSocio = await abrir(socio(), sul.grupoId)
  tem(doSocio, SUSPENSO_DO_GRUPO(NOMES.sul), NOMES.unica, 'Bloqueada', 'Pagar')
  nada(doSocio, 'Voltar ao sistema')
  const naUnica = await abrir(lotadoNaUnica(), sul.grupoId)
  tem(naUnica, SUSPENSO_DO_GRUPO(NOMES.sul), AVISO_AO_LOTADO)
  nada(naUnica, 'Pagar', 'R$', 'Voltar ao sistema')
})

test('no 5º dia ninguém cai: o lotado vê o aviso comum e o sócio, a loja vencida', async () => {
  await cobrancas(doNorte(lojaBairro, venceuHa(5)))
  const naBairro = await abrir(lotadoBairro())
  tem(naBairro, 'Mensalidade do MOVA', AVISO_AO_LOTADO, 'Voltar ao sistema')
  nada(naBairro, 'Acesso suspenso', 'R$')
  const doSocio = await abrir(socio())
  tem(doSocio, NOMES.bairro, 'Vencida', 'Voltar ao sistema')
  nada(doSocio, 'Bloqueada', 'Acesso suspenso')
})

const NOME_NO_MP = 'em nome de INFINITY FIT - BIKE FIT SYSTEM'
const NAO_PAGUE_DE_NOVO = 'Não pague de novo.'

test('avisos do pagamento: o nome no Mercado Pago aparece a quem paga; o "não pague de novo", só na volta com pagamento (#1097)', async () => {
  await cobrancas(doNorte(norte.lojaId, venceuHa(-3)))
  for (const status of ['approved', 'pending', 'in_process']) {
    const { texto } = await abrir(socio(), norte.grupoId, status)
    assert.ok(texto.includes(NOME_NO_MP) && texto.includes(NAO_PAGUE_DE_NOVO), `${status}: ${texto}`)
  }
  for (const status of [undefined, 'null', 'rejected']) {
    const { texto } = await abrir(socio(), norte.grupoId, status)
    assert.ok(texto.includes(NOME_NO_MP) && !texto.includes(NAO_PAGUE_DE_NOVO), `${status}: ${texto}`)
  }
  nada(await abrir(lotadoCentro(), norte.grupoId, 'approved'), NOME_NO_MP, NAO_PAGUE_DE_NOVO)
})

test('avisos do pagamento: sem cobrança em aberto, a volta não mostra nenhum dos dois', async () => {
  await cobrancas()
  nada(await abrir(socio(), norte.grupoId, 'approved'), NOME_NO_MP, NAO_PAGUE_DE_NOVO)
})

test('Rede B: o sócio de B com o cookie do Grupo Norte forjado não vê cobrança da Rede A nem paga a cobrança dela pelo id', async () => {
  await cobrancas(doNorte(lojaBairro, venceuHa(6)), doNorte(norte.lojaId, venceuHa(9)))
  const [daBairro] = ((await db.execute(sql`select id from mensalidades where loja_id = ${lojaBairro}`)) as unknown as { rows: { id: string }[] }).rows
  const socioB = { ...sessaoDe('admin_socio', null, [redeB.grupoId]), contaId: redeB.contaId }
  const pagina = await abrir(socioB, norte.grupoId)
  assert.equal(pagina.texto.includes('Nenhuma mensalidade em aberto.'), true, pagina.texto)
  nada(pagina, NOMES.norte, NOMES.bairro, NOMES.centro, 'Acesso suspenso')
  const lotadoDeB = { ...sessaoDe('aux_adm', redeB.lojaId), contaId: redeB.contaId }
  const lotadoB = await abrir(lotadoDeB, norte.grupoId)
  tem(lotadoB, AVISO_AO_LOTADO)
  nada(lotadoB, NOMES.norte, NOMES.bairro, NOMES.centro, 'R$')
  sessao = socioB
  grupoNoCookie = norte.grupoId
  assert.deepEqual(await linkPagamentoAction(daBairro.id), { ok: false, erro: 'Mensalidade não encontrada ou já paga' })
})

// Teste de banco do botão "Copiar para outras lojas" da Precificação (#932): só para quem vê o seletor de loja (admin, grupo com 2 lojas ou
// mais) e só com a chave copiar_precos_lojas ligada para o grupo da loja do seletor. Com a chave desligada a página é a de hoje. Fronteira
// simulada como no page.db.test.tsx: a sessão e os cookies; a chave por grupo, a lista de lojas e o papel rodam de verdade.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, semearCd, semearLoja } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { CHAVE_COPIAR_PRECOS_LOJAS as CHAVE } from '@/lib/liberacao-gradual-lista'

const pagina = paginaPorConta('PG932')
let Pagina: typeof import('./page')['default']
before(async () => { ({ default: Pagina } = await import('./page')) })

const BOTAO = 'Copiar para outras lojas'
const abrir = (base: Parameters<typeof pagina.renderizarComo>[1], papel: 'admin_socio' | 'admin_geral', loja?: string) =>
  pagina.renderizarComo(() => Pagina({ searchParams: Promise.resolve({ loja }) }), base, papel, `${papel}-${randomUUID().slice(0, 6)}`)

async function comGrupoDeDuasLojas() {
  const base = await pagina.conta(randomUUID().slice(0, 8), cnpjDeTeste())
  const segunda = await semearLoja(pagina.db(), base.grupoId, `PG932 Segunda ${randomUUID().slice(0, 6)}`)
  return { base, segunda }
}

// A trava segura cada teste e é solta antes do `after` do paginaPorConta: o pool só fecha quando não há cliente emprestado.
async function comChave(ligadaPara: string[] | 'todos' | null, corpo: () => Promise<void>) {
  const soltar = await travarChaveDeTeste()
  try {
    if (ligadaPara === null) await desligarLiberacao(pagina.db(), CHAVE)
    else await ligarLiberacao(pagina.db(), CHAVE, ligadaPara === 'todos' ? 'todos' : 'escolhidos', ligadaPara === 'todos' ? [] : ligadaPara)
    await corpo()
  } finally {
    await desligarLiberacao(pagina.db(), CHAVE)
    await soltar()
  }
}

test('chave ligada para o grupo: o sócio de um grupo com 2 lojas vê o botão, e o admin_geral que opera o grupo também', async () => {
  const { base } = await comGrupoDeDuasLojas()
  await comChave([base.grupoId], async () => {
    assert.ok((await abrir(base, 'admin_socio')).includes(BOTAO))
    assert.ok((await abrir(base, 'admin_geral')).includes(BOTAO))
  })
})

test('chave desligada: a página é a de hoje, sem o botão', async () => {
  const { base } = await comGrupoDeDuasLojas()
  await comChave(null, async () => assert.ok(!(await abrir(base, 'admin_socio')).includes(BOTAO)))
})

test('chave ligada só para outro grupo não mostra o botão neste', async () => {
  const { base } = await comGrupoDeDuasLojas()
  const outro = await comGrupoDeDuasLojas()
  await comChave([outro.base.grupoId], async () => {
    assert.ok(!(await abrir(base, 'admin_socio')).includes(BOTAO))
    assert.ok((await abrir(outro.base, 'admin_socio')).includes(BOTAO), 'o grupo marcado vê')
  })
})

test('grupo com uma loja ativa não tem para onde copiar: sem botão, mesmo com a chave ligada para todos; o CD e a loja desativada não contam', async () => {
  const base = await pagina.conta(randomUUID().slice(0, 8), cnpjDeTeste())
  await comChave('todos', async () => {
    assert.ok(!(await abrir(base, 'admin_socio')).includes(BOTAO))
    await semearCd(pagina.db(), base.grupoId, 'PG932 CD')
    const fechada = await semearLoja(pagina.db(), base.grupoId, 'PG932 Fechada')
    await pagina.db().execute(sql`update lojas set ativa = false where id = ${fechada}`)
    assert.ok(!(await abrir(base, 'admin_socio')).includes(BOTAO))
    await semearLoja(pagina.db(), base.grupoId, 'PG932 Aberta')
    assert.ok((await abrir(base, 'admin_socio')).includes(BOTAO))
  })
})

test('quem não é admin não vê o botão, mesmo com a chave ligada: a página abre na loja do cadastro, sem seletor', async () => {
  const { base } = await comGrupoDeDuasLojas()
  await comChave('todos', async () => {
    const html = await pagina.renderizarComo(() => Pagina({ searchParams: Promise.resolve({}) }), base, 'vendedor', 'vendedor', ['admin_socio'])
    assert.ok(!html.includes(BOTAO))
  })
})

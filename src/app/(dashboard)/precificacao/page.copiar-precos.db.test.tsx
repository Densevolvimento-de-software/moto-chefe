// Teste de banco do botão "Copiar para outras lojas" da Precificação (#932): só para quem vê o seletor de loja (admin, grupo com 2 lojas ou
// mais) e só com a chave copiar_precos_lojas ligada para o grupo da loja do seletor. Com a chave desligada a página é a de hoje. Fronteira
// simulada como no page.db.test.tsx: a sessão e os cookies; a chave por grupo, a lista de lojas e o papel rodam de verdade. O botão é um
// stub que escreve a origem e os destinos que a página lhe entrega.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement } from 'react'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, semearCd, semearGrupo, semearLoja } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { CHAVE_COPIAR_PRECOS_LOJAS as CHAVE } from '@/lib/liberacao-gradual-lista'

const pagina = paginaPorConta('PG932')
const stub = mock.module('./components/copiar-precos-dialog', { namedExports: {
  CopiarPrecos: (props: { origem: { id: string }; destinos: { id: string }[] }) =>
    createElement('output', { 'data-origem': props.origem.id, 'data-destinos': props.destinos.map(d => d.id).join(',') }),
} })
after(() => stub.restore())

let Pagina: typeof import('./page')['default']
before(async () => { ({ default: Pagina } = await import('./page')) })

type Papel = 'admin_socio' | 'admin_geral' | 'vendedor'
async function abrir(base: Parameters<typeof pagina.renderizarComo>[1], papel: Papel = 'admin_socio', extras: string[] = []) {
  const html = await pagina.renderizarComo(() => Pagina({ searchParams: Promise.resolve({}) }), base, papel, `${papel}-${randomUUID().slice(0, 6)}`, extras)
  // `undefined`: a página não montou o botão. Lista vazia nunca chega ao stub (o cliente só desenha com destino).
  const origem = /data-origem="([^"]*)"/.exec(html)?.[1]
  return origem === undefined ? undefined : { origem, destinos: (/data-destinos="([^"]*)"/.exec(html)?.[1] ?? '').split(',').filter(Boolean) }
}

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

test('chave ligada para o grupo: o sócio vê o botão com a loja da tela como origem e as outras lojas ativas como destino; o admin_geral que opera o grupo também', async () => {
  const { base, segunda } = await comGrupoDeDuasLojas()
  // Ficam fora da lista de destinos: o CD, a loja desativada e a loja de outro grupo da mesma Conta.
  await semearCd(pagina.db(), base.grupoId, 'PG932 CD')
  const fechada = await semearLoja(pagina.db(), base.grupoId, 'PG932 Fechada')
  await pagina.db().execute(sql`update lojas set ativa = false where id = ${fechada}`)
  await semearGrupo(pagina.db(), base.contaId, { prefixo: 'PG932', nome: `Outro ${randomUUID().slice(0, 6)}`, cnpj: cnpjDeTeste() })
  await comChave([base.grupoId], async () => {
    for (const papel of ['admin_socio', 'admin_geral'] as const) {
      assert.deepEqual(await abrir(base, papel), { origem: base.lojaId, destinos: [segunda] }, papel)
    }
  })
})

test('chave desligada: a página é a de hoje, sem o botão', async () => {
  const { base } = await comGrupoDeDuasLojas()
  await comChave(null, async () => assert.equal(await abrir(base), undefined))
})

test('chave ligada só para outro grupo não mostra o botão neste', async () => {
  const { base } = await comGrupoDeDuasLojas()
  const outro = await comGrupoDeDuasLojas()
  await comChave([outro.base.grupoId], async () => {
    assert.equal(await abrir(base), undefined)
    assert.deepEqual(await abrir(outro.base), { origem: outro.base.lojaId, destinos: [outro.segunda] }, 'o grupo marcado vê')
  })
})

test('grupo com uma loja ativa não tem para onde copiar: sem botão, mesmo com a chave ligada para todos; o CD e a loja desativada não contam', async () => {
  const base = await pagina.conta(randomUUID().slice(0, 8), cnpjDeTeste())
  await comChave('todos', async () => {
    assert.equal(await abrir(base), undefined)
    await semearCd(pagina.db(), base.grupoId, 'PG932 CD')
    const fechada = await semearLoja(pagina.db(), base.grupoId, 'PG932 Fechada')
    await pagina.db().execute(sql`update lojas set ativa = false where id = ${fechada}`)
    assert.equal(await abrir(base), undefined)
    const aberta = await semearLoja(pagina.db(), base.grupoId, 'PG932 Aberta')
    assert.deepEqual(await abrir(base), { origem: base.lojaId, destinos: [aberta] })
  })
})

test('quem não é admin não vê o botão, mesmo com a chave ligada: a página abre na loja do cadastro, sem seletor', async () => {
  const { base } = await comGrupoDeDuasLojas()
  await comChave('todos', async () => assert.equal(await abrir(base, 'vendedor', ['admin_socio']), undefined))
})

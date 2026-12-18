// Teste de banco do botão "Open Finance" da página /admin/grupos (#634, PR3a-2 B): só nos grupos em que a chave open_finance_por_conta vale.
// Com a chave desligada a lista é a de hoje (o page.db.test.tsx segue valendo sem mudança). Fronteira simulada como lá: a sessão e os
// botões de cliente; a chave por grupo, a lista e o papel rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, semearGrupo } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const PREFIXO = 'OFBTN'
const CHAVE = 'open_finance_por_conta'
const pagina = paginaPorConta(PREFIXO)
const stubs = [
  mock.module('./components/grupo-dialog', { namedExports: {
    NovoGrupoButton: () => createElement('output', { id: 'novo' }),
    EditarGrupoButton: (props: { grupo: { id: string } }) => createElement('output', { 'data-editar': props.grupo.id }),
  } }),
  mock.module('./components/mover-grupo-dialog', { namedExports: { MoverGrupoButton: () => null } }),
  mock.module('./components/transferencia-contas', { namedExports: { TransferenciaContas: () => null } }),
]
after(() => { for (const m of stubs) m.restore() })

let Pagina: typeof import('./page')['default']
before(async () => { ({ default: Pagina } = await import('./page')) })
const semGuard = async () => ((await Pagina()) as ReactElement<{ children: ReactNode }>).props.children

const colunas = (html: string) => [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map(m => m[1])
const linkDe = (grupoId: string) => `href="/admin/grupos/${grupoId}/open-finance"`
// O cartão do celular (<li>) e a linha da tabela (<tr>) do grupo, achados pelo botão de editar que o stub escreve.
const cartao = (html: string, grupoId: string) => [...html.matchAll(/<li[ >].*?<\/li>/g)].map(m => m[0]).find(li => li.includes(`data-editar="${grupoId}"`))!
const linha = (html: string, grupoId: string) => [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(m => m[1]).find(tr => tr.includes(`data-editar="${grupoId}"`))!

async function cenario() {
  const a1 = await pagina.conta(randomUUID().slice(0, 8), cnpjDeTeste())
  const a2 = await semearGrupo(pagina.db(), a1.contaId, { prefixo: PREFIXO, nome: `A2 ${randomUUID().slice(0, 8)}`, cnpj: cnpjDeTeste() })
  return { a1, a2 }
}
const comoAdminGeral = (c: Awaited<ReturnType<typeof cenario>>) => pagina.renderizarComo(semGuard, c.a1, 'admin_geral', 'geral')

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

test('com a chave ligada só para um grupo, o botão Open Finance aparece no cartão e na linha dele, com o link da página, e não nos outros', async () => {
  const c = await cenario()
  await comChave([c.a1.grupoId], async () => {
    const html = await comoAdminGeral(c)

    for (const parte of [cartao(html, c.a1.grupoId), linha(html, c.a1.grupoId)]) {
      assert.match(parte, new RegExp(`<a [^>]*${linkDe(c.a1.grupoId)}[^>]*>Open Finance</a>`))
    }
    for (const parte of [cartao(html, c.a2.grupoId), linha(html, c.a2.grupoId)]) assert.doesNotMatch(parte, /Open Finance/)
    assert.equal(html.includes(linkDe(c.a2.grupoId)), false)
  })
})

test('o botão entra na última coluna: a tabela segue com as 6 colunas, e o botão do cartão tem 44 px de altura como os outros', async () => {
  const c = await cenario()
  await comChave([c.a1.grupoId], async () => {
    const html = await comoAdminGeral(c)

    assert.deepEqual(colunas(html), ['Nome', 'CNPJ', 'Conta', 'Contrato', 'Status', ''])
    assert.match(cartao(html, c.a1.grupoId), /<a [^>]*class="[^"]*\bh-11\b/)
    assert.doesNotMatch(linha(html, c.a1.grupoId), /\bh-11\b/)
  })
})

test('com a chave desligada, nenhum grupo tem botão nem link', async () => {
  const c = await cenario()
  await comChave([], async () => {
    const html = await comoAdminGeral(c)

    assert.doesNotMatch(html, /Open Finance|open-finance/)
  })
})

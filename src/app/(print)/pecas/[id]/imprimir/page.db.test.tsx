// Teste de banco do recibo de venda de peças (#627), contra o Postgres descartável.
// Só a fronteira de fora é simulada (sessão, cookies, redirect e notFound do Next, em `paginaPorConta`). Escopo, empresa e consulta rodam de verdade.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { NaoEncontrada, paginaPorConta } from '@/test/pagina-por-conta'
import { type Base, idDoInsert, semearUsuario } from '@/test/semear-conta'

const pagina = paginaPorConta('PEC627')
let Pagina: typeof import('./page')['default']

before(async () => {
  ;({ default: Pagina } = await import('./page'))
})

/** Venda de peças na loja (sem itens: o cabeçalho da empresa é o que este teste confere). */
async function vendaDePecas(lojaId: string, vendedorId: string) {
  return idDoInsert(pagina.db(), sql`insert into vendas_pecas (loja_id, vendedor_id, forma_pagamento, valor_total, cliente_nome)
    values (${lojaId}, ${vendedorId}, 'pix', 100, 'Cliente') returning id`)
}

const renderizar = (base: Base, vendaId: string) =>
  pagina.renderizarComo(() => Pagina({ params: Promise.resolve({ id: vendaId }) }), base, 'aux_adm', 'aux')

test('recibo da venda de peças da loja do CNPJ A sai com a razão e o CNPJ de A, não os do grupo nem os do CNPJ B', async () => {
  const s = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const vendedorId = await semearUsuario(pagina.db(), s, { papel: 'aux_adm', rotulo: 'vend' })
  const html = await renderizar(s, await vendaDePecas(s.lojaId, vendedorId))
  assert.ok(html.includes('EMPRESA A'))
  assert.ok(html.includes(formatarCpfCnpj(s.cnpjA)))
  assert.equal(html.includes('EMPRESA B'), false)
  assert.equal(html.includes('EMPRESA GRUPO'), false)
  assert.equal(html.includes(formatarCpfCnpj(s.cnpjB)), false)
})

test('recibo da venda de peças da loja do CNPJ B sai com a razão e o CNPJ de B', async () => {
  const s = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const vendedorId = await semearUsuario(pagina.db(), s, { papel: 'aux_adm', rotulo: 'vend' })
  const html = await renderizar({ ...s, lojaId: s.lojaBId }, await vendaDePecas(s.lojaBId, vendedorId))
  assert.ok(html.includes('EMPRESA B'))
  assert.ok(html.includes(formatarCpfCnpj(s.cnpjB)))
  assert.equal(html.includes('EMPRESA GRUPO'), false)
})

test('recibo de venda de peças de outra Conta não abre: a página responde não encontrada', async () => {
  const a = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const b = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const vendedorDeA = await semearUsuario(pagina.db(), a, { papel: 'aux_adm', rotulo: 'vend' })
  const vendaDeA = await vendaDePecas(a.lojaId, vendedorDeA)
  await assert.rejects(renderizar(b, vendaDeA), NaoEncontrada)
})

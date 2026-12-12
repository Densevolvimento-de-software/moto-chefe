// Teste de banco do comprovante de garantia (#627), contra o Postgres descartável.
// Só a fronteira de fora é simulada (sessão, cookies, redirect e notFound do Next, em `paginaPorConta`). Escopo, empresa e consulta rodam de verdade.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { NaoEncontrada, paginaPorConta } from '@/test/pagina-por-conta'
import { type Base, idDoInsert, semearMoto } from '@/test/semear-conta'

const pagina = paginaPorConta('GAR627')
let Pagina: typeof import('./page')['default']

before(async () => {
  ;({ default: Pagina } = await import('./page'))
})

/** Garantia encerrada da moto na loja; a moto tem entrada no CNPJ dado. */
async function garantiaEncerrada(lojaId: string, cnpjEntradaId: string | null = null) {
  const motoId = await semearMoto(pagina.db(), lojaId, cnpjEntradaId)
  return idDoInsert(pagina.db(), sql`insert into garantias (moto_id, loja_id, descricao, data_inicio, data_fim, status)
    values (${motoId}, ${lojaId}, 'Defeito', '2026-01-01', '2026-06-01', 'encerrada') returning id`)
}

const renderizar = (base: Base, garantiaId: string) =>
  pagina.renderizarComo(() => Pagina({ params: Promise.resolve({ id: garantiaId }) }), base, 'aux_adm', 'aux')

test('comprovante da garantia da loja do CNPJ A sai com a razão e o CNPJ de A, não os do grupo nem os do CNPJ B', async () => {
  const s = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const html = await renderizar(s, await garantiaEncerrada(s.lojaId, s.cnpjBId))
  assert.ok(html.includes('EMPRESA A'))
  assert.ok(html.includes(formatarCpfCnpj(s.cnpjA)))
  assert.equal(html.includes('EMPRESA B'), false)
  assert.equal(html.includes('EMPRESA GRUPO'), false)
  assert.equal(html.includes(formatarCpfCnpj(s.cnpjB)), false)
})

test('comprovante da garantia da loja do CNPJ B sai com a razão e o CNPJ de B', async () => {
  const s = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const html = await renderizar({ ...s, lojaId: s.lojaBId }, await garantiaEncerrada(s.lojaBId, s.cnpjBId))
  assert.ok(html.includes('EMPRESA B'))
  assert.ok(html.includes(formatarCpfCnpj(s.cnpjB)))
  assert.equal(html.includes('EMPRESA GRUPO'), false)
})

test('garantia de outra Conta não abre: a página responde não encontrada, como para um id que não existe', async () => {
  const a = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const b = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const garantiaDeA = await garantiaEncerrada(a.lojaId, a.cnpjBId)
  await assert.rejects(renderizar(b, garantiaDeA), NaoEncontrada)
})

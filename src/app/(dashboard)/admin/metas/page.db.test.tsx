// Teste de banco da página /admin/metas (#631, PR4, ADR-0030): a grade de metas não traz o CD, que não vende, e traz as lojas ativas
// do grupo. Só a fronteira de fora é simulada (sessão, cookie e redirect, em `paginaPorConta`) e o formulário, que vira props em JSON.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { cnpjDeTeste, semearCd, semearLoja, type Base } from '@/test/semear-conta'

const pagina = paginaPorConta('CD631W')
const formulario = mock.module('./components/metas-form', { namedExports: { MetasForm: escreveProps('metas') } })
after(() => formulario.restore())

let Pagina: typeof import('./page')['default']
let comCd: Base
let segundaLoja: string
let semCd: Base

before(async () => {
  ;({ default: Pagina } = await import('./page'))
  comCd = await pagina.conta('A', cnpjDeTeste())
  segundaLoja = await semearLoja(pagina.db(), comCd.grupoId, 'Segunda loja CD631W')
  await semearCd(pagina.db(), comCd.grupoId, 'CD CD631W')
  semCd = await pagina.conta('B', cnpjDeTeste())
})

const lojasDaGrade = async (base: Base, rotulo: string) =>
  propsDe<{ linhas: { lojaId: string }[] }>(await pagina.renderizarComo(() => Pagina({ searchParams: Promise.resolve({}) }), base, 'admin_socio', rotulo), 'metas')
    .linhas.map(l => l.lojaId).sort()

test('a grade de metas lista as lojas ativas e deixa o CD de fora', async () => {
  assert.deepEqual(await lojasDaGrade(comCd, 'socio-a'), [comCd.lojaId, segundaLoja].sort())
})

test('grupo sem CD: a grade é a de sempre (C19)', async () => {
  assert.deepEqual(await lojasDaGrade(semCd, 'socio-b'), [semCd.lojaId])
})

// Teste de banco da página de Pendências de checklist nos dois estados da liberação (#449). Desligada é
// "não encontrada" para todo papel, inclusive admin_geral; ligada, o vendedor segue "não encontrada".
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { NaoEncontrada, paginaPorConta } from '@/test/pagina-por-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import type { Base } from '@/test/semear-conta'

const pagina = paginaPorConta('PEN449P')
const CHAVE = 'pendencias_checklist'
let Pagina: typeof import('./page')['default']
let base: Base

before(async () => {
  ;({ default: Pagina } = await import('./page'))
  base = await pagina.conta('A', '00000000004491')
})

// A trava segura cada teste e é solta antes do `after` do paginaPorConta: o pool só fecha quando não há
// cliente emprestado, então soltar a trava depois dele trava a suíte inteira.
async function comLiberacao(ligada: boolean, corpo: () => Promise<void>) {
  const soltar = await travarChaveDeTeste()
  try {
    if (ligada) await ligarLiberacao(pagina.db(), CHAVE, 'escolhidos', [base.grupoId])
    else await desligarLiberacao(pagina.db(), CHAVE)
    await corpo()
  } finally {
    await desligarLiberacao(pagina.db(), CHAVE)
    await soltar()
  }
}

test('chave desligada: "não encontrada" para todo papel, inclusive admin_geral', () => comLiberacao(false, async () => {
  for (const papel of ['admin_geral', 'admin_socio', 'aux_adm', 'vendedor'] as const) {
    await assert.rejects(pagina.renderizarComo(Pagina, base, papel, `desligada-${papel}`), NaoEncontrada, papel)
  }
}))

test('chave ligada: vendedor segue "não encontrada"; aux_adm e os dois admins veem a página', () => comLiberacao(true, async () => {
  await assert.rejects(pagina.renderizarComo(Pagina, base, 'vendedor', 'ligada-vendedor'), NaoEncontrada)
  for (const papel of ['aux_adm', 'admin_socio', 'admin_geral'] as const) {
    const html = await pagina.renderizarComo(Pagina, base, papel, `ligada-${papel}`)
    assert.match(html, /Pendências de checklist/, papel)
  }
}))

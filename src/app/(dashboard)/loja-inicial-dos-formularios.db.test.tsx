// Teste de banco da loja com que abrem os formulários de Caixa > Novo, Abrir OS e Novo agendamento (#631, PR4, ADR-0030): o sócio que
// tem o CD como loja no cadastro não recebe o CD de volta, porque a lista de lojas não o oferece e o servidor o recusaria. Quem é
// preso à loja segue com a dele. Os formulários viram um que escreve as props que recebem; as páginas e a lista rodam de verdade.
// Em Garantias (#1080), só quem é preso à loja recebe loja fixa: é a que o cadastro do veículo envia.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { cnpjDeTeste, semearCd, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const P = 'CD631Z'
const pagina = paginaPorConta(P)
const stubs = [
  mock.module('./caixa/novo/components/novo-lancamento-form', { namedExports: { NovoLancamentoForm: escreveProps('caixa') } }),
  mock.module('./ordens-servico/components/abrir-os-dialog', { namedExports: { AbrirOSDialog: escreveProps('os') } }),
  mock.module('./agenda/components/novo-agendamento-dialog', { namedExports: { NovoAgendamentoDialog: escreveProps('agenda') } }),
  mock.module('./garantias/components/abrir-garantia-dialog', { namedExports: { AbrirGarantiaDialog: escreveProps('garantia') } }),
  // Usa o roteador do navegador, que a renderização do teste não tem; o que ele mostra não entra aqui.
  mock.module('./ordens-servico/components/os-filtros', { namedExports: { OSFiltros: () => null } }),
]
after(() => { for (const m of stubs) m.restore() })

type Pagina = (props: { searchParams: Promise<Record<string, string>> }) => Promise<import('react').ReactNode>
let caixaNovo: Pagina
let ordensServico: Pagina
let agenda: Pagina
let garantias: Pagina
let base: Base
let cdId: string

before(async () => {
  caixaNovo = (await import('./caixa/novo/page')).default as unknown as Pagina
  ordensServico = (await import('./ordens-servico/page')).default as unknown as Pagina
  agenda = (await import('./agenda/page')).default as unknown as Pagina
  garantias = (await import('./garantias/page')).default as unknown as Pagina
  base = await pagina.conta('A', cnpjDeTeste())
  cdId = await semearCd(pagina.db(), base.grupoId, `CD ${P}`)
})

/** A loja que a página manda ao formulário (`lojaUsuarioId` no Caixa e em Garantias, `lojaIdUsuario` na OS e na agenda). */
async function lojaDoFormulario(tela: Pagina, id: 'caixa' | 'os' | 'agenda' | 'garantia', papel: string, lojaId: string | null) {
  pagina.entrar({ ...sessaoDe(base, papel, `${P}-${papel}-${lojaId}`, { lojaId, gruposAcesso: [base.grupoId] }), lojaTipo: lojaId === cdId ? 'cd' : 'loja', grupoLiberado: null, papeisExtras: [] }, base.grupoId)
  const props = propsDe<Record<string, string | null>>(renderToStaticMarkup(createElement('div', null, await tela({ searchParams: Promise.resolve({}) }))), id)
  return 'lojaUsuarioId' in props ? props.lojaUsuarioId : props.lojaIdUsuario
}

const TELAS = [['caixa', () => caixaNovo], ['os', () => ordensServico], ['agenda', () => agenda]] as const

for (const [id, tela] of TELAS) {
  test(`${id}: sócio com o CD no cadastro não recebe o CD como loja inicial`, async () => {
    assert.equal(await lojaDoFormulario(tela(), id, 'admin_socio', cdId), null)
  })

  test(`${id}: sócio com a loja comum no cadastro abre nela, como sempre`, async () => {
    assert.equal(await lojaDoFormulario(tela(), id, 'admin_socio', base.lojaId), base.lojaId)
  })

  test(`${id}: sócio sem loja no cadastro abre sem loja, como sempre`, async () => {
    assert.equal(await lojaDoFormulario(tela(), id, 'admin_socio', null), null)
  })

  test(`${id}: aux_adm da loja comum, preso à loja, abre na dele, como sempre`, async () => {
    assert.equal(await lojaDoFormulario(tela(), id, 'aux_adm', base.lojaId), base.lojaId)
  })
}

test('garantia: aux_adm recebe o id da própria loja', async () => {
  assert.equal(await lojaDoFormulario(garantias, 'garantia', 'aux_adm', base.lojaId), base.lojaId)
})

test('garantia: sócio com a loja comum no cadastro não recebe loja fixa, escolhe no formulário', async () => {
  assert.equal(await lojaDoFormulario(garantias, 'garantia', 'admin_socio', base.lojaId), null)
})

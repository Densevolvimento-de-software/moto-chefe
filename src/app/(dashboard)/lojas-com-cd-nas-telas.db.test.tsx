// Teste de banco das telas em que o CD aparece (#631, PR4, ADR-0030): estoque, transferência, entrada, montagem, dashboard, compras,
// calendário e as telas de admin recebem o CD na lista de lojas, porque pedem `comCd`. Cada tela é renderizada na sessão de quem
// a abre, num grupo com loja e CD semeados; os componentes de cliente viram um que escreve as props que recebem, e a página, a lista
// de lojas e o grupo ativo rodam de verdade. Só a fronteira de fora é simulada (sessão, cookie e redirect, em `paginaPorConta`).
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { ReactNode } from 'react'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { cnpjDeTeste, idDoInsert, semearCd, semearModelo, type Base } from '@/test/semear-conta'

const pagina = paginaPorConta('CD631T')

const componentes = {
  entradaForm: ['./entrada/components/entrada-form', 'EntradaForm'],
  montagens: ['./montagens/components/montagens-filtros', 'MontagensFiltros'],
  calendario: ['./calendario/components/calendario-mes', 'CalendarioMes'],
  transferenciasFiltros: ['./transferencias/components/transferencias-filtros', 'TransferenciasFiltros'],
  transferenciasSolicitar: ['./transferencias/components/solicitar-dialog', 'SolicitarDialog'],
  comprasFiltro: ['./compras/components/loja-filter', 'LojaFilter'],
  dashboardFiltros: ['./dashboard/components/dashboard-filtros', 'DashboardFiltros'],
  estoqueFiltros: ['./estoque/components/filtros', 'EstoqueFiltros'],
  estoqueTabela: ['./estoque/components/moto-table', 'MotoTable'],
  motoAcoes: ['./estoque/[id]/components/moto-actions', 'MotoActions'],
  motoEditar: ['./estoque/[id]/components/editar-moto-button', 'EditarMotoButton'],
  acoes: ['./admin/acoes/components/reatribuir-loja-form', 'ReatribuirLojaForm'],
  usuarios: ['./admin/usuarios/components/usuarios-table', 'UsuariosTable'],
} as const
const stubs = [
  ...Object.entries(componentes).map(([id, [caminho, nome]]) => mock.module(caminho, { namedExports: { [nome]: escreveProps(id) } })),
  // Os guardas de admin são componentes assíncronos (a renderização do teste é síncrona) e só redirecionam: aqui a sessão já é a de admin.
  mock.module('./admin/components/admin-guard', { namedExports: {
    exigirAcessoPagina: async () => undefined,
    AdminGuard: ({ children }: { children: ReactNode }) => children,
    SuperAdminGuard: ({ children }: { children: ReactNode }) => children,
  } }),
]
after(() => { for (const m of stubs) m.restore() })

type Tela = (props: { searchParams: Promise<Record<string, string>>; params: Promise<{ id: string }> }) => Promise<ReactNode>
const telas: Record<string, Tela> = {}
let base: Base
let cdId: string
let motoNoCd: string
let imprimirEstoque: (props: { searchParams: Promise<Record<string, string>> }) => Promise<ReactNode>

before(async () => {
  const importar = async (nome: string, caminho: string) => { telas[nome] = (await import(caminho)).default }
  await importar('entrada', './entrada/page')
  await importar('montagens', './montagens/page')
  await importar('calendario', './calendario/page')
  await importar('transferencias', './transferencias/page')
  await importar('compras', './compras/page')
  await importar('dashboard', './dashboard/page')
  await importar('estoque', './estoque/page')
  await importar('acoes', './admin/acoes/page')
  await importar('usuarios', './admin/usuarios/page')
  await importar('motoDetalhe', './estoque/[id]/page')
  imprimirEstoque = (await import('../(print)/estoque/imprimir/page')).default
  base = await pagina.conta('A', cnpjDeTeste())
  cdId = await semearCd(pagina.db(), base.grupoId, 'CD CD631T')
  motoNoCd = await idDoInsert(pagina.db(), sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${`CD631T-${randomUUID()}`}, ${await semearModelo(pagina.db(), `CD631T ${randomUUID()}`)}, ${cdId}, 'CINZA', '1', 'montada', 'disponivel') returning id`)
})

const idsDe = (html: string, componente: keyof typeof componentes) =>
  propsDe<{ lojas: { id: string }[] }>(html, componente).lojas.map(l => l.id).sort()
const COM_O_CD = () => [base.lojaId, cdId].sort()

// Tela, papel de quem a abre e o componente de cliente que recebe a lista de lojas.
const TELAS_COM_O_CD = [
  ['entrada', 'admin_socio', 'entradaForm'],
  ['montagens', 'aux_adm', 'montagens'],
  ['calendario', 'aux_adm', 'calendario'],
  ['transferencias', 'aux_adm', 'transferenciasFiltros'],
  ['transferencias', 'aux_adm', 'transferenciasSolicitar'],
  ['compras', 'admin_socio', 'comprasFiltro'],
  ['dashboard', 'aux_adm', 'dashboardFiltros'],
  ['estoque', 'aux_adm', 'estoqueFiltros'],
  ['estoque', 'aux_adm', 'estoqueTabela'],
  ['motoDetalhe', 'admin_socio', 'motoAcoes'],
  ['motoDetalhe', 'admin_socio', 'motoEditar'],
  ['acoes', 'admin_geral', 'acoes'],
  ['usuarios', 'admin_geral', 'usuarios'],
] as const

for (const [nome, papel, componente] of TELAS_COM_O_CD) {
  test(`${nome}: a lista de lojas de ${componente} traz a loja e o CD`, async () => {
    const abrir = () => telas[nome]({ searchParams: Promise.resolve({}), params: Promise.resolve({ id: motoNoCd }) })
    const html = await pagina.renderizarComo(abrir, base, papel, `${nome}-${componente}`)
    assert.deepEqual(idsDe(html, componente), COM_O_CD())
  })
}

test('a impressão do Showroom filtrada pelo CD escreve o nome dele no cabeçalho', async () => {
  const html = await pagina.renderizarComo(() => imprimirEstoque({ searchParams: Promise.resolve({ loja: cdId }) }), base, 'admin_socio', 'imprimir')
  assert.match(html, /CD CD631T/)
  assert.doesNotMatch(html, /Nenhuma loja/)
})

test('estoque: a lista de motos do Showroom segue com a moto do CD, que é de onde ela sai para a loja (C18)', async () => {
  const html = await pagina.renderizarComo(() => telas.estoque({ searchParams: Promise.resolve({}), params: Promise.resolve({ id: motoNoCd }) }), base, 'admin_socio', 'estoque-motos')
  assert.deepEqual(propsDe<{ motos: { id: string }[] }>(html, 'estoqueTabela').motos.map(m => m.id), [motoNoCd])
})

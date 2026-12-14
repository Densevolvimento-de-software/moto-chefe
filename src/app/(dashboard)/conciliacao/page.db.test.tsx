// Teste de banco da página /conciliacao (#633), contra o Postgres descartável. Só a fronteira de fora é simulada (sessão,
// cookies e redirect do Next, em `paginaPorConta`) e os dois componentes de cliente, trocados por um que escreve as props
// que recebem: o que a página manda ao upload e à lista em grupo de 2 CNPJs e em grupo de 1, sem maquininha, linha nem CNPJ de outra Conta.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement } from 'react'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, cnpjIdDoGrupo, type Base } from '@/test/semear-conta'

const pagina = paginaPorConta('CNP633')
const escreveProps = (id: string) => (props: object) => createElement('output', { id }, JSON.stringify(props))
const mocks = [
  mock.module('./components/upload-relatorio', { namedExports: { UploadRelatorio: escreveProps('upload') } }),
  mock.module('./components/transacoes-conciliacao', { namedExports: { TransacoesConciliacao: escreveProps('linhas') } }),
]
after(() => { for (const m of mocks) m.restore() })

let Pagina: typeof import('./page')['default']
before(async () => {
  ;({ default: Pagina } = await import('./page'))
})

type Upload = { maquininhas: { id: string; nome: string; cnpjGrupoId: string | null }[]; cnpjs: { id: string; cnpj: string; lojas: string; rotulo: string }[] | null }
type Linhas = { linhas: { valor: number; cnpj: { cnpj: string; lojas: string } | null }[] }
const destrocar = (html: string) => html.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const propsDe = <T,>(html: string, id: string) => JSON.parse(destrocar(new RegExp(`<output id="${id}">([^<]*)</output>`).exec(html)![1])) as T

const abrir = (base: Base, rotulo = 'socio') =>
  pagina.renderizarComo(() => Pagina({ searchParams: Promise.resolve({ filtro: 'todas' }) }), base, 'admin_socio', rotulo)
const maquininha = (grupoId: string, cnpjGrupoId: string, nome: string, operadora: string) =>
  pagina.db().execute(sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora) values (${grupoId}, ${cnpjGrupoId}, ${nome}, ${operadora})`)
const linha = (grupoId: string, cnpjGrupoId: string, operadora: string, valor: number) =>
  pagina.db().execute(sql`insert into conciliacoes_cartao (grupo_id, cnpj_grupo_id, operadora, data_transacao, nsu, valor_bruto)
    values (${grupoId}, ${cnpjGrupoId}, ${operadora}, '2026-11-06', ${randomUUID()}, ${valor})`)
const nomeDaLoja = async (id: string) =>
  ((await pagina.db().execute(sql`select nome from lojas where id = ${id}`)) as unknown as { rows: { nome: string }[] }).rows[0].nome

test('grupo de 2 CNPJs: o upload recebe as maquininhas com o CNPJ e a lista de CNPJs com as lojas, e cada linha leva o CNPJ dela', async () => {
  const s = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  await maquininha(s.grupoId, s.cnpjAId, 'Stone A', 'stone')
  await maquininha(s.grupoId, s.cnpjBId, 'Rede B', 'rede')
  await linha(s.grupoId, s.cnpjAId, 'stone', 100)
  await linha(s.grupoId, s.cnpjBId, 'rede', 200)
  const html = await abrir(s)
  const [lojaA, lojaB] = [await nomeDaLoja(s.lojaId), await nomeDaLoja(s.lojaBId)]
  const [cnpjA, cnpjB] = [formatarCpfCnpj(s.cnpjA), formatarCpfCnpj(s.cnpjB)]

  const upload = propsDe<Upload>(html, 'upload')
  assert.deepEqual(upload.maquininhas.map(m => [m.nome, m.cnpjGrupoId]), [['Rede B', s.cnpjBId], ['Stone A', s.cnpjAId]])
  assert.deepEqual([...upload.cnpjs!].sort((x, y) => x.cnpj.localeCompare(y.cnpj)).map(c => [c.id, c.cnpj, c.lojas, c.rotulo]),
    [[s.cnpjAId, cnpjA, lojaA, `${cnpjA} (${lojaA})`], [s.cnpjBId, cnpjB, lojaB, `${cnpjB} (${lojaB})`]].sort((x, y) => x[1].localeCompare(y[1])))

  const { linhas } = propsDe<Linhas>(html, 'linhas')
  assert.deepEqual(linhas.map(l => [l.valor, l.cnpj]).sort(), [[100, { cnpj: cnpjA, lojas: lojaA }], [200, { cnpj: cnpjB, lojas: lojaB }]])
})

test('grupo de 1 CNPJ: o upload não recebe lista de CNPJs, nenhuma linha leva CNPJ e o cabeçalho quebra no xl, como hoje', async () => {
  const base = await pagina.conta(randomUUID().slice(0, 8), cnpjDeTeste())
  const cnpjId = await cnpjIdDoGrupo(pagina.db(), base.grupoId)
  await maquininha(base.grupoId, cnpjId, 'Stone unica', 'stone')
  await linha(base.grupoId, cnpjId, 'stone', 100)
  const html = await abrir(base)
  const upload = propsDe<Upload>(html, 'upload')
  assert.equal(upload.cnpjs, null)
  assert.deepEqual(upload.maquininhas.map(m => [m.nome, m.cnpjGrupoId]), [['Stone unica', cnpjId]])
  assert.deepEqual(propsDe<Linhas>(html, 'linhas').linhas.map(l => l.cnpj), [null])
  assert.ok(html.includes('xl:flex-row') && !html.includes('2xl:flex-row'))
})

test('grupo de 2 CNPJs: o cabeçalho da página quebra no 2xl, porque o select da maquininha é mais largo', async () => {
  const s = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const html = await abrir(s)
  assert.ok(html.includes('2xl:flex-row'))
  assert.equal(html.includes(' xl:flex-row'), false)
})

test('a página do grupo de 2 CNPJs não traz maquininha, linha nem CNPJ de outra Conta', async () => {
  const a = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  const b = await pagina.doisCnpjs(randomUUID().slice(0, 8))
  await maquininha(a.grupoId, a.cnpjAId, 'Stone da Conta A', 'stone')
  await maquininha(b.grupoId, b.cnpjAId, 'Stone da Conta B', 'stone')
  await linha(a.grupoId, a.cnpjAId, 'stone', 111)
  await linha(b.grupoId, b.cnpjAId, 'stone', 222)
  const html = await abrir(a)
  const upload = propsDe<Upload>(html, 'upload')
  assert.deepEqual(upload.maquininhas.map(m => m.nome), ['Stone da Conta A'])
  assert.deepEqual(upload.cnpjs!.map(c => c.id).sort(), [a.cnpjAId, a.cnpjBId].sort())
  assert.deepEqual(propsDe<Linhas>(html, 'linhas').linhas.map(l => l.valor), [111])
  assert.equal(html.includes(formatarCpfCnpj(b.cnpjA)) || html.includes(formatarCpfCnpj(b.cnpjB)), false)
})

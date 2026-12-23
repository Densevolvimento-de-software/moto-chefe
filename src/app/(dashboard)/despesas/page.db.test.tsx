// Teste de banco da página /despesas (#1085): operacional x não operacional ignora maiúsculas e espaços nas pontas, como o DRE.
// Só a fronteira de fora é simulada (sessão, cookie e redirect, em `paginaPorConta`), as abas (para as duas renderizarem) e os
// componentes que viram props em JSON; a página e as consultas rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, type ReactNode } from 'react'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { cnpjDeTeste, semearUsuario } from '@/test/semear-conta'
import { semearDespesa, semearLancamentoCaixa, semearSaidaDoExtrato } from '@/test/semear-despesas'

const P = 'DSP1085'
// Registrado antes do `after` de `paginaPorConta`: as despesas apontam para usuários e lojas e têm de sair antes.
after(async () => {
  const grupos = sql`(select id from grupos where nome like ${`%${P}%`})`
  await pagina.db().execute(sql`delete from despesas_open_finance where grupo_id in ${grupos}`)
  await pagina.db().execute(sql`delete from lancamentos_caixa where loja_id in (select id from lojas where grupo_id in ${grupos})`)
  await pagina.db().execute(sql`delete from despesas where grupo_id in ${grupos}`)
})
const pagina = paginaPorConta(P)

const juntos = ({ children }: { children?: ReactNode }) => createElement('div', null, children)
const stubs = [
  mock.module('@/components/ui/tabs', { namedExports: { Tabs: juntos, TabsList: () => null, TabsTrigger: () => null, TabsContent: juntos } }),
  mock.module('@/components/resumo-faixa', { namedExports: { ResumoFaixa: escreveProps('resumo') } }),
  mock.module('./components/despesas-table', { namedExports: { DespesasTable: escreveProps('tabela') } }),
  mock.module('./components/saidas-topo', { namedExports: { SaidasTopo: escreveProps('banco') } }),
  mock.module('./components/saidas-filtros', { namedExports: { SaidasFiltros: () => null } }),
  mock.module('./components/saidas-table', { namedExports: { SaidasTable: () => null } }),
]
after(() => { for (const m of stubs) m.restore() })

type Itens = { itens: { rotulo: string; valor: string }[] }
const valores = ({ itens }: Itens) => Object.fromEntries(itens.map(i => [i.rotulo, i.valor.replace(/\s/g, ' ')]))

let html = ''
before(async () => {
  const { default: Pagina } = await import('./page')
  const base = await pagina.conta('Grafia', cnpjDeTeste())
  const db = pagina.db()
  await db.execute(sql`insert into categorias_despesa (grupo_id, nome, conta_como_despesa, motivo_nao_operacional) values
    (${base.grupoId}, 'Transferencia', false, 'transferencia_interna'), (${base.grupoId}, 'Aluguel', true, null)`)
  await db.execute(sql`insert into categorias_caixa (grupo_id, nome, tipo, conta_como_despesa) values
    (${base.grupoId}, 'Deposito', 'saida', false), (${base.grupoId}, 'Almoco', 'saida', true)`)
  const usuarioId = await semearUsuario(db, base, { papel: 'aux_adm', rotulo: 'lancador' })
  const daLoja = { grupoId: base.grupoId, usuarioId, lojaId: base.lojaId }
  await semearDespesa(db, { ...daLoja, categoria: ' TRANSFERENCIA ', valor: '100.00', data: '2026-09-07' })
  await semearDespesa(db, { ...daLoja, categoria: 'Aluguel', valor: '70.00', data: '2026-09-07' })
  await semearLancamentoCaixa(db, { lojaId: base.lojaId, usuarioId, categoria: 'DEPOSITO ' })
  await semearLancamentoCaixa(db, { lojaId: base.lojaId, usuarioId, categoria: 'Almoco' })
  await semearSaidaDoExtrato(db, { grupoId: base.grupoId, categoria: 'transferencia', data: '2026-09-08' })
  await semearSaidaDoExtrato(db, { grupoId: base.grupoId, categoria: 'Aluguel', data: '2026-09-08' })
  html = await pagina.renderizarComo(
    () => Pagina({ searchParams: Promise.resolve({ mes: '2026-09', sfrom: '2026-09-01', sto: '2026-09-30' }) }),
    base, 'admin_socio', 'socio')
})

test('aba Lançamentos: despesa e saída de caixa de categoria não operacional com outra grafia ficam fora do total', () => {
  const resumo = valores(propsDe<Itens>(html, 'resumo'))
  assert.deepEqual(
    [resumo['Total do período'], resumo['Não operacional']],
    ['-R$ 80,00', '-R$ 110,00'])
  const linhas = propsDe<{ despesas: { categoria: string; operacional: boolean }[] }>(html, 'tabela').despesas
  assert.deepEqual(linhas.map(l => `${l.categoria.trim()}:${l.operacional}`).sort(),
    ['Almoco:true', 'Aluguel:true', 'DEPOSITO:false', 'TRANSFERENCIA:false'])
})

test('aba Importar do Banco: saída de categoria não operacional com outra grafia fica fora do total', () => {
  const banco = valores(propsDe<Itens>(html, 'banco'))
  assert.deepEqual([banco['Total em saídas'], banco['Não operacional']], ['R$ 30,00', 'R$ 30,00'])
})

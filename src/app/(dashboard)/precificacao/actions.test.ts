// Recusa da Precificação volta como { ok: false, erro } com a frase, para a tela mostrar o motivo
// (no build de produção um erro lançado vira "Minified React error", #404).
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { RecusaUsuario } from '@/lib/resultado-action'

let usuario = { papel: 'admin_socio' }
const chamadas: unknown[] = []
let recusaDoPreco: string | null = null
mock.module('@/lib/db', { namedExports: { db: {} } })
mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } })
mock.module('@/lib/grupo', { namedExports: { getGrupoAtivo: async () => ({ id: 'grupo-a', contaId: 'conta-a' }) } })
mock.module('@/lib/precificacao-modelos', { namedExports: {
  PRECO_NAO_ENCONTRADO: 'Preço não encontrado',
  salvarPadraoSimulador: async (lojaId: string, padrao: string) => { chamadas.push(['padrao', lojaId, padrao]) },
  salvarPrecoDoModelo: async (loja: { id: string; contaId: string }, data: unknown) => {
    if (recusaDoPreco) throw new RecusaUsuario(recusaDoPreco)
    chamadas.push(['preco', loja, data])
  },
} })
// A conferência da loja é a do banco (testada em actions.db.test.ts): aqui ela só devolve o id.
mock.module('@/lib/taxas-da-loja', { namedExports: { exigirLojaEditavel: async (_exec: unknown, _grupo: unknown, lojaId: string) => lojaId } })
// A decisão do fluxo por conta lê o banco (testada em actions.db.test.ts): aqui o grupo está fora dele.
mock.module('@/lib/open-finance-sync-por-conta', { namedExports: { grupoNoFluxoPorConta: async () => false } })
mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })

test('padrão do simulador: recusa padrão desconhecido e quem não é sócio, sem gravar', async () => {
  const a = await import('./actions')
  chamadas.length = 0
  usuario = { papel: 'admin_socio' }
  assert.deepEqual(await a.salvarPadraoSimuladorAction('loja-a', 'outro'), { ok: false, erro: 'Padrão inválido' })
  for (const papel of ['aux_adm', 'vendedor']) {
    usuario = { papel }
    assert.deepEqual(await a.salvarPadraoSimuladorAction('loja-a', 'taxas'), { ok: false, erro: 'Sem permissão' }, papel)
  }
  assert.deepEqual(chamadas, [])
})

test('preço do modelo: a recusa da regra chega à tela com a frase', async () => {
  const a = await import('./actions')
  usuario = { papel: 'admin_socio' }
  recusaDoPreco = 'Valor em 12x inválido'
  assert.deepEqual(
    await a.salvarPrecoAction('loja-a', { nome: 'M', valorMinimo: '10', valor12x: '-1' }),
    { ok: false, erro: 'Valor em 12x inválido' },
  )
  recusaDoPreco = null
  chamadas.length = 0
  assert.deepEqual(await a.salvarPrecoAction('loja-a', { nome: 'M', valorMinimo: '10', valor12x: '12' }), { ok: true, dados: undefined })
  assert.deepEqual(chamadas, [['preco', { id: 'loja-a', contaId: 'conta-a' }, { nome: 'M', valorMinimo: '10', valor12x: '12' }]])
})

const TAXAS = {
  taxasCartao: {}, taxasDebito: {}, taxasLink: {}, taxasFinanciamento: {},
  freteValorKm: '3.00', freteKmGratis: 40, freteValorFixo: '0.00', imposto: '0.06', custoPixTaxa: '0',
}

test('custo do PIX: recusa 100% ou mais, negativo e o que não é número, com a frase', async () => {
  const a = await import('./actions')
  usuario = { papel: 'admin_socio' }
  for (const custoPixTaxa of ['1', '2', '-0.001', '', 'abc']) {
    assert.deepEqual(
      await a.salvarTaxasAction('loja-a', { ...TAXAS, custoPixTaxa }),
      { ok: false, erro: 'O custo do PIX precisa ser de 0 até menos de 100%' },
      custoPixTaxa,
    )
  }
})

test('taxas: quem não é sócio recebe "Sem permissão"', async () => {
  const a = await import('./actions')
  for (const papel of ['aux_adm', 'vendedor']) {
    usuario = { papel }
    assert.deepEqual(await a.salvarTaxasAction('loja-a', TAXAS), { ok: false, erro: 'Sem permissão' }, papel)
  }
})

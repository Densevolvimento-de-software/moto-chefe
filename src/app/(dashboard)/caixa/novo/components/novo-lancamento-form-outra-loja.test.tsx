// Caixa > Novo aberto antes de a loja da pessoa mudar (#1080): a frase da recusa aparece na tela e o digitado fica. A tela e a
// Server Action rodam de verdade; sessão, Next e o aviso são a fronteira de fora. A recusa vem antes do banco, que aqui lança se
// for tocado. A tela foi desenhada para a `loja-1`; a sessão já é da `loja-2`.
import { act, createElement, type ReactNode } from 'react'
import test, { after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar, digitarTexto, escolher } from '@/test/eventos-dom'
import { botao, esperar, montarDialogo, seletorDe } from '@/test/dialogo-em-tela'
import { campoPorPlaceholder } from '@/test/sinal-em-tela'
import { FRASE_TELA_DE_OUTRA_LOJA } from '@/lib/loja-do-lancamento'
import type { Sessao } from '@/test/sessao'

const { desmontar: desmontarDom } = montarDom()

const usuario: Sessao = { id: 'u-aux', papel: 'aux_adm', lojaId: 'loja-2', contaId: 'conta-1', gruposAcesso: [], gruposAprovacao: [] }
const avisos: { tipo: 'erro' | 'sucesso'; texto: string }[] = []
const idas: string[] = []
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('@/lib/db', { namedExports: { db: new Proxy({}, { get() { throw new Error('banco tocado antes da recusa') } }) } }),
  mock.module('next/link', { defaultExport: ({ href, children }: { href: string; children: ReactNode }) => createElement('a', { href }, children) }),
  mock.module('next/navigation', { namedExports: { useRouter: () => ({ push: (destino: string) => { idas.push(destino) } }) } }),
  mock.module('sonner', { namedExports: { toast: {
    error: (texto: string) => { avisos.push({ tipo: 'erro', texto }) },
    success: (texto: string) => { avisos.push({ tipo: 'sucesso', texto }) },
  } } }),
]
after(() => { for (const m of mocks) m.restore(); desmontarDom() })

test('a recusa de outra loja mostra a frase, não anuncia sucesso, não sai da tela e mantém o digitado', async () => {
  const { NovoLancamentoForm } = await import('./novo-lancamento-form')
  const t = await montarDialogo(NovoLancamentoForm, {
    lojas: [{ id: 'loja-1', nome: 'Loja Um' }, { id: 'loja-2', nome: 'Loja Dois' }], lojaUsuarioId: 'loja-1', isAdmin: false,
    categoriasEntrada: ['Venda'], categoriasSaida: [],
  })
  try {
    await escolher(seletorDe('Tipo'), 'entrada')
    await escolher(seletorDe('Categoria'), 'Venda')
    await digitar(campoPorPlaceholder('0,00'), '1000')
    await digitarTexto(document.querySelector('textarea')!, 'troco do dia')
    await clicar(botao('Salvar Lançamento'))
    await act(async () => { await esperar(50) })

    assert.deepEqual(avisos, [{ tipo: 'erro', texto: FRASE_TELA_DE_OUTRA_LOJA }])
    assert.deepEqual(idas, [])
    assert.equal(seletorDe('Categoria').value, 'Venda')
    assert.equal(campoPorPlaceholder('0,00').value, '10,00')
    assert.equal(document.querySelector('textarea')!.value, 'troco do dia')
  } finally {
    await t.desmontar()
  }
})

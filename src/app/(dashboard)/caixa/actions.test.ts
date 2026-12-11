// Comprovante acima do limite (#679): a action recusa pelo tamanho antes de ir ao banco. Login e banco
// são mockados; `tocouNoBanco` vira true se a action tentar qualquer leitura ou gravação.
import { describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Sessao } from '@/test/sessao'

let tocouNoBanco = false
const usuario: Sessao = { id: 'u-aux', papel: 'aux_adm', lojaId: 'loja-1', contaId: 'conta-1', gruposAcesso: [], gruposAprovacao: [] }

mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } })
mock.module('next/cache', { namedExports: { revalidatePath: () => undefined } })
mock.module('@/lib/db', {
  namedExports: {
    db: new Proxy({}, { get() { tocouNoBanco = true; throw new Error('banco tocado antes de recusar o comprovante') } }),
  },
})

const LANCAMENTO = { lojaId: 'loja-1', tipo: 'saida' as const, categoria: 'Despesa', valor: '10,00', data: '2026-12-09' }

function comprovante(nome: string, tipo: string, tamanho: number): FormData {
  const form = new FormData()
  form.append('file', new File([new Uint8Array(tamanho)], nome, { type: tipo }))
  return form
}

describe('criarLancamentoAction com comprovante acima do limite', () => {
  test('recusa uma foto de 5 MB com a mensagem do limite, sem ir ao banco', async () => {
    const { criarLancamentoAction } = await import('./actions')
    const r = await criarLancamentoAction(LANCAMENTO, comprovante('recibo.jpg', 'image/jpeg', 5 * 1024 * 1024))

    assert.equal(r.ok, false)
    assert.match(r.ok ? '' : r.erro, /acima do limite de 4 MB/)
    assert.equal(tocouNoBanco, false)
  })

  test('recusa um PDF de 4,7 MB com a mensagem do limite, sem ir ao banco', async () => {
    const { criarLancamentoAction } = await import('./actions')
    const r = await criarLancamentoAction(LANCAMENTO, comprovante('nota.pdf', 'application/pdf', Math.round(4.7 * 1024 * 1024)))

    assert.equal(r.ok, false)
    assert.match(r.ok ? '' : r.erro, /acima do limite de 4 MB/)
    assert.equal(tocouNoBanco, false)
  })
})

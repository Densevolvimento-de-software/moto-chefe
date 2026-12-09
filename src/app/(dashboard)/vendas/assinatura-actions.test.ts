// Via assinada acima do limite (#675): a action recusa pelo tamanho antes de ir ao banco. Login e banco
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
    db: new Proxy({}, { get() { tocouNoBanco = true; throw new Error('banco tocado antes de recusar o arquivo') } }),
  },
})

describe('registrarAssinaturaPapelAction com via acima do limite', () => {
  test('recusa uma imagem de 5 MB com a mensagem do limite, sem ir ao banco', async () => {
    const { registrarAssinaturaPapelAction } = await import('./assinatura-actions')
    const form = new FormData()
    form.append('via', new File([new Uint8Array(5 * 1024 * 1024)], 'via.jpg', { type: 'image/jpeg' }))

    const r = await registrarAssinaturaPapelAction('8af48293-82d4-4984-bee5-9cdd569327d4', 'contrato_venda', form)

    assert.equal(r.ok, false)
    assert.match(r.error ?? '', /4 MB/)
    assert.equal(tocouNoBanco, false)
  })
})

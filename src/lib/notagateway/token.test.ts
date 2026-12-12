import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenDaNotaGateway } from './token'
import { RecusaUsuario } from '@/lib/resultado-action'

const FRASE_SERVIDOR_INCOMPLETO = 'Não deu para falar com a Nota Gateway agora: a configuração do servidor está incompleta. Avise a equipe do MOVA.'

function comVariavel<T>(valor: string | undefined, fn: () => T): T {
  const antes = process.env.NOTAGATEWAY_TOKEN
  if (valor === undefined) delete process.env.NOTAGATEWAY_TOKEN
  else process.env.NOTAGATEWAY_TOKEN = valor
  try {
    return fn()
  } finally {
    if (antes === undefined) delete process.env.NOTAGATEWAY_TOKEN
    else process.env.NOTAGATEWAY_TOKEN = antes
  }
}

test('devolve o token da variável sem espaço nem quebra de linha', () => {
  assert.equal(comVariavel(' ab\n cd ', tokenDaNotaGateway), 'abcd')
})

test('ao ler a variável, não escreve o valor dela no console', () => {
  const VALOR = 'token-de-teste-nao-real'
  const escritos: string[] = []
  const metodos = ['log', 'info', 'warn', 'error'] as const
  const originais = metodos.map(m => console[m])
  for (const m of metodos) {
    console[m] = (...args: unknown[]) => { escritos.push(args.map(String).join(' ')) }
  }
  try {
    comVariavel(VALOR, tokenDaNotaGateway)
  } finally {
    metodos.forEach((m, i) => { console[m] = originais[i] })
  }
  assert.ok(escritos.every(linha => !linha.includes(VALOR)))
})

test('sem a variável ou com ela vazia, lança a frase de configuração do servidor e loga só o nome dela', () => {
  for (const valor of [undefined, '  \n ']) {
    const escritos: string[] = []
    const original = console.error
    console.error = (...args: unknown[]) => { escritos.push(args.map(String).join(' ')) }
    try {
      assert.throws(
        () => comVariavel(valor, tokenDaNotaGateway),
        (e: unknown) => e instanceof RecusaUsuario && e.message === FRASE_SERVIDOR_INCOMPLETO,
      )
    } finally {
      console.error = original
    }
    assert.deepEqual(escritos, ['[notagateway] NOTAGATEWAY_TOKEN ausente ou vazia'])
  }
})

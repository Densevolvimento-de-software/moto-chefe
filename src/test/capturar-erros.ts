import { mock } from 'node:test'

/** Os argumentos de cada console.error do teste: o que vai ao log, sem ir à tela. Quem chama desfaz com `mock.restoreAll()`. */
export function capturarErros() {
  const linhas: unknown[][] = []
  mock.method(console, 'error', (...args: unknown[]) => { linhas.push(args) })
  return linhas
}

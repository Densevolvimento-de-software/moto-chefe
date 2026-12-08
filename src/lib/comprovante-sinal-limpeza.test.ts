import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apagarComprovantesSinalOrfaos } from './comprovante-sinal-limpeza'
import type { Armazem } from './armazem-listagem'

const AGORA = new Date('2026-12-08T12:00:00Z')
const minutos = (n: number) => new Date(AGORA.getTime() - n * 60_000).toISOString()

// Bucket falso: raiz lista as pastas (id null); cada pasta lista seus arquivos. Registra tudo que foi listado.
function armazem(arquivos: Record<string, string | null>, quebradas: string[] = []): Armazem & { removidos: string[]; listadas: string[] } {
  const restantes = new Map(Object.entries(arquivos))
  const removidos: string[] = []
  const listadas: string[] = []
  return {
    removidos,
    listadas,
    async listar(pasta, offset, limite) {
      listadas.push(pasta)
      if (quebradas.includes(pasta)) throw new Error('falha de rede')
      const prefixo = pasta === '' ? '' : `${pasta}/`
      const filhos = new Map<string, { name: string; id: string | null; created_at: string | null }>()
      for (const [c, em] of restantes) {
        if (!c.startsWith(prefixo)) continue
        const resto = c.slice(prefixo.length)
        const [nome, ...mais] = resto.split('/')
        filhos.set(nome, mais.length ? { name: nome, id: null, created_at: null } : { name: nome, id: c, created_at: em })
      }
      return [...filhos.values()].slice(offset, offset + limite)
    },
    async remover(caminhos) { for (const c of caminhos) { restantes.delete(c); removidos.push(c) } },
  }
}
const nenhum = async () => new Set<string>()

test('órfão com mais de 1 hora é apagado', async () => {
  const a = armazem({ 'demandas/g1/a.jpg': minutos(61) })
  assert.deepEqual(await apagarComprovantesSinalOrfaos(a, nenhum, AGORA), { apagados: 1, falhas: 0 })
  assert.deepEqual(a.removidos, ['demandas/g1/a.jpg'])
})

test('órfão de 10 minutos fica (upload em andamento)', async () => {
  const a = armazem({ 'demandas/g1/a.jpg': minutos(10) })
  assert.deepEqual(await apagarComprovantesSinalOrfaos(a, nenhum, AGORA), { apagados: 0, falhas: 0 })
  assert.deepEqual(a.removidos, [])
})

test('arquivo sem data fica', async () => {
  const a = armazem({ 'demandas/g1/a.jpg': null })
  assert.deepEqual(await apagarComprovantesSinalOrfaos(a, nenhum, AGORA), { apagados: 0, falhas: 0 })
})

test('referenciado fica, mesmo antigo', async () => {
  const a = armazem({ 'demandas/g1/ref.jpg': minutos(500), 'demandas/g1/orfao.jpg': minutos(500) })
  const ref = async (c: string[]) => new Set(c.filter(x => x.endsWith('ref.jpg')))
  assert.deepEqual(await apagarComprovantesSinalOrfaos(a, ref, AGORA), { apagados: 1, falhas: 0 })
  assert.deepEqual(a.removidos, ['demandas/g1/orfao.jpg'])
})

test('referenciados consultado em lotes de 100', async () => {
  const muitos = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`demandas/g1/f${i}.jpg`, minutos(500)]))
  const a = armazem(muitos)
  const tamanhos: number[] = []
  const ref = async (c: string[]) => { tamanhos.push(c.length); return new Set<string>() }
  assert.deepEqual(await apagarComprovantesSinalOrfaos(a, ref, AGORA), { apagados: 250, falhas: 0 })
  assert.deepEqual(tamanhos, [100, 100, 50])
})

test('pasta que falha ao listar conta falha e as outras são limpas', async () => {
  const a = armazem({ 'demandas/g1/a.jpg': minutos(500), 'demandas/g2/b.jpg': minutos(500) }, ['demandas/g1'])
  assert.deepEqual(await apagarComprovantesSinalOrfaos(a, nenhum, AGORA), { apagados: 1, falhas: 1 })
  assert.deepEqual(a.removidos, ['demandas/g2/b.jpg'])
})

test('raiz demandas que falha ao listar: nada apagado, uma falha', async () => {
  const a = armazem({ 'demandas/g1/a.jpg': minutos(500) }, ['demandas'])
  assert.deepEqual(await apagarComprovantesSinalOrfaos(a, nenhum, AGORA), { apagados: 0, falhas: 1 })
})

test('nunca lista nem apaga fora de demandas/', async () => {
  const a = armazem({ 'caixa/g1/x.jpg': minutos(500), 'demandas/g1/a.jpg': minutos(500) })
  assert.deepEqual(await apagarComprovantesSinalOrfaos(a, nenhum, AGORA), { apagados: 1, falhas: 0 })
  assert.deepEqual(a.removidos, ['demandas/g1/a.jpg'])
  assert.ok(a.listadas.every(p => p === 'demandas' || p.startsWith('demandas/')))
})

test('referenciados que lança: lote não é apagado e conta falha', async () => {
  const a = armazem({ 'demandas/g1/a.jpg': minutos(500) })
  const quebra = async (): Promise<Set<string>> => { throw new Error('banco fora') }
  const r = await apagarComprovantesSinalOrfaos(a, quebra, AGORA)
  assert.equal(r.apagados, 0)
  assert.ok(r.falhas >= 1)
  assert.deepEqual(a.removidos, [])
})

test('remover que lança: conta falha e não conta como apagado', async () => {
  const a = armazem({ 'demandas/g1/a.jpg': minutos(500) })
  a.remover = async () => { throw new Error('storage fora') }
  assert.deepEqual(await apagarComprovantesSinalOrfaos(a, nenhum, AGORA), { apagados: 0, falhas: 1 })
})

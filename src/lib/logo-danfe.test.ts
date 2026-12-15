// Logo do DANFE por CNPJ (#628, PR21): onde procurar a cópia no Storage e qual link vale. O Storage só entra pela fronteira
// (`assinar`); quem grava e quem lê o banco é o `logo-danfe.db.test.ts` e o `notas-fiscais-tela.db.test.ts`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { caminhoLogoDanfe, caminhosDaLogo, linksDasLogos } from './logo-danfe'

const GRUPO = '00000000-0000-4000-8000-0000000000a1'
const CNPJ_1 = '00000000-0000-4000-8000-0000000000c1'
const CNPJ_2 = '00000000-0000-4000-8000-0000000000c2'
const ENVIADA = new Date('2026-12-02T15:00:00.000Z')

test('sem logo enviada não há o que procurar, nem com o grupo de 1 CNPJ', () => {
  assert.deepEqual(caminhosDaLogo({ cnpjGrupoId: CNPJ_1, grupoId: GRUPO, totalDeCnpjsDoGrupo: 1, logoEnviadaEm: null }), [])
})

test('grupo de 1 CNPJ: a pasta do CNPJ e, depois, a de antes do #628, que era por grupo', () => {
  assert.deepEqual(caminhosDaLogo({ cnpjGrupoId: CNPJ_1, grupoId: GRUPO, totalDeCnpjsDoGrupo: 1, logoEnviadaEm: ENVIADA }), [caminhoLogoDanfe(CNPJ_1), caminhoLogoDanfe(GRUPO)])
})

test('grupo com 2 ou mais CNPJs: só a pasta do CNPJ, porque a por grupo pode ser de qualquer um', () => {
  for (const total of [2, 3]) {
    assert.deepEqual(caminhosDaLogo({ cnpjGrupoId: CNPJ_1, grupoId: GRUPO, totalDeCnpjsDoGrupo: total, logoEnviadaEm: ENVIADA }), [caminhoLogoDanfe(CNPJ_1)], `${total} CNPJs`)
  }
})

/** O Storage de mentira devolve o que o `createSignedUrls` devolve: por caminho, sem `signedUrl` (e com `error`) para o objeto que não existe. */
function storage(existentes: string[]) {
  const chamadas: string[][] = []
  return {
    chamadas,
    assinar: async (caminhos: string[]) => {
      chamadas.push(caminhos)
      return caminhos.map(path => existentes.includes(path)
        ? { error: null, path, signedURL: `/object/sign/logos-danfe/${path}?token=t`, signedUrl: `https://storage.teste.invalid/object/sign/logos-danfe/${path}?token=t` }
        : { error: 'objeto inexistente', path, signedURL: null, signedUrl: null })
    },
  }
}

const link = (pasta: string) => `https://storage.teste.invalid/object/sign/logos-danfe/${caminhoLogoDanfe(pasta)}?token=t`

test('um pedido ao Storage para todos os CNPJs; cada um fica com o link da própria pasta, mesmo que a do grupo também exista', async () => {
  const s = storage([caminhoLogoDanfe(CNPJ_1), caminhoLogoDanfe(GRUPO), caminhoLogoDanfe(CNPJ_2)])
  const links = await linksDasLogos([
    { cnpjGrupoId: CNPJ_1, caminhosDaLogo: [caminhoLogoDanfe(CNPJ_1), caminhoLogoDanfe(GRUPO)] },
    { cnpjGrupoId: CNPJ_2, caminhosDaLogo: [caminhoLogoDanfe(CNPJ_2)] },
  ], s.assinar)
  assert.deepEqual(s.chamadas, [[caminhoLogoDanfe(CNPJ_1), caminhoLogoDanfe(GRUPO), caminhoLogoDanfe(CNPJ_2)]])
  assert.deepEqual([...links], [[CNPJ_1, link(CNPJ_1)], [CNPJ_2, link(CNPJ_2)]])
})

test('sem o objeto do CNPJ, vale o do grupo; sem nenhum dos dois, o CNPJ fica sem link', async () => {
  const s = storage([caminhoLogoDanfe(GRUPO)])
  const links = await linksDasLogos([
    { cnpjGrupoId: CNPJ_1, caminhosDaLogo: [caminhoLogoDanfe(CNPJ_1), caminhoLogoDanfe(GRUPO)] },
    { cnpjGrupoId: CNPJ_2, caminhosDaLogo: [caminhoLogoDanfe(CNPJ_2)] },
  ], s.assinar)
  assert.deepEqual([...links], [[CNPJ_1, link(GRUPO)]])
})

test('nenhuma logo enviada: o Storage nem é chamado', async () => {
  const s = storage([])
  assert.equal((await linksDasLogos([{ cnpjGrupoId: CNPJ_1, caminhosDaLogo: [] }], s.assinar)).size, 0)
  assert.deepEqual(s.chamadas, [])
})

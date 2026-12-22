// Teste de unidade do lote de estados de prontidão (#628, PR20). O banco só entra pela fronteira (`execute` devolve as
// linhas): a consulta SQL não roda aqui, quem a roda é o `grupo-emissor.db.test.ts`. O A1 é único por `cnpj_grupo_id`
// (0239), então o banco real devolve uma linha por CNPJ; a linha a mais é o que só o banco falso produz.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estadoDoCnpjParaEmitir, estadosDosCnpjsParaEmitir, faltasDe, type EstadoDoCnpjParaEmitir, type ParDoCnpj } from './grupo-emissor'

type Executor = NonNullable<Parameters<typeof estadosDosCnpjsParaEmitir>[1]>
/** Uma linha como o Postgres devolve: as sete colunas da consulta; sem A1, as do A1 vêm nulas, e sem regra a classificação vem nula. */
type Linha = {
  temA1: boolean; titular: string | null; validoAte: string | null; valido: boolean | null; empresa: boolean; regra: boolean; classTribIbsCbs: string | null
}

const comA1 = (titular: string): Linha => ({ temA1: true, titular, validoAte: '2027-06-30', valido: true, empresa: true, regra: true, classTribIbsCbs: '000001' })
const semA1: Linha = { temA1: false, titular: null, validoAte: null, valido: null, empresa: false, regra: false, classTribIbsCbs: null }

/** `execute` devolve o resultado do `pg` (`QueryResult`) com estas linhas, qualquer que seja a consulta. */
const bancoQueDevolve = (rows: Linha[]) => ({
  execute: async () => ({ command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows }),
}) as unknown as Executor

const PRIMEIRO: ParDoCnpj = { grupoId: '00000000-0000-4000-8000-0000000000a1', cnpjGrupoId: '00000000-0000-4000-8000-0000000000c1' }
const SEGUNDO: ParDoCnpj = { grupoId: '00000000-0000-4000-8000-0000000000a1', cnpjGrupoId: '00000000-0000-4000-8000-0000000000c2' }

test('mais linhas que CNPJs (dois A1 no primeiro): recusa, em vez de dar ao segundo o estado de outra linha', async () => {
  const doisA1NoPrimeiro = bancoQueDevolve([comA1('A1 velho'), comA1('A1 novo'), semA1])
  await assert.rejects(estadosDosCnpjsParaEmitir([PRIMEIRO, SEGUNDO], doisA1NoPrimeiro), /3 linhas para 2 CNPJs/)
})

test('estado de um CNPJ só: duas linhas para ele recusam, sem pegar a primeira em silêncio', async () => {
  const doisA1 = bancoQueDevolve([comA1('A1 velho'), comA1('A1 novo')])
  await assert.rejects(estadoDoCnpjParaEmitir(PRIMEIRO.grupoId, PRIMEIRO.cnpjGrupoId, doisA1), /2 linhas para 1 CNPJ\b/)
})

test('uma linha por CNPJ: um estado por CNPJ, cada um com a linha da sua posição', async () => {
  const estados = await estadosDosCnpjsParaEmitir([PRIMEIRO, SEGUNDO], bancoQueDevolve([comA1('A1 do primeiro'), semA1]))
  assert.deepEqual(estados, [
    { a1: { titular: 'A1 do primeiro', validoAte: '2027-06-30', valido: true }, empresa: true, regra: true, classificacaoIbsCbs: true },
    { a1: null, empresa: false, regra: false, classificacaoIbsCbs: false },
  ])
})

test('regra com classificação nula, em branco ou fora do formato: o estado diz que a classificação não vale; com 6 números, vale', async () => {
  const doBanco = (classTribIbsCbs: string | null) => bancoQueDevolve([{ ...comA1('A1'), classTribIbsCbs }])
  for (const [classTribIbsCbs, vale] of [[null, false], ['', false], ['00001', false], ['00000A', false], ['000001', true]] as const) {
    const [estado] = await estadosDosCnpjsParaEmitir([PRIMEIRO], doBanco(classTribIbsCbs))
    assert.equal(estado.regra, true, `regra existe com ${JSON.stringify(classTribIbsCbs)}`)
    assert.equal(estado.classificacaoIbsCbs, vale, JSON.stringify(classTribIbsCbs))
  }
})

const pronto: EstadoDoCnpjParaEmitir = {
  a1: { titular: 'A1', validoAte: '2027-06-30', valido: true }, empresa: true, regra: true, classificacaoIbsCbs: true,
}

test('faltasDe: regra sem classificação falta só a classificação; sem regra falta só a regra', () => {
  assert.deepEqual(faltasDe(pronto), [])
  assert.deepEqual(faltasDe({ ...pronto, classificacaoIbsCbs: false }), ['sem classificação tributária do IBS/CBS na regra fiscal'])
  // Sem regra não há classificação para cobrar: a falta é uma só, a da regra.
  assert.deepEqual(faltasDe({ ...pronto, regra: false, classificacaoIbsCbs: false }), ['sem regra fiscal'])
  assert.deepEqual(
    faltasDe({ a1: null, empresa: false, regra: true, classificacaoIbsCbs: false }),
    ['sem certificado A1 válido', 'sem empresa na Nota Gateway', 'sem classificação tributária do IBS/CBS na regra fiscal'],
  )
})

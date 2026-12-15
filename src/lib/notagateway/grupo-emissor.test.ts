// Teste de unidade do lote de estados de prontidão (#628, PR20). O banco só entra pela fronteira (`execute` devolve as
// linhas): a consulta SQL não roda aqui, quem a roda é o `grupo-emissor.db.test.ts`. Hoje `certificados_digitais.grupo_id`
// é único e o banco real devolve uma linha por CNPJ; a linha a mais é o que a etapa B do #628 (chave do A1) pode causar, e
// no banco de teste só o banco falso a produz.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estadoDoCnpjParaEmitir, estadosDosCnpjsParaEmitir, type ParDoCnpj } from './grupo-emissor'

type Executor = NonNullable<Parameters<typeof estadosDosCnpjsParaEmitir>[1]>
/** Uma linha como o Postgres devolve: as seis colunas da consulta; sem A1, as do A1 vêm nulas. */
type Linha = { temA1: boolean; titular: string | null; validoAte: string | null; valido: boolean | null; empresa: boolean; regra: boolean }

const comA1 = (titular: string): Linha => ({ temA1: true, titular, validoAte: '2027-06-30', valido: true, empresa: true, regra: true })
const semA1: Linha = { temA1: false, titular: null, validoAte: null, valido: null, empresa: false, regra: false }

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
    { a1: { titular: 'A1 do primeiro', validoAte: '2027-06-30', valido: true }, empresa: true, regra: true },
    { a1: null, empresa: false, regra: false },
  ])
})

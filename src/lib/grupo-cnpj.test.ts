import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acharCnpjNaLista, cnpjTem14Digitos, ehCnpjEmOutroGrupo, escolherCnpjDoGrupo, escolherCnpjPeloTitular, grupoTemVariosCnpjs, somenteDigitos, unicoOuNada } from './grupo-cnpj'

// Linha da lista cujo CNPJ tem os mesmos 14 dígitos (com ou sem máscara); nulo, vazio, com outro tamanho ou fora da lista dão nada.
test('acha a linha do CNPJ na lista, com ou sem máscara; nulo, vazio, 13 dígitos e fora da lista dão nada', () => {
  const lista = [{ id: 'cg-1', cnpj: '57.113.017/0001-72' }, { id: 'cg-2', cnpj: '63009605000163' }]
  assert.deepEqual(acharCnpjNaLista(lista, '57113017000172'), lista[0])
  assert.deepEqual(acharCnpjNaLista(lista, '63.009.605/0001-63'), lista[1])
  assert.equal(acharCnpjNaLista(lista, null), null)
  assert.equal(acharCnpjNaLista(lista, undefined), null)
  assert.equal(acharCnpjNaLista(lista, ''), null)
  assert.equal(acharCnpjNaLista(lista, '5711301700017'), null)
  assert.equal(acharCnpjNaLista(lista, '99888777000166'), null)
})

// Grupo com 2 ou mais CNPJs pede o CNPJ comprador na Entrada e na tela; com 0 ou 1 não pede.
test('grupo tem vários CNPJs só a partir de 2', () => {
  assert.equal(grupoTemVariosCnpjs([]), false)
  assert.equal(grupoTemVariosCnpjs([{ id: 'cg-1' }]), false)
  assert.equal(grupoTemVariosCnpjs([{ id: 'cg-1' }, { id: 'cg-2' }]), true)
})

// O CNPJ recebido pode vir com máscara diferente da do cadastro do grupo.
// Comparar por dígitos faz os dois se encontrarem em qualquer das duas grafias.
test('máscaras diferentes do mesmo CNPJ viram a mesma chave', () => {
  assert.equal(somenteDigitos('57.113.017/0001-72'), '57113017000172')
  assert.equal(somenteDigitos('57113017000172'), '57113017000172')
  assert.equal(somenteDigitos(' 63.009.605 / 0001-63 '), '63009605000163')
})

test('CNPJs diferentes continuam diferentes', () => {
  assert.notEqual(somenteDigitos('57.113.017/0001-72'), somenteDigitos('63.009.605/0001-63'))
})

// Cadastro com 13 ou 15 números, ou só texto, não vira CNPJ do grupo.
test('CNPJ de cadastro tem 14 números, com ou sem pontuação', () => {
  assert.equal(cnpjTem14Digitos('11.111.111/0001-11'), true)
  assert.equal(cnpjTem14Digitos(' 11111111000111 '), true)
  assert.equal(cnpjTem14Digitos('1111111100011'), false)
  assert.equal(cnpjTem14Digitos('111111110001111'), false)
  assert.equal(cnpjTem14Digitos(''), false)
  assert.equal(cnpjTem14Digitos('CNPJ principal'), false)
})

// Desempate da busca na Conta, função pura (o caso com banco fica em grupo-cnpjs-leitura.db.test.ts): zero ou dois candidatos não escolhem ninguém.
test('só um candidato é escolhido; zero ou dois devolvem nada', () => {
  assert.equal(unicoOuNada(['a']), 'a')
  assert.equal(unicoOuNada([]), null)
  assert.equal(unicoOuNada(['a', 'b']), null)
})

// Escolha do CNPJ, função pura: o escolhido do grupo, o único quando não há escolha, nada nos outros casos.
// Escolha vazia ('') não é ausência aqui: quem chama troca por undefined antes.
test('escolha do CNPJ: a escolhida do grupo, o único sem escolha, e nada com 2 sem escolha ou fora do grupo', () => {
  const dois = [{ id: 'cg-1' }, { id: 'cg-2' }]
  const um = [{ id: 'cg-1' }]
  assert.deepEqual(escolherCnpjDoGrupo(dois, 'cg-2'), { ok: true, cnpj: { id: 'cg-2' } })
  assert.deepEqual(escolherCnpjDoGrupo(dois, 'cg-9'), { ok: false, motivo: 'fora' })
  assert.deepEqual(escolherCnpjDoGrupo(dois, undefined), { ok: false, motivo: 'varios' })
  assert.deepEqual(escolherCnpjDoGrupo(um, undefined), { ok: true, cnpj: { id: 'cg-1' } })
  assert.deepEqual(escolherCnpjDoGrupo(um, 'cg-2'), { ok: false, motivo: 'fora' })
  assert.deepEqual(escolherCnpjDoGrupo(um, ''), { ok: false, motivo: 'fora' })
  assert.deepEqual(escolherCnpjDoGrupo([], undefined), { ok: false, motivo: 'nenhum' })
})

// O índice único de cnpjs_grupo (0232) diz de quem é a violação; o Drizzle embrulha o erro do banco em cause.
test('reconhece a violação do índice de CNPJ único do grupo', () => {
  assert.equal(ehCnpjEmOutroGrupo({ cause: { code: '23505', constraint: 'cnpjs_grupo_cnpj_unico' } }), true)
})

test('outro índice, outro código ou erro sem causa não são CNPJ em outro grupo', () => {
  assert.equal(ehCnpjEmOutroGrupo({ cause: { code: '23505', constraint: 'cnpjs_grupo_grupo_cnpj_key' } }), false)
  assert.equal(ehCnpjEmOutroGrupo({ cause: { code: '23514', constraint: 'cnpjs_grupo_cnpj_unico' } }), false)
  assert.equal(ehCnpjEmOutroGrupo(new Error('cnpjs_grupo_cnpj_unico')), false)
  assert.equal(ehCnpjEmOutroGrupo(null), false)
})

// O titular do Mercado Pago escolhe o CNPJ da linha num grupo de 2 ou mais CNPJs; com 1, o único vale, titular ou não.
test('escolha pelo titular: sem CNPJ não escolhe; com 1, o único vale com titular de fora ou sem titular', () => {
  const um = [{ id: 'cg-1', cnpj: '11222333000181' }]
  assert.deepEqual(escolherCnpjPeloTitular([], '11222333000181'), { ok: false, motivo: 'nenhum' })
  assert.deepEqual(escolherCnpjPeloTitular(um, '99888777000166'), { ok: true, cnpj: um[0] })
  assert.deepEqual(escolherCnpjPeloTitular(um, null), { ok: true, cnpj: um[0] })
})

test('escolha pelo titular: com 2 ou mais, o de dígitos iguais ao titular (com ou sem máscara); titular de fora ou nulo não escolhe', () => {
  const dois = [{ id: 'cg-a', cnpj: '11.222.333/0001-81' }, { id: 'cg-b', cnpj: '44555666000177' }]
  assert.deepEqual(escolherCnpjPeloTitular(dois, '44555666000177'), { ok: true, cnpj: dois[1] })
  assert.deepEqual(escolherCnpjPeloTitular(dois, '44.555.666/0001-77'), { ok: true, cnpj: dois[1] })
  assert.deepEqual(escolherCnpjPeloTitular(dois, '11222333000181'), { ok: true, cnpj: dois[0] })
  assert.deepEqual(escolherCnpjPeloTitular(dois, '99888777000166'), { ok: false, motivo: 'fora' })
  assert.deepEqual(escolherCnpjPeloTitular(dois, null), { ok: false, motivo: 'fora' })
})

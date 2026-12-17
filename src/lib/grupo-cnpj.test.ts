import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  acharCnpjNaLista, cnpjTem14Digitos, cnpjUnicoAtivo, ehRecusaDoCnpj, escolherCnpjDoGrupo, escolherCnpjPeloTitular, FRASE_CNPJ_EM_OUTRO_GRUPO, FRASE_CNPJ_INVALIDO,
  FRASE_CNPJ_JA_E_DO_GRUPO, FRASE_CNPJ_JA_NA_LISTA, FRASE_CNPJ_NAO_ENCONTRADO, FRASE_UM_CNPJ_SO, grupoTemVariosCnpjs, regrasDaLojaNova, rotuloDoCnpj, somenteDigitos, unicoOuNada,
} from './grupo-cnpj'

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

// PIX e Despesas (#634): o CNPJ do grupo é o único ATIVO da lista; com 0 ou 2 ou mais ativos não há, e nenhuma conta entra sozinha.
test('CNPJ único ativo: o único ativo vale (mesmo com um desativado ao lado); nenhum ativo ou 2 ou mais não dão nada', () => {
  const a = { cnpj: '11222333000181', ativo: true }
  const b = { cnpj: '44555666000122', ativo: true }
  assert.equal(cnpjUnicoAtivo([]), null)
  assert.equal(cnpjUnicoAtivo([a]), '11222333000181')
  assert.equal(cnpjUnicoAtivo([{ ...a, ativo: false }]), null)
  assert.equal(cnpjUnicoAtivo([a, b]), null)
  assert.equal(cnpjUnicoAtivo([a, { ...b, ativo: false }]), '11222333000181')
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

// As telas de Novo Grupo e Nova loja reconhecem por estas frases a recusa sobre o número digitado e marcam o campo CNPJ (como o ehRecusaDoMp, no Mercado Pago).
test('recusa sobre o número do CNPJ: dígito errado, de outro grupo e já deste grupo (nas duas telas); as outras frases, também as que citam o CNPJ, não', () => {
  for (const frase of [FRASE_CNPJ_INVALIDO, FRASE_CNPJ_EM_OUTRO_GRUPO, FRASE_CNPJ_JA_E_DO_GRUPO, FRASE_CNPJ_JA_NA_LISTA]) assert.equal(ehRecusaDoCnpj(frase), true, frase)
  for (const frase of [FRASE_CNPJ_NAO_ENCONTRADO, FRASE_UM_CNPJ_SO, 'Preencha nome, cidade e endereço da loja', 'Conta não encontrada']) {
    assert.equal(ehRecusaDoCnpj(frase), false, frase)
  }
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

// Loja nova, função pura que a tela (Nova loja) e o servidor (criarLoja) dividem: o CD só existe com a chave do grupo ligada, e o CNPJ
// novo só com a chave ligada ou num grupo que ainda não tem CNPJ (a 1ª loja traz o dele).
test('loja nova: CD só com a chave ligada', () => {
  for (const qtd of [0, 1, 3]) {
    assert.equal(regrasDaLojaNova(false, qtd).aceitaCd, false, `chave desligada, ${qtd} CNPJs`)
    assert.equal(regrasDaLojaNova(true, qtd).aceitaCd, true, `chave ligada, ${qtd} CNPJs`)
  }
})

test('loja nova: CNPJ novo com a chave ligada, ou na chave desligada só se o grupo ainda não tem CNPJ', () => {
  assert.equal(regrasDaLojaNova(false, 0).aceitaCnpjNovo, true)
  assert.equal(regrasDaLojaNova(false, 1).aceitaCnpjNovo, false)
  assert.equal(regrasDaLojaNova(false, 2).aceitaCnpjNovo, false)
  for (const qtd of [0, 1, 3]) assert.equal(regrasDaLojaNova(true, qtd).aceitaCnpjNovo, true, `chave ligada, ${qtd} CNPJs`)
})

test('rótulo do CNPJ: razão social e CNPJ formatado, ou só o CNPJ quando não há razão social', () => {
  assert.equal(rotuloDoCnpj({ cnpj: '45997418000153', razaoSocial: ' Horizonte Veículos Ltda. ' }), 'Horizonte Veículos Ltda. · 45.997.418/0001-53')
  assert.equal(rotuloDoCnpj({ cnpj: '45997418000153', razaoSocial: null }), '45.997.418/0001-53')
  assert.equal(rotuloDoCnpj({ cnpj: '45.997.418/0001-53', razaoSocial: '  ' }), '45.997.418/0001-53')
})

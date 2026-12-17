// Regras puras da numeração da NF-e no painel do CNPJ (#628, PR11a).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conferirNumeracaoDeProducao, confirmouTudo, sugestaoDaNumeracao, validarNumeracaoPedida } from './numeracao'

test('homologação sem numeração configurada: sugere série 2, número 1', () => {
  assert.deepEqual(sugestaoDaNumeracao('Homologacao', null), { serie: '2', proximoNumero: 1 })
})

test('homologação já configurada: não sugere nada', () => {
  assert.equal(sugestaoDaNumeracao('Homologacao', { serie: '9', proximoNumero: 40 }), null)
})

test('produção, configurada ou não, nunca recebe sugestão: o número de produção não se adivinha', () => {
  assert.equal(sugestaoDaNumeracao('Producao', null), null)
  assert.equal(sugestaoDaNumeracao('Producao', { serie: '1', proximoNumero: 40 }), null)
})

// ─── Gravação (PR11b): o que o servidor aceita pedir e o que ele manda confirmar ─────────────────────────────────────────────

const FRASE_SERIE = 'A série vai de 1 a 889.'
const FRASE_NUMERO = 'O número vai de 1 a 999.999.999.'

test('F5: série de 1 a 889 e número de 1 a 999.999.999 passam, com a série sem zeros à esquerda', () => {
  assert.deepEqual(validarNumeracaoPedida('1', 1), { ok: true, numeracao: { serie: '1', proximoNumero: 1 } })
  assert.deepEqual(validarNumeracaoPedida(' 889 ', 999_999_999), { ok: true, numeracao: { serie: '889', proximoNumero: 999_999_999 } })
  assert.deepEqual(validarNumeracaoPedida('002', 123_456_789), { ok: true, numeracao: { serie: '2', proximoNumero: 123_456_789 } })
})

test('F5: série 0, 890, "1a", vazia, com decimal ou que não é texto recusa antes da NG', () => {
  for (const serie of ['0', '000', '890', '1000', '1a', '', ' ', '1.5', '-1', 1, null, undefined]) {
    assert.deepEqual(validarNumeracaoPedida(serie, 10), { ok: false, erro: FRASE_SERIE }, String(serie))
  }
})

test('F5: número 0, 1,5, 1.000.000.000, negativo ou que não é número recusa antes da NG', () => {
  for (const numero of [0, 1.5, 1_000_000_000, -1, NaN, Infinity, '10', null, undefined]) {
    assert.deepEqual(validarNumeracaoPedida('1', numero), { ok: false, erro: FRASE_NUMERO }, String(numero))
  }
})

const aConfirmar = (r: ReturnType<typeof conferirNumeracaoDeProducao>) => { assert.ok('confirmar' in r, JSON.stringify(r)); return r.confirmar }
const em = (o: Partial<Parameters<typeof conferirNumeracaoDeProducao>[0]> = {}) =>
  conferirNumeracaoDeProducao({ numero: 26, serie: '1', maior: 25, atual: { serie: '1', proximoNumero: 26 }, uf: 'MG', ...o })

test('N2: número menor ou igual ao maior usado pelo MOVA na série é recusado, sem opção de confirmar', () => {
  const recusa = (maior: number) => ({ erro: `O número precisa ser maior que ${maior}, o último usado pelo MOVA nesta série.` })
  assert.deepEqual(em({ numero: 25 }), recusa(25))
  assert.deepEqual(em({ numero: 3 }), recusa(25))
  assert.deepEqual(em({ numero: 123_456_788, maior: 123_456_789, atual: null }), recusa(123_456_789))
})

test('N2: o número seguinte ao maior grava sem pedir confirmação', () => {
  assert.deepEqual(em(), { confirmar: [], pulo: null })
  assert.deepEqual(em({ numero: 123_456_790, maior: 123_456_789, atual: { serie: '1', proximoNumero: 123_456_790 } }), { confirmar: [], pulo: null })
})

test('N03b: pulo de vários números pede para inutilizar até o dia 10 do mês seguinte', () => {
  assert.deepEqual(em({ numero: 190 }), {
    confirmar: ['Os números 26 a 189 não têm nota do MOVA. Se não foram usados por outro sistema, precisam ser inutilizados até o dia 10 do mês seguinte.'],
    pulo: { de: 26, ate: 189 },
  })
})

test('N03b: pulo de um número só usa a frase no singular', () => {
  assert.deepEqual(em({ numero: 27 }), {
    confirmar: ['O número 26 não tem nota do MOVA. Se não foi usado por outro sistema, precisa ser inutilizado até o dia 10 do mês seguinte.'],
    pulo: { de: 26, ate: 26 },
  })
})

test('N03b: pulo em AC, BA ou SP diz que o estado não pede inutilização (Ajuste SINIEF 07/05, cláusula 14ª, § 6º)', () => {
  for (const uf of ['AC', 'BA', 'SP', 'sp', ' ba ']) {
    assert.deepEqual(aConfirmar(em({ numero: 190, uf })), ['Os números 26 a 189 não têm nota do MOVA. Neste estado não é preciso inutilizar.'], uf)
  }
  assert.deepEqual(aConfirmar(em({ numero: 27, uf: 'SP' })), ['O número 26 não tem nota do MOVA. Neste estado não é preciso inutilizar.'])
})

test('N03b: UF que a NG não informou usa a frase de quem inutiliza, a dos outros estados', () => {
  assert.match(aConfirmar(em({ numero: 190, uf: null }))[0], /precisam ser inutilizados até o dia 10/)
})

test('N05: 1ª vez em produção (nenhuma nota do MOVA na série) pede confirmação, com a frase da N2 e sem dizer que o Bling é o último número', () => {
  const r = em({ numero: 413, maior: null, atual: { serie: '1', proximoNumero: 413 } })
  assert.deepEqual(r, {
    confirmar: ['Se este CNPJ já emitiu NF-e por outro sistema nesta série, use o número seguinte ao da última nota de lá, ou uma série que ele não usa.'],
    pulo: null,
  })
})

test('N2: número abaixo do próximo da NG, mas acima do maior do MOVA, pede confirmação com o número da NG', () => {
  assert.deepEqual(em({ numero: 27, maior: 26, atual: { serie: '1', proximoNumero: 30 } }), {
    confirmar: ['A Nota Gateway está no número 30. Voltar para 27 pode repetir um número já usado por outro sistema. Confira antes de gravar.'],
    pulo: null,
  })
})

test('N2: voltar e pular na mesma gravação pede as duas confirmações; série diferente da da NG não é "voltar"', () => {
  const r = em({ numero: 28, maior: 25, atual: { serie: '1', proximoNumero: 30 } })
  assert.equal(aConfirmar(r).length, 2)
  assert.ok('pulo' in r && r.pulo !== null)
  assert.deepEqual(r.pulo, { de: 26, ate: 27 })
  assert.deepEqual(em({ numero: 27, maior: 26, atual: { serie: '2', proximoNumero: 30 } }), { confirmar: [], pulo: null })
  assert.deepEqual(em({ numero: 27, maior: 26, atual: null }), { confirmar: [], pulo: null })
})

test('N2: "001" na NG e "1" no pedido são a mesma série para o "voltar"', () => {
  assert.equal(aConfirmar(em({ numero: 27, maior: 26, atual: { serie: '001', proximoNumero: 30 } })).length, 1)
})

test('a confirmação vale só com as frases de agora, em qualquer ordem; sem frase a confirmar, não falta nada', () => {
  assert.equal(confirmouTudo(undefined, []), true)
  assert.equal(confirmouTudo('qualquer coisa', []), true)
  assert.equal(confirmouTudo(['a', 'b'], ['b', 'a']), true)
  for (const confirmado of [undefined, null, 'a', [], ['a'], ['a', 'c'], ['a', 'b', 'c'], [{ a: 1 }, 'b']]) {
    assert.equal(confirmouTudo(confirmado, ['a', 'b']), false, JSON.stringify(confirmado))
  }
})

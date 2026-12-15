import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emailCobranca, emailVencimento } from './mensagens'

const BASE = { tipo: 'mensalidade' as const, responsavel: 'Bruno', loja: 'Loja Centro', grupo: 'Ecomoto Lavras', valor: 1498, vencimento: '2027-04-14', link: 'https://mp.test/x' }

test('e-mail traz valor, vencimento e link', () => {
  const e = emailCobranca(BASE)
  assert.match(e.assunto, /R\$ 1\.498,00, vence em 14\/04\/2027/)
  assert.match(e.texto, /https:\/\/mp\.test\/x/)
  assert.match(e.html, /href="https:\/\/mp\.test\/x"/)
})

test('o e-mail da mensalidade fala da loja e, entre parênteses, do grupo', () => {
  const e = emailCobranca(BASE)
  assert.match(e.texto, /A mensalidade do MOVA da loja Loja Centro \(Ecomoto Lavras\), no valor de R\$ 1\.498,00, vence em 14\/04\/2027\./)
  assert.match(e.html, /A mensalidade do MOVA da loja <strong>Loja Centro<\/strong> \(<strong>Ecomoto Lavras<\/strong>\), no valor de/)
})

test('nome do grupo e da loja vêm escapados no HTML', () => {
  const html = emailCobranca({ ...BASE, grupo: 'A & <b>', loja: 'L & <i>' }).html
  assert.match(html, /A &amp; &lt;b&gt;/)
  assert.match(html, /L &amp; &lt;i&gt;/)
})

test('e-mail do vencimento avisa que vence hoje e quando bloqueia', () => {
  const e = emailVencimento({ responsavel: 'Bruno', loja: 'Loja Centro', grupo: 'Ecomoto Lavras', valor: 499, vencimento: '2027-04-14', link: null })
  assert.match(e.assunto, /vence hoje \(14\/04\/2027\)/)
  assert.match(e.texto, /A mensalidade do MOVA da loja Loja Centro \(Ecomoto Lavras\), de R\$ 499,00, vence hoje\./)
  assert.match(e.texto, /6º dia após o vencimento/)
})

test('e-mail do vencimento leva o link de pagamento quando existe', () => {
  const e = emailVencimento({ responsavel: 'Bruno', loja: 'Loja Centro', grupo: 'Ecomoto Lavras', valor: 499, vencimento: '2027-04-14', link: 'https://mp.test/x' })
  assert.match(e.texto, /https:\/\/mp\.test\/x/)
  assert.match(e.html, /href="https:\/\/mp\.test\/x"/)
})

test('sem link, o e-mail do vencimento manda pagar pelo aviso do MOVA', () => {
  const e = emailVencimento({ responsavel: null, loja: 'L', grupo: 'G', valor: 499, vencimento: '2027-04-14', link: null })
  assert.match(e.texto, /aviso do topo/)
  assert.doesNotMatch(e.html, /href=/)
})

test('e-mail da adesão fala em adesão e que o pagamento libera o acesso, sem falar em mensalidade', () => {
  const e = emailCobranca({ ...BASE, tipo: 'adesao', valor: 399 })
  assert.match(e.assunto, /^Adesão ao MOVA: R\$ 399,00/)
  assert.match(e.texto, /A adesão ao MOVA da loja Loja Centro \(Ecomoto Lavras\), no valor de R\$ 399,00, libera o acesso/)
  assert.doesNotMatch(e.texto + e.assunto, /[Mm]ensalidade/)
  assert.match(e.html, /href="https:\/\/mp\.test\/x"/)
})

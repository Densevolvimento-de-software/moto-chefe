import { test } from 'node:test'
import assert from 'node:assert/strict'
import { montarContratoAdesao, dadosContratoCompletos, motivoBloqueioEnvio, TERMOS, TERMOS_CONFIRMADOS, type DadosContratoAdesao } from './contrato-adesao'

const DADOS: DadosContratoAdesao = {
  razaoSocial: 'ECOMOTO LAVRAS COMERCIO LTDA',
  cnpj: '11222333000181',
  enderecoSede: 'Rua A, 100, Centro, Lavras/MG',
  email: 'contato@ecomoto.com.br',
  responsavelNome: 'Bruno Lima',
  responsavelCpf: '52998224725',
  taxaImplantacao: '999.00',
  valorMensal: '499.00',
}

test('contrato traz licenciante, licenciada formatada e os valores da adesão', () => {
  const html = montarContratoAdesao(DADOS)
  assert.match(html, /INFINITY FIT TREINAMENTO E DESENVOLVIMENTO LTDA/)
  assert.match(html, /13\.481\.112\/0001-53/)
  assert.match(html, /ECOMOTO LAVRAS COMERCIO LTDA, inscrita no CNPJ sob o nº 11\.222\.333\/0001-81/)
  assert.match(html, /representada por Bruno Lima, CPF 529\.982\.247-25/)
  assert.match(html, /mensalidade de R\$ 499,00 por loja/)
  assert.match(html, /Pouso Alegre\/MG/)
})

test('contrato não promete banco de dados próprio nem tem testemunhas', () => {
  const html = montarContratoAdesao(DADOS)
  assert.doesNotMatch(html, /banco de dados (próprio|exclusivo)/i)
  assert.doesNotMatch(html, /Testemunhas/i)
})

test('contrato escapa HTML vindo dos dados do lojista', () => {
  const html = montarContratoAdesao({ ...DADOS, razaoSocial: 'A & B <script>x</script>' })
  assert.match(html, /A &amp; B &lt;script&gt;x&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<script>/)
})

test('dadosContratoCompletos exige todos os campos e valores', () => {
  assert.equal(dadosContratoCompletos(DADOS), true)
  assert.equal(dadosContratoCompletos({ ...DADOS, responsavelCpf: null }), false)
  assert.equal(dadosContratoCompletos({ ...DADOS, valorMensal: null }), false)
})

test('montarContratoAdesao recusa dados incompletos', () => {
  assert.throws(() => montarContratoAdesao({ ...DADOS, email: '' }))
})

test('franqueado MotoChefe: contrato sai com os valores gravados na adesão (799/399)', () => {
  const html = montarContratoAdesao({ ...DADOS, taxaImplantacao: '799.00', valorMensal: '399.00' })
  assert.match(html, /Taxa de implantação: R\$ 799,00/)
  assert.match(html, /mensalidade de R\$ 399,00 por loja/)
})

test('com os termos confirmados, nenhum valor pendente sobra no contrato', () => {
  const pendentes = Object.entries(TERMOS).filter(([, v]) => String(v).includes('[a confirmar'))
  if (TERMOS_CONFIRMADOS) assert.deepEqual(pendentes, [])
  else assert.ok(pendentes.length > 0, 'com valores pendentes, TERMOS_CONFIRMADOS tem de ficar false')
})

test('contrato traz os termos fechados em 17/10/2026', () => {
  const html = montarContratoAdesao(DADOS)
  assert.match(html, /para pagamento por PIX ou boleto\./)
  assert.doesNotMatch(html, /cart[aã]o de cr[eé]dito|cart[aã]o de d[eé]bito/i)
  assert.doesNotMatch(html, /nota fiscal de servi[cç]o/i)
  assert.match(html, /das 9h às 12h e das 14h às 17h, respondendo em até 2 horas úteis/)
  assert.match(html, /backup\) do banco de dados do CLIENTE pelo menos uma vez por dia, mantida por no mínimo 7 dias\. Arquivos anexados/)
  assert.match(html, /limitada ao valor de uma mensalidade/)
  assert.match(html, /antes de completar 6 meses de vigência, paga multa de uma mensalidade/)
})

const ENVIO = { statusAdesao: 'dados_completos' as const, dados: DADOS, jaAssinado: false, producao: true, termosConfirmados: true }

test('envio liberado com dados completos e termos confirmados', () => {
  assert.equal(motivoBloqueioEnvio(ENVIO), null)
})

test('envio recusado sem dados completos', () => {
  assert.match(motivoBloqueioEnvio({ ...ENVIO, statusAdesao: 'pendente' })!, /dados do contrato/)
  assert.match(motivoBloqueioEnvio({ ...ENVIO, dados: { ...DADOS, email: null } })!, /dados do contrato/)
})

test('envio recusado quando a adesão já tem contrato assinado', () => {
  assert.match(motivoBloqueioEnvio({ ...ENVIO, jaAssinado: true })!, /já tem contrato assinado/)
})

test('termos não confirmados travam o envio só na produção', () => {
  assert.match(motivoBloqueioEnvio({ ...ENVIO, termosConfirmados: false })!, /travado na produção/)
  assert.equal(motivoBloqueioEnvio({ ...ENVIO, termosConfirmados: false, producao: false }), null)
})

// Texto novo (#806): a taxa é paga no 1º acesso e libera o sistema; a 1ª mensalidade conta desse
// pagamento. Os contratos já enviados guardam o texto antigo no snapshot.
test('3.4: taxa de implantação paga no primeiro acesso, como condição de liberação do sistema', () => {
  const html = montarContratoAdesao(DADOS)
  assert.ok(html.includes('<p>3.4. Taxa de implantação: R$ 999,00, paga no primeiro acesso do CLIENTE ao sistema. O acesso ao sistema é liberado depois da confirmação desse pagamento.</p>'))
  assert.doesNotMatch(html, /paga junto com a primeira mensalidade/)
})

test('4.1: 1ª mensalidade 30 dias corridos após o pagamento da taxa de implantação; seguintes no mesmo dia, 28 quando 29/30/31', () => {
  const html = montarContratoAdesao(DADOS)
  assert.ok(html.includes('<p>4.1. O CLIENTE paga mensalidade de R$ 499,00 por loja. A primeira mensalidade vence 30 (trinta) dias corridos após a confirmação do pagamento da taxa de implantação, e as seguintes no mesmo dia dos meses subsequentes. Quando esse dia for 29, 30 ou 31, o vencimento passa a ser o dia 28.</p>'))
  assert.doesNotMatch(html, /após o primeiro acesso do CLIENTE/)
})

test('taxa de R$ 0,10 sai no contrato como R$ 0,10', () => {
  assert.match(montarContratoAdesao({ ...DADOS, taxaImplantacao: '0.10' }), /3\.4\. Taxa de implantação: R\$ 0,10, paga no primeiro acesso/)
})

test('dadosContratoCompletos aceita taxa zero (isenção na ficha); taxa negativa e mensalidade zero seguem fora', () => {
  assert.equal(dadosContratoCompletos({ ...DADOS, taxaImplantacao: '0.00' }), true)
  assert.equal(dadosContratoCompletos({ ...DADOS, taxaImplantacao: '-0.01' }), false)
  assert.equal(dadosContratoCompletos({ ...DADOS, valorMensal: '0.00' }), false)
})

test('taxa zero: 3.4 diz que não há taxa, 4.1 conta a 1ª mensalidade do 1º acesso, e o contrato não traz "Taxa de implantação: R$"', () => {
  const html = montarContratoAdesao({ ...DADOS, taxaImplantacao: '0.00' })
  assert.ok(html.includes('<p>3.4. Não há taxa de implantação. O acesso ao sistema é liberado ao fim da implantação.</p>'))
  assert.ok(html.includes('<p>4.1. O CLIENTE paga mensalidade de R$ 499,00 por loja. A primeira mensalidade vence 30 (trinta) dias corridos após o primeiro acesso do CLIENTE ao sistema, e as seguintes no mesmo dia dos meses subsequentes. Quando esse dia for 29, 30 ou 31, o vencimento passa a ser o dia 28.</p>'))
  assert.doesNotMatch(html, /Taxa de implantação: R\$/)
})

// Contrato por loja (#704, ADR-0028): a licença, a mensalidade e o bloqueio são da loja. Contrato já assinado guarda o texto
// antigo no snapshot; este é o texto dos próximos.
test('2.2: a licença cobre a loja contratada; outra loja, do mesmo CNPJ ou grupo, exige contratação própria', () => {
  const html = montarContratoAdesao(DADOS)
  assert.ok(html.includes('<p>2.2. A licença cobre a loja contratada, sem limite de usuários. Outra loja, ainda que do mesmo CNPJ ou grupo, exige contratação própria.</p>'))
  assert.doesNotMatch(html, /um CNPJ e todas as lojas/)
})

test('4.1: a mensalidade é por loja, com e sem taxa de implantação', () => {
  for (const taxaImplantacao of ['999.00', '0.00']) {
    const html = montarContratoAdesao({ ...DADOS, taxaImplantacao })
    assert.match(html, /<p>4\.1\. O CLIENTE paga mensalidade de R\$ 499,00 por loja\. A primeira mensalidade vence/, taxaImplantacao)
    assert.doesNotMatch(html, /por CNPJ/, taxaImplantacao)
  }
})

test('4.5: o bloqueio suspende só a loja em atraso, e as demais lojas do CLIENTE seguem funcionando', () => {
  const html = montarContratoAdesao(DADOS)
  assert.ok(html.includes('<p>4.5. Bloqueio: passados 5 (cinco) dias corridos do vencimento sem pagamento, o acesso da loja em atraso ao sistema será suspenso: quem trabalha nela acessa apenas a tela de pagamento, e as demais lojas do CLIENTE seguem funcionando. Os dados não são apagados, e o acesso volta automaticamente após a confirmação do pagamento.</p>'))
  assert.doesNotMatch(html, /o responsável do CLIENTE acessa apenas a tela de pagamento/)
})

test('envio: taxa zero libera (isenção na ficha); mensalidade zero continua bloqueando', () => {
  assert.equal(motivoBloqueioEnvio({ ...ENVIO, dados: { ...DADOS, taxaImplantacao: '0.00' } }), null)
  assert.match(motivoBloqueioEnvio({ ...ENVIO, dados: { ...DADOS, valorMensal: '0' } })!, /dados do contrato/)
})

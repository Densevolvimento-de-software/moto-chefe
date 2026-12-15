import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  extrairContraparteDaDescricao, bancoEntraNoPix, ehTransferenciaEntreContas,
  tipoDoCreditoConciliavel, nomeDaConta,
} from './mcpai'

// Todas as descrições abaixo foram capturadas ao vivo do mcp.ai em 2026-08-29
// (contas Sicoob/Sicredi do Sul de Minas). O formato muda por banco E por tipo
// de crédito dentro do mesmo banco, por isso cada um vira um caso aqui.

test('Sicoob: PIX recebido de outra instituição — nome no segmento [1]', () => {
  assert.equal(
    extrairContraparteDaDescricao(
      'PIX RECEBIDO - OUTRA IF - Recebimento Pix|@GISELLE BOTELHO VILAS BOAS|@***.206.316-**|@',
    ),
    'GISELLE BOTELHO VILAS BOAS',
  )
})

test('Sicoob: PIX entre contas Sicoob — nome no [2], não no [1] ("Transferência Pix")', () => {
  assert.equal(
    extrairContraparteDaDescricao(
      'TRANSF.RECEBIDA - PIX SICOOB - REM.: PIX MOTORS LTDA|@Transferência Pix|@PIX MOTORS LTDA|@44.810.002 0001-11|@autropelido',
    ),
    'PIX MOTORS LTDA',
  )
})

test('Sicoob: PIX entre contas Sicoob — o REM.: vem truncado, o [2] é mais completo', () => {
  assert.equal(
    extrairContraparteDaDescricao(
      'TRANSF.RECEBIDA - PIX SICOOB - REM.: CENTRO FORMACAO DE CONDUTORES AROU|@Transferência Pix|@CENTRO FORMACAO DE CONDUTORES AROUCA E N|@33.671.080 0001-',
    ),
    'CENTRO FORMACAO DE CONDUTORES AROUCA E N',
  )
})

test('Sicoob: PIX entre contas Sicoob sem os segmentos |@ — cai no REM.:', () => {
  assert.equal(
    extrairContraparteDaDescricao('TRANSF.RECEBIDA - PIX SICOOB - REM.: MARIA RITA FAGUNDES DA SILVA'),
    'MARIA RITA FAGUNDES DA SILVA',
  )
})

test('Sicoob: PIX entre contas Sicoob sem remetente nenhum — null, não inventa nome', () => {
  assert.equal(extrairContraparteDaDescricao('TRANSF.RECEBIDA - PIX SICOOB'), null)
})

test('Sicoob: TED recebida — nome antes do |@, CPF é o [1] e não pode virar pagador', () => {
  assert.equal(
    extrairContraparteDaDescricao('CRÉD.TED-STR - BRUNO BUENO|@012.208.566-30|@CODIGO TED: T1082750046'),
    'BRUNO BUENO',
  )
})

test('Sicoob: TED com segmento extra depois do código', () => {
  assert.equal(
    extrairContraparteDaDescricao('CRÉD.TED-STR - LUIS PAULO FABRIS|@062.208.566-30|@CODIGO TED: T1082750046|@123456789012'),
    'LUIS PAULO FABRIS',
  )
})

// ─── Débitos: mesma função é usada pelo Importar do Banco (/despesas). Estes
// casos existem pra travar que as regras novas de crédito não mudaram nada lá.

test('Sicoob: PIX emitido (débito) continua lendo o segmento [1]', () => {
  assert.equal(
    extrairContraparteDaDescricao('PIX EMITIDO OUTRA IF - Pagamento Pix|@09.089.839 0001-12|@LAIOUNS IMPORTACAO E EXPORTACAO LTDA|@'),
    '09.089.839 0001-12',
  )
})

test('Sicredi: recebimento continua no formato sem |@', () => {
  assert.equal(
    extrairContraparteDaDescricao('RECEBIMENTO PIX 12345678000199 SAINT E A P S LTDA.'),
    'SAINT E A P S LTDA.',
  )
})

test('descrição vazia ou nula', () => {
  assert.equal(extrairContraparteDaDescricao(null), null)
  assert.equal(extrairContraparteDaDescricao(''), null)
})

test('Stone: TED recebida no formato de pipes', () => {
  assert.equal(
    extrairContraparteDaDescricao('Transferência | TED | MILTON DONIZETI FERREIRA'),
    'MILTON DONIZETI FERREIRA',
  )
})

test('Stone: PIX recebido no formato de pipes', () => {
  assert.equal(
    extrairContraparteDaDescricao('Transferência | Pix | LIDIA FERREIRA DO LAGO'),
    'LIDIA FERREIRA DO LAGO',
  )
})

test('Stone: PIX enviado (débito) — contraparte no último segmento', () => {
  assert.equal(
    extrairContraparteDaDescricao('Transferência | Pix | ECOMOV MOBILIDADE LTDA'),
    'ECOMOV MOBILIDADE LTDA',
  )
})

// ─── Quais contas do grupo entram em cada módulo ─────────────────────────────
// Até 29/08/2026 existia UMA lista só, aplicada antes de baixar as transações,
// e ela servia os dois módulos. Criada pra tirar a Sicredi do Sul de Minas do
// /pix, ela tirou a conta das despesas junto: R$ 1.051.359 em 72 débitos nunca
// apareceram no Importar do Banco. Agora cada módulo tem a sua regra.

test('PIX: Sicredi do Sul de Minas continua fora — não é conta de receber venda', () => {
  assert.equal(bancoEntraNoPix('Sicredi Empresas', '57.113.017/0001-72'), false)
  assert.equal(bancoEntraNoPix('Sicoob Empresas', '57.113.017/0001-72'), true)
})

// #632 (PR5b): o Editar Grupo grava `grupos.cnpj` só com dígitos (o número vem da linha de cnpjs_grupo); a trava tem de valer igual.
test('PIX: a Sicredi do Sul de Minas segue fora com o CNPJ do grupo só em dígitos, e a trava não pega o de outro grupo', () => {
  assert.equal(bancoEntraNoPix('Sicredi Empresas', '57113017000172'), false)
  assert.equal(bancoEntraNoPix('Sicoob Empresas', '57113017000172'), true)
  assert.equal(bancoEntraNoPix('Sicredi Empresas', '63009605000163'), true)
})

test('PIX: a Sicredi da BH entra — a trava é só do Sul de Minas', () => {
  assert.equal(bancoEntraNoPix('Sicredi Empresas', '63.009.605/0001-63'), true)
})

test('PIX: maquininha entra — PIX de cliente cai na conta da Stone/InfinitePay', () => {
  assert.equal(bancoEntraNoPix('Stone Pagamentos Empresas', '57.113.017/0001-72'), true)
  assert.equal(bancoEntraNoPix('InfinitePay Empresas', '57.113.017/0001-72'), true)
})

// ── ehTransferenciaEntreContas ───────────────────────────────────────────────
// Descrições capturadas ao vivo na conta Sicoob do Sul de Minas em 24-27/08/2026.

test('transferência entre contas correntes do Sicoob entra na conciliação (NF 2284)', () => {
  assert.equal(ehTransferenciaEntreContas('CRED.TRANSF.CONTAS INTERCREDIS'), true)
})

test('resgate da poupança e depósito em espécie continuam fora', () => {
  assert.equal(ehTransferenciaEntreContas('CRÉD.TRANSF.POUPANÇA INTERCREDIS'), false)
  assert.equal(ehTransferenciaEntreContas('DEP.DINHEIRO - INTERCREDIS - NOME: MOTOCHEFE SUL DE MINAS LTDA|@CPF CNPJ'), false)
  assert.equal(ehTransferenciaEntreContas(null), false)
})

// ── tipoDoCreditoConciliavel ─────────────────────────────────────────────────
// Formato da conta de Londrina (#861), conferido no mcp.ai em 12/11/2026: o PIX
// recebido vem com operationType vazio e o "PIX" só na categoria.

test('PIX: crédito com operação vazia e categoria "Transfer - PIX" entra como PIX (Londrina, #861)', () => {
  assert.equal(tipoDoCreditoConciliavel({ tipo: 'CREDIT', operationType: null, categoria: 'Transfer - PIX' }), 'PIX')
})

test('PIX: débito com categoria "Transfer - PIX" continua fora', () => {
  assert.equal(tipoDoCreditoConciliavel({ tipo: 'DEBIT', operationType: null, categoria: 'Transfer - PIX' }), null)
})

test('PIX: crédito com operação vazia e outra categoria continua fora', () => {
  assert.equal(tipoDoCreditoConciliavel({ tipo: 'CREDIT', operationType: null, categoria: 'Transfer - Internal' }), null)
  assert.equal(tipoDoCreditoConciliavel({ tipo: 'CREDIT', operationType: null, categoria: null }), null)
})

test('PIX: operação informada manda; a categoria não solta o que o banco marcou como outra coisa', () => {
  assert.equal(tipoDoCreditoConciliavel({ tipo: 'CREDIT', operationType: 'PIX' }), 'PIX')
  assert.equal(tipoDoCreditoConciliavel({ tipo: 'CREDIT', operationType: 'TED' }), 'TED')
  assert.equal(tipoDoCreditoConciliavel({ tipo: 'CREDIT', operationType: 'OUTROS', categoria: 'Transfer - PIX' }), null)
})

test('PIX: transferência entre contas do Sicoob segue entrando como TRANSF', () => {
  assert.equal(
    tipoDoCreditoConciliavel({ tipo: 'CREDIT', operationType: 'OUTROS', descricao: 'CRED.TRANSF.CONTAS INTERCREDIS' }),
    'TRANSF',
  )
})

// ── nomeDaConta ──────────────────────────────────────────────────────────────

test('conta com "bank" mantém o nome de sempre (as listas por CNPJ dependem dele)', () => {
  assert.equal(nomeDaConta({ bank: 'Sicoob Empresas', marketingName: 'Outro', name: 'Outro' }), 'Sicoob Empresas')
})

// Na conta de Londrina o marketingName traz agência e conta: não pode virar o nome (nem ir para o log).
test('conta sem "bank" usa o name, não o marketingName com agência e conta (Londrina, #861)', () => {
  assert.equal(
    nomeDaConta({ bank: null, marketingName: 'Agência: 1 | Conta: 0000000-0', name: 'Conta Corrente com Invest Fácil' }),
    'Conta Corrente com Invest Fácil',
  )
})

test('conta só com marketingName ainda tem nome', () => {
  assert.equal(nomeDaConta({ marketingName: 'Banco X Empresas' }), 'Banco X Empresas')
})

test('conta sem nenhum nome não fica vazia (a coluna banco é obrigatória)', () => {
  assert.equal(nomeDaConta({}), 'Banco não informado')
})

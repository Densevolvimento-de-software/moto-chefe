import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CAMINHOS_DE_EMPRESA_JSON, CEP_NO_LUGAR_DE_CIDADE, COLUNAS, COLUNAS_DE_VOCABULARIO, criadaPorMigracao, JSON_COLUNAS, tipoFalsoDaChavePix,
} from './anonimizacao-catalogo'
import { dividirCaminhoLista } from './anonimizacao-lista'

test('tipoFalsoDaChavePix: tipo conhecido vira o falso do tipo; o resto vira chave aleatória', () => {
  assert.equal(tipoFalsoDaChavePix('email'), 'email')
  assert.equal(tipoFalsoDaChavePix('cpf'), 'doc')
  assert.equal(tipoFalsoDaChavePix('cnpj'), 'doc')
  assert.equal(tipoFalsoDaChavePix('celular'), 'tel')
  assert.equal(tipoFalsoDaChavePix('telefone'), 'tel')
  assert.equal(tipoFalsoDaChavePix('aleatoria'), 'pix_aleatoria')
  assert.equal(tipoFalsoDaChavePix('evp'), 'pix_aleatoria')
  assert.equal(tipoFalsoDaChavePix(null), 'pix_aleatoria')
})

test('cnpjs_grupo.email_contador tem a mesma regra de grupos.email_contador (0227 copia uma na outra)', () => {
  assert.deepEqual(COLUNAS['cnpjs_grupo.email_contador'], COLUNAS['grupos.email_contador'])
})

test('o id da conexão do mcp.ai (item_mcpai, 0264) é id externo, como o id da conta: a cópia do staging não leva o valor real', () => {
  assert.deepEqual(COLUNAS['open_finance_contas.item_mcpai'], { k: 'mapa', tipo: 'id_externo' })
  assert.deepEqual(COLUNAS['open_finance_contas.item_mcpai'], COLUNAS['open_finance_contas.conta_mcpai'])
})

test('a observação da saída do banco (0266) é texto livre, como a observação de contas_pagar: a cópia do staging não leva o texto do operador', () => {
  assert.deepEqual(COLUNAS['despesas_open_finance.observacao'], { k: 'texto' })
  assert.deepEqual(COLUNAS['despesas_open_finance.observacao'], COLUNAS['contas_pagar.observacao'])
})

test('toda coluna observacao* declarada no schema do Drizzle tem regra no catálogo', () => {
  const schema = readFileSync(join(process.cwd(), 'src/lib/db/schema.ts'), 'utf8')
  const semRegra: string[] = []
  let tabela = ''
  for (const linha of schema.split('\n')) {
    tabela = linha.match(/pgTable\(\s*'([a-z0-9_]+)'/)?.[1] ?? tabela
    const coluna = linha.match(/text\('(observacao[a-z0-9_]*)'\)/)?.[1]
    if (coluna && !COLUNAS[`${tabela}.${coluna}`]) semRegra.push(`${tabela}.${coluna}`)
  }
  assert.deepEqual(semRegra, [])
})

test('chassi da OS e do cupom ficam mantidos por decisão, com motivo', () => {
  for (const chave of ['ordens_servico.chassi_os', 'cupons_revisao.chassi']) {
    const regra = COLUNAS[chave]
    assert.equal(regra.k, 'manter')
    assert.ok(regra.k === 'manter' && regra.motivo.length > 0)
  }
})

test('todo caminho de JSON usa uma ação conhecida', () => {
  const conhecidas = new Set(['mapa', 'fixo', 'texto', 'remover'])
  for (const [chave, acoes] of Object.entries(JSON_COLUNAS)) {
    for (const a of acoes) assert.ok(conhecidas.has(a.acao.k), `${chave} ${a.caminho.join('.')}`)
  }
})

test('cidade: o nome do município fica; só valor com forma de CEP é trocado', () => {
  for (const chave of ['clientes.cidade', 'vendas.cliente_cidade']) {
    const regra = COLUNAS[chave]
    assert.ok(regra.k === 'mapa_se' && regra.tipo === 'cep', chave)
  }
  const re = new RegExp(CEP_NO_LUGAR_DE_CIDADE)
  for (const v of ['30140000', '30140-000']) assert.match(v, re)
  for (const v of ['Nova Lima', 'Belo Horizonte', '3014000', '301400001']) assert.doesNotMatch(v, re)
})

test('listas de pagamento: porNome é removido de cada item nas quatro colunas', () => {
  const caminhos: [string, string[]][] = [
    ['vendas.pagamentos', ['*', 'conciliadoManual', 'porNome']],
    ['ordens_servico.pagamentos', ['*', 'conciliadoManual', 'porNome']],
    ['vendas_pecas.pagamentos', ['*', 'conciliadoManual', 'porNome']],
    ['documentos_assinatura.dados_json', ['pagamentos', '*', 'conciliadoManual', 'porNome']],
  ]
  for (const [chave, caminho] of caminhos) {
    assert.ok(JSON_COLUNAS[chave].some(a => a.acao.k === 'remover' && a.caminho.join('.') === caminho.join('.')), chave)
  }
})

test('caminho com lista só aceita remover (o motor não troca valor dentro de lista)', () => {
  for (const [chave, acoes] of Object.entries(JSON_COLUNAS)) {
    for (const a of acoes) {
      if (dividirCaminhoLista(a.caminho)) assert.equal(a.acao.k, 'remover', `${chave} ${a.caminho.join('.')}`)
    }
  }
})

test('lojaNome e vendedoraRazaoSocial (empresa) não têm regra: ficam como estão', () => {
  const caminhosComRegra = (JSON_COLUNAS['documentos_assinatura.dados_json'] ?? []).map(a => a.caminho[0])
  assert.ok(!caminhosComRegra.includes('lojaNome'))
  assert.ok(!caminhosComRegra.includes('vendedoraRazaoSocial'))
  assert.deepEqual(CAMINHOS_DE_EMPRESA_JSON.map(([, c]) => c[0]).sort(), ['lojaNome', 'vendedoraRazaoSocial'])
})

test('o nome do modelo é vocabulário nas duas tabelas de preço: a de grupo e a de loja (0262)', () => {
  for (const chave of ['precificacao.nome', 'precificacao_loja.nome']) assert.ok(COLUNAS_DE_VOCABULARIO.includes(chave), chave)
})

test('tabela criada por migração do repo: casa o nome inteiro, com ou sem if not exists e public.', () => {
  const migracoes = [
    'create table precificacao_loja (\n  id uuid\n);',
    'CREATE TABLE IF NOT EXISTS public.cnpjs_grupo (id uuid);',
  ].join('\n')
  assert.equal(criadaPorMigracao('precificacao_loja', migracoes), true)
  assert.equal(criadaPorMigracao('cnpjs_grupo', migracoes), true)
  assert.equal(criadaPorMigracao('public.cnpjs_grupo', migracoes), true)
  // `precificacao` não é `precificacao_loja`: o nome mais curto não pode casar com a migração da tabela mais longa.
  assert.equal(criadaPorMigracao('precificacao', migracoes), false)
  assert.equal(criadaPorMigracao('lojas', migracoes), false)
})

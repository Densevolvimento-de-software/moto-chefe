import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dividirCaminhoLista, sqlContarChaveNaLista, sqlRemoverDaLista, sqlValoresDaLista,
} from './anonimizacao-lista'

const T = '"public"."vendas"'
const C = '"pagamentos"'

test('dividirCaminhoLista: separa o pedaço antes e depois do "*"; sem "*" não é lista', () => {
  assert.deepEqual(dividirCaminhoLista(['*', 'conciliadoManual', 'porNome']), {
    antes: [], depois: ['conciliadoManual', 'porNome'],
  })
  assert.deepEqual(dividirCaminhoLista(['pagamentos', '*', 'conciliadoManual', 'porNome']), {
    antes: ['pagamentos'], depois: ['conciliadoManual', 'porNome'],
  })
  assert.equal(dividirCaminhoLista(['cliente', 'nome']), null)
})

test('dividirCaminhoLista: recusa dois "*" e "*" no fim (o SQL só acompanha uma lista e precisa de chave dentro do item)', () => {
  assert.throws(() => dividirCaminhoLista(['a', '*', 'b', '*', 'c']), /mais de um/)
  assert.throws(() => dividirCaminhoLista(['a', '*']), /termina em/)
})

test('sqlRemoverDaLista, lista na raiz: o UPDATE reescreve o array sem jsonb_set e tira a chave de cada item', () => {
  const sql = sqlRemoverDaLista(T, C, dividirCaminhoLista(['*', 'conciliadoManual', 'porNome'])!)
  assert.match(sql, /^update "public"\."vendas" as t set "pagamentos" = \(select coalesce\(jsonb_agg\(case when \(a\.e #> ARRAY\['conciliadoManual','porNome'\]::text\[\]\) is not null then a\.e #- ARRAY\['conciliadoManual','porNome'\]::text\[\] else a\.e end order by a\.ord\)/)
  assert.match(sql, /with ordinality as a\(e, ord\)/)
  assert.match(sql, /where case when jsonb_typeof\(t\."pagamentos"\) = 'array'/)
  assert.doesNotMatch(sql, /jsonb_set/)
})

test('sqlRemoverDaLista, lista dentro de uma chave: o array é trocado por jsonb_set no pedaço antes do "*"', () => {
  const sql = sqlRemoverDaLista('"public"."documentos_assinatura"', '"dados_json"', dividirCaminhoLista(['pagamentos', '*', 'conciliadoManual', 'porNome'])!)
  assert.match(sql, /set "dados_json" = jsonb_set\(t\."dados_json", ARRAY\['pagamentos'\]::text\[\], \(select coalesce/)
  assert.match(sql, /from jsonb_array_elements\(\(t\."dados_json" #> ARRAY\['pagamentos'\]::text\[\]\)\) with ordinality/)
  assert.match(sql, /a\.e #- ARRAY\['conciliadoManual','porNome'\]::text\[\]/)
})

test('sqlRemoverDaLista com regex: só os itens cuja chave casa o regex entram na condição do UPDATE', () => {
  const sql = sqlRemoverDaLista(T, C, dividirCaminhoLista(['*', 'autorizacao'])!, ' ')
  assert.match(sql, /case when \(a\.e #>> ARRAY\['autorizacao'\]::text\[\]\) ~ ' ' then a\.e #- ARRAY\['autorizacao'\]::text\[\] else a\.e end/)
  assert.match(sql, /where case when jsonb_typeof\(t\."pagamentos"\) = 'array' then exists \(select 1 from jsonb_array_elements\(t\."pagamentos"\) e where \(e #>> ARRAY\['autorizacao'\]::text\[\]\) ~ ' '\)/)
})

test('sqlContarChaveNaLista: conta as linhas com a chave em algum item (é a conferência "removido")', () => {
  const sql = sqlContarChaveNaLista(T, C, dividirCaminhoLista(['*', 'conciliadoManual', 'porNome'])!)
  assert.match(sql, /^select count\(\*\)::int as n from "public"\."vendas" t where case when/)
  assert.match(sql, /\(e #> ARRAY\['conciliadoManual','porNome'\]::text\[\]\) is not null/)
})

test('sqlContarChaveNaLista com regex: a conferência conta só o que o regex pega', () => {
  const sql = sqlContarChaveNaLista(T, C, dividirCaminhoLista(['*', 'autorizacao'])!, ' ')
  assert.match(sql, /\(e #>> ARRAY\['autorizacao'\]::text\[\]\) ~ ' '/)
  assert.doesNotMatch(sql, /is not null/)
})

test('sqlValoresDaLista: monta o SELECT que lê a chave em cada item da lista (forma do SQL; o efeito na varredura aparece no ensaio)', () => {
  const sql = sqlValoresDaLista('"public"."vendas"', '"pagamentos"', dividirCaminhoLista(['*', 'tipo'])!)
  assert.match(sql, /^select x\.v #>> ARRAY\['tipo'\]::text\[\] as valor from "public"\."vendas" t cross join lateral jsonb_array_elements\(case when jsonb_typeof\(t\."pagamentos"\) = 'array'/)
})

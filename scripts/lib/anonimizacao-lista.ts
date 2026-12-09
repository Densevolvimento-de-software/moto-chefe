/**
 * Caminho de jsonb que passa por uma lista (ex.: `pagamentos[].conciliadoManual.porNome`). Um '*' no
 * caminho quer dizer "cada item do array que estiver ali". O motor só tira uma chave de dentro dos itens
 * (remover): trocar por falso numa lista não é suportado, e o catálogo não pede.
 */

export const CORINGA = '*'

/** Identificador SQL entre aspas duplas. */
export const q = (id: string): string => `"${id.replace(/"/g, '""')}"`
/** Literal SQL de texto. */
export const lit = (s: string): string => `'${s.replace(/'/g, "''")}'`
/** Array SQL de texto, usado como caminho de jsonb (`#>`, `#-`, `jsonb_set`). */
export const arr = (caminho: string[]): string => `ARRAY[${caminho.map(lit).join(',')}]::text[]`

export type CaminhoLista = { antes: string[]; depois: string[] }

/** Divide o caminho no '*'. Sem '*', devolve null. Mais de um '*', ou '*' no fim, é erro de catálogo. */
export function dividirCaminhoLista(caminho: string[]): CaminhoLista | null {
  const i = caminho.indexOf(CORINGA)
  if (i < 0) return null
  if (caminho.indexOf(CORINGA, i + 1) >= 0) throw new Error(`caminho com mais de um '*': ${caminho.join('.')}`)
  if (i === caminho.length - 1) throw new Error(`caminho termina em '*': o motor só tira chave de dentro do item (${caminho.join('.')})`)
  return { antes: caminho.slice(0, i), depois: caminho.slice(i + 1) }
}

/** Expressão do array da lista: a coluna inteira se o caminho começa pela lista, senão o pedaço antes do '*'. */
function sqlLista(C: string, antes: string[]): string {
  return antes.length === 0 ? `t.${C}` : `(t.${C} #> ${arr(antes)})`
}

/** O item tem a chave (e, se houver `matches`, o valor dela casa o regex). Sem a chave, nunca casa. */
function casaItem(alias: string, depois: string[], matches?: string): string {
  return matches
    ? `(${alias} #>> ${arr(depois)}) ~ ${lit(matches)}`
    : `(${alias} #> ${arr(depois)}) is not null`
}

/** Condição (no alias t) de a linha ter pelo menos um item da lista que casa o item. */
function condicaoChaveNaLista(C: string, { antes, depois }: CaminhoLista, matches?: string): string {
  const lista = sqlLista(C, antes)
  return `case when jsonb_typeof(${lista}) = 'array' then exists (select 1 from jsonb_array_elements(${lista}) e where ${casaItem('e', depois, matches)}) else false end`
}

/**
 * UPDATE que tira a chave de cada item da lista (só nos itens que casam `matches`, se houver). Outros itens,
 * outras chaves e linhas sem nada a tirar ficam como estão.
 */
export function sqlRemoverDaLista(T: string, C: string, lista: CaminhoLista, matches?: string): string {
  const { antes, depois } = lista
  const item = `case when ${casaItem('a.e', depois, matches)} then a.e #- ${arr(depois)} else a.e end`
  const itens = `(select coalesce(jsonb_agg(${item} order by a.ord), '[]'::jsonb) from jsonb_array_elements(${sqlLista(C, antes)}) with ordinality as a(e, ord))`
  const novo = antes.length === 0 ? itens : `jsonb_set(t.${C}, ${arr(antes)}, ${itens})`
  return `update ${T} as t set ${C} = ${novo} where ${condicaoChaveNaLista(C, lista, matches)}`
}

/** SELECT com a contagem de linhas que ainda têm a chave (que casa `matches`, se houver) em algum item da lista. */
export function sqlContarChaveNaLista(T: string, C: string, lista: CaminhoLista, matches?: string): string {
  return `select count(*)::int as n from ${T} t where ${condicaoChaveNaLista(C, lista, matches)}`
}

/** SELECT do valor de texto de uma chave, em cada item da lista (vocabulário: valores que não são nome). */
export function sqlValoresDaLista(T: string, C: string, lista: CaminhoLista): string {
  const { antes, depois } = lista
  return `select x.v #>> ${arr(depois)} as valor from ${T} t cross join lateral jsonb_array_elements(case when jsonb_typeof(${sqlLista(C, antes)}) = 'array' then ${sqlLista(C, antes)} else '[]'::jsonb end) x(v) where (x.v #>> ${arr(depois)}) is not null`
}

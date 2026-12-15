import { indiceDeUnicidade } from '@/lib/erro-pg'

// Um CNPJ que chega de fora pode vir com pontuação diferente da que está em
// `grupos.cnpj`. Comparar como string exata faz a busca falhar sem aviso se o
// cadastro tiver sido digitado com máscara diferente (só dígitos, espaço
// sobrando, ponto a menos). Por isso a comparação é sempre pelos 14 dígitos,
// dos dois lados.

/** Tira tudo que não é dígito — "57.113.017/0001-72" → "57113017000172". */
export function somenteDigitos(cnpj: string): string {
  return cnpj.replace(/\D/g, '')
}

// Confere só a quantidade: o dígito verificador não entra aqui, porque cadastro antigo pode
// ter número errado e o banco também não confere (mesma regra do CHECK de `cnpjs_grupo`).
export function cnpjTem14Digitos(cnpj: string): boolean {
  return somenteDigitos(cnpj).length === 14
}

// Grupo com 2 ou mais CNPJs: a Entrada e a tela pedem o CNPJ comprador. Tela e servidor usam esta função.
export function grupoTemVariosCnpjs(cnpjs: readonly unknown[]): boolean {
  return cnpjs.length > 1
}

// Busca na Conta com dois candidatos é ambígua: sem dono certo, devolve nada.
export function unicoOuNada<T>(linhas: readonly T[]): T | null {
  return linhas.length === 1 ? linhas[0] : null
}

// Não confere Conta nem grupo: quem chama passa a lista do grupo certo.
export function acharCnpjNaLista<T extends { cnpj: string }>(cnpjs: readonly T[], cnpj: string | null | undefined): T | null {
  const d = somenteDigitos(cnpj ?? '')
  if (d.length !== 14) return null
  return cnpjs.find(c => somenteDigitos(c.cnpj) === d) ?? null
}

export type EscolhaDeCnpj<T> = { ok: true; cnpj: T } | { ok: false; motivo: 'fora' | 'varios' | 'nenhum' }

// O CNPJ escolhido, ou o único do grupo. Escolha que não está no grupo é 'fora'; sem escolha, com 2 ou mais, não adivinha.
export function escolherCnpjDoGrupo<T extends { id: string }>(cnpjs: readonly T[], escolhido: string | undefined): EscolhaDeCnpj<T> {
  if (escolhido !== undefined) {
    const achado = cnpjs.find(c => c.id === escolhido)
    return achado ? { ok: true, cnpj: achado } : { ok: false, motivo: 'fora' }
  }
  if (grupoTemVariosCnpjs(cnpjs)) return { ok: false, motivo: 'varios' }
  const unico = unicoOuNada(cnpjs)
  return unico ? { ok: true, cnpj: unico } : { ok: false, motivo: 'nenhum' }
}

// Loja nova (#632): o que a chave `grupo_varios_cnpjs` do grupo e os CNPJs que ele já tem deixam escolher. A tela (Nova loja) só oferece
// o que vale e `criarLoja` recusa o resto por esta mesma função. Fica fora daqui o CD sem CNPJ, que não depende do grupo.
export function regrasDaLojaNova(variosCnpjs: boolean, qtdCnpjs: number) {
  return {
    /** CD só com a chave ligada para o grupo. */
    aceitaCd: variosCnpjs,
    /** CNPJ novo só com a chave ligada, ou no grupo que ainda não tem CNPJ (a 1ª loja traz o dele). Desligada, o grupo usa um CNPJ só. */
    aceitaCnpjNovo: variosCnpjs || qtdCnpjs === 0,
  }
}

// CNPJ fora do grupo (de outra Conta, de grupo inexistente ou de grupo sem CNPJ): a mesma frase, sem dizer de qual Conta é.
export const FRASE_CNPJ_NAO_ENCONTRADO = 'CNPJ não encontrado neste grupo.'

// Frase da tela quando o banco recusa o CNPJ (0232). Não diz qual grupo já tem o CNPJ, mas confirma que ele existe:
// serve às actions do admin_geral, que vê todas as Contas. Tela de quem é de uma Conta só não pode reusá-la.
export const FRASE_CNPJ_EM_OUTRO_GRUPO = 'Este CNPJ já está em outro grupo. Cada CNPJ fica em um grupo só.'

// As outras duas recusas sobre o número digitado. Ficam aqui e não em cnpj-da-loja-cadastro.ts, que importa o banco: o navegador reconhece
// as 3 por `ehRecusaDoCnpj` e deixa o campo CNPJ em vermelho (como `ehRecusaDoMp` faz com o campo do Mercado Pago).
export const FRASE_CNPJ_INVALIDO = 'O CNPJ não é válido. Confira os números.'
export const FRASE_CNPJ_JA_E_DO_GRUPO = 'Este CNPJ já é deste grupo. Escolha ele na lista, em "CNPJ da loja".'
const RECUSAS_DO_CNPJ: readonly string[] = [FRASE_CNPJ_INVALIDO, FRASE_CNPJ_EM_OUTRO_GRUPO, FRASE_CNPJ_JA_E_DO_GRUPO]
export const ehRecusaDoCnpj = (erro: string) => RECUSAS_DO_CNPJ.includes(erro)

// Editar grupo com 2 ou mais CNPJs: recusado até o #632, porque o espelho da 0227 regrava todas as linhas com o mesmo CNPJ.
// Fica aqui e não em actions.ts: arquivo 'use server' só pode exportar função.
export const FRASE_GRUPO_COM_VARIOS_CNPJS = 'Este grupo tem mais de um CNPJ. Por enquanto, os dados da empresa não podem ser editados aqui.'

// Chave `grupo_varios_cnpjs` desligada: o grupo usa um CNPJ só e a loja usa ele. É a ajuda sob o CNPJ fixo do Nova loja e a recusa
// do servidor (CNPJ novo e troca de CNPJ); fica aqui pelo mesmo motivo da frase de cima.
export const FRASE_UM_CNPJ_SO = 'Este grupo usa um CNPJ só. A loja usa ele.'

const INDICE_CNPJ_UNICO = 'cnpjs_grupo_cnpj_unico'

export function ehCnpjEmOutroGrupo(e: unknown): boolean {
  return indiceDeUnicidade(e) === INDICE_CNPJ_UNICO
}

// Quem escolhe o CNPJ da linha do Mercado Pago é o titular da credencial (#633). Com 1 CNPJ, o único vale com
// titular de fora ou nulo; com 2 ou mais, o de dígitos iguais aos do titular; sem ele, 'fora'.
export function escolherCnpjPeloTitular<T extends { cnpj: string }>(cnpjs: readonly T[], titular: string | null): EscolhaDeCnpj<T> {
  if (cnpjs.length === 0) return { ok: false, motivo: 'nenhum' }
  const unico = unicoOuNada(cnpjs)
  if (unico) return { ok: true, cnpj: unico }
  const achado = acharCnpjNaLista(cnpjs, titular)
  return achado ? { ok: true, cnpj: achado } : { ok: false, motivo: 'fora' }
}

import { formatarCpfCnpj } from '@/lib/documento'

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

// Rótulo do CNPJ nos selects (Entrada, filtro de Notas Recebidas): "Razão social · 11.222.333/0001-81", ou só o CNPJ sem razão social.
export function rotuloDoCnpj({ cnpj, razaoSocial }: { cnpj: string; razaoSocial: string | null }): string {
  const documento = formatarCpfCnpj(cnpj)
  return razaoSocial?.trim() ? `${razaoSocial.trim()} · ${documento}` : documento
}

// Busca na Conta com dois candidatos é ambígua: sem dono certo, devolve nada.
export function unicoOuNada<T>(linhas: readonly T[]): T | null {
  return linhas.length === 1 ? linhas[0] : null
}

// PIX e Despesas (#634): o CNPJ do grupo é o único ATIVO da lista. Com 0 ou 2 ou mais ativos não há, e nenhuma conta entra sozinha.
export function cnpjUnicoAtivo(cnpjs: readonly { cnpj: string; ativo: boolean }[]): string | null {
  return unicoOuNada(cnpjs.filter(c => c.ativo))?.cnpj ?? null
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

// As outras recusas sobre o número digitado. Ficam aqui e não em cnpj-da-loja-cadastro.ts, que importa o banco: o navegador reconhece
// todas por `ehRecusaDoCnpj` e deixa o campo CNPJ em vermelho (como `ehRecusaDoMp` faz com o campo do Mercado Pago).
export const FRASE_CNPJ_INVALIDO = 'O CNPJ não é válido. Confira os números.'
export const FRASE_CNPJ_JA_E_DO_GRUPO = 'Este CNPJ já é deste grupo. Escolha ele na lista, em "CNPJ da loja".'
// A mesma recusa no Editar Grupo (#632): lá o CNPJ já cadastrado aparece na lista de cartões, e não existe "CNPJ da loja" para escolher.
export const FRASE_CNPJ_JA_NA_LISTA = 'Este CNPJ já é deste grupo. Ele já aparece na lista de CNPJs.'
const RECUSAS_DO_CNPJ: readonly string[] = [FRASE_CNPJ_INVALIDO, FRASE_CNPJ_EM_OUTRO_GRUPO, FRASE_CNPJ_JA_E_DO_GRUPO, FRASE_CNPJ_JA_NA_LISTA]
export const ehRecusaDoCnpj = (erro: string) => RECUSAS_DO_CNPJ.includes(erro)

// Chave `grupo_varios_cnpjs` desligada: o grupo usa um CNPJ só e a loja usa ele. É a ajuda sob o CNPJ fixo do Nova loja e a recusa
// do servidor (CNPJ novo e troca de CNPJ); fica aqui e não em actions.ts: arquivo 'use server' só pode exportar função.
export const FRASE_UM_CNPJ_SO = 'Este grupo usa um CNPJ só. A loja usa ele.'

// Loja sem nome, cidade ou endereço: Novo Grupo (1ª loja) e a ativação da adesão (criarLojaDaAdesao) recusam com esta frase. Uma só fonte.
export const FRASE_LOJA_INCOMPLETA = 'Preencha nome, cidade e endereço da loja'

// Quem escolhe o CNPJ da linha do Mercado Pago é o titular da credencial (#633). Com 1 CNPJ, o único vale com
// titular de fora ou nulo; com 2 ou mais, o de dígitos iguais aos do titular; sem ele, 'fora'.
export function escolherCnpjPeloTitular<T extends { cnpj: string }>(cnpjs: readonly T[], titular: string | null): EscolhaDeCnpj<T> {
  if (cnpjs.length === 0) return { ok: false, motivo: 'nenhum' }
  const unico = unicoOuNada(cnpjs)
  if (unico) return { ok: true, cnpj: unico }
  const achado = acharCnpjNaLista(cnpjs, titular)
  return achado ? { ok: true, cnpj: achado } : { ok: false, motivo: 'fora' }
}

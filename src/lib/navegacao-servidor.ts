// Ponto único do menu e das rotas para o servidor. Item com liberação gradual (#363) resolve a regra
// aqui, pelo grupo ativo; os demais guards seguem síncronos, sem regras próprias.
import { ITENS, itensDoMenu, podeAcessar, type ItemNav, type RegrasProprias, type UsuarioNav } from '@/lib/navegacao'
import { liberadaNaSessao } from '@/lib/liberacao-gradual-uso'
import { opcaoLigadaNaSessao } from '@/lib/metas-individuais-acesso'

// lojaId e contaId: o grupo ativo (liberação gradual) sai da loja e da Conta de quem pede. lojaTipo obrigatório (nulo sem loja): quem monta o
// usuário à mão e esquece o tipo ganharia o menu de loja comum no CD, então o tipo não pode faltar calado (#631).
export type UsuarioServidor = UsuarioNav & { email: string; lojaId: string | null; contaId: string | null; lojaTipo: string | null }

const SEM_REGRAS_PROPRIAS = {}

// Opção do grupo (#443): hoje só metas individuais. Outra opção pede a sua própria leitura aqui.
async function regrasDoUsuario(usuario: UsuarioServidor): Promise<RegrasProprias> {
  const comLiberacao = ITENS.flatMap(i => (i.liberacao ? [{ id: i.id, chave: i.liberacao }] : []))
  const liberadas = await Promise.all(comLiberacao.map(({ chave }) => liberadaNaSessao(usuario, chave)))
  const comOpcao = ITENS.flatMap(i => (i.opcaoDoGrupo ? [i.id] : []))
  const opcaoLigada = comOpcao.length > 0 && (await opcaoLigadaNaSessao(usuario))
  return {
    ...Object.fromEntries(comLiberacao.map(({ id }, n) => [id, liberadas[n]])),
    ...Object.fromEntries(comOpcao.map(id => [id, opcaoLigada])),
  }
}

export async function itensDoUsuario(usuario: UsuarioServidor): Promise<ItemNav[]> {
  return itensDoMenu(usuario, await regrasDoUsuario(usuario))
}

/** Rota com liberação gradual: liberação do grupo ativo e papel. Quem não tem liberação usa usuarioPodeAcessar. */
export async function podeAcessarComLiberacao(usuario: UsuarioServidor, href: string): Promise<boolean> {
  return podeAcessar(usuario, href, await regrasDoUsuario(usuario))
}

export function usuarioPodeAcessar(usuario: UsuarioServidor, href: string): boolean {
  return podeAcessar(usuario, href, SEM_REGRAS_PROPRIAS)
}

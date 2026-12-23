// Ponto único do menu e das rotas para o servidor. Item com liberação gradual (#363) resolve a regra
// aqui, pelo grupo ativo; os demais guards seguem síncronos, sem regras próprias.
import { ITENS, itensDoMenu, podeAcessar, type ItemNav, type RegrasProprias, type UsuarioNav } from '@/lib/navegacao'
import { liberadaNaSessao } from '@/lib/liberacao-gradual-uso'
import { opcaoLigadaNaSessao } from '@/lib/metas-individuais-acesso'
import { ehGestorDeUsuarios } from '@/lib/gestao-usuarios'

// lojaId e contaId: o grupo ativo (liberação gradual) sai da loja e da Conta de quem pede. lojaTipo é o da loja do cadastro
// e é obrigatório: quem monta o usuário à mão e esquece o tipo ganharia o menu de loja comum no CD (#631).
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
  const itens = itensDoMenu(usuario, await regrasDoUsuario(usuario))
  // "Usuários" é uma entrada só, na posição de 'usuarios' em ITENS. Perfil sem Contas mas com Dados dos
  // funcionários cai direto nessa área; sem nenhuma das duas, sem link.
  const ids = new Set(itens.map(i => i.id))
  const entrada = entradaUsuarios(usuario)
  return ITENS.flatMap(i => (i.id === 'usuarios' ? (entrada ? [entrada] : []) : ids.has(i.id) ? [i] : []))
}

/** Rota com liberação gradual: liberação do grupo ativo e papel. Quem não tem liberação usa usuarioPodeAcessar. */
export async function podeAcessarComLiberacao(usuario: UsuarioServidor, href: string): Promise<boolean> {
  return podeAcessar(usuario, href, await regrasDoUsuario(usuario))
}

export function usuarioPodeAcessar(usuario: UsuarioServidor, href: string): boolean {
  return podeAcessar(usuario, href, SEM_REGRAS_PROPRIAS)
}

/** Contas de acesso: a regra do menu e a que a tela aplica (ehGestorDeUsuarios), juntas. */
export function podeVerContas(usuario: UsuarioServidor): boolean {
  return usuarioPodeAcessar(usuario, '/admin/usuarios') && ehGestorDeUsuarios(usuario)
}

export function podeVerDados(usuario: UsuarioServidor): boolean {
  return usuarioPodeAcessar(usuario, '/admin/dados-funcionarios')
}

// Item único do menu: Contas quando abre; senão direto em Dados dos funcionários; senão nada.
function entradaUsuarios(usuario: UsuarioServidor): ItemNav | null {
  const item = ITENS.find(i => i.id === 'usuarios')
  if (!item) return null
  if (podeVerContas(usuario)) return item
  return podeVerDados(usuario) ? { ...item, href: '/admin/dados-funcionarios' } : null
}

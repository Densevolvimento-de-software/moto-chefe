// Matriz rota × papel (#579): toda rota da tabela de navegação, com cada papel do seed.
// Rota nova entra sozinha, porque a lista sai de ITENS.
import { ITENS, podeAcessar } from '../../src/lib/navegacao'
import { DOMINIO_TESTE } from './seed-dados'
import { ROTA_PAINEL_FABRICA } from '../../src/lib/painel-fabrica'
import { PAPEL_FABRICA } from '../../src/lib/login-fabrica'

/** `rotulo`: o que a saída mostra no lugar do e-mail (a cópia da produção mascara). */
export type UsuarioMatriz = { email: string; papel: string; rotulo?: string }

export const USUARIOS_MATRIZ: UsuarioMatriz[] = [
  { email: `geral@${DOMINIO_TESTE}`, papel: 'admin_geral' },
  ...['socio', 'aux', 'vendedor', 'mecanico', 'motorista'].map((prefixo, i) => ({
    email: `${prefixo}.sul@${DOMINIO_TESTE}`,
    papel: ['admin_socio', 'aux_adm', 'vendedor', 'mecanico', 'motorista'][i],
  })),
]

/**
 * Papéis da matriz na cópia local: os do seed e o login da fábrica (#901), que o seed do staging
 * não cria. Na cópia ele só existe se alguém o criou ali.
 */
export const PAPEIS_MATRIZ_LOCAL: string[] = [...USUARIOS_MATRIZ.map(u => u.papel), PAPEL_FABRICA]

/** Usuários da matriz: os do seed, ou a lista em JSON de MATRIZ_USUARIOS (cópia local, #594). */
export function usuariosDaMatriz(json: string | undefined): UsuarioMatriz[] {
  if (!json) return USUARIOS_MATRIZ
  const lista: unknown = JSON.parse(json)
  if (!Array.isArray(lista) || lista.length === 0 ||
    !lista.every(u => typeof u?.email === 'string' && typeof u?.papel === 'string')) {
    throw new Error('MATRIZ_USUARIOS precisa ser uma lista não vazia de { email, papel }')
  }
  return lista as UsuarioMatriz[]
}

export const ROTAS_MATRIZ: string[] =[...new Set(ITENS.filter(i => !i.semTela).map(i => i.href))]

export type Esperado = 'abre' | 'volta' | 'nao_encontrada'

/**
 * O usuário do seed não tem módulo extra nem bloqueado: vale a regra do papel. Rota com liberação
 * gradual (#363): a matriz roda com a liberação desligada, e aí a página é "não encontrado" para todo papel.
 */
export function esperado(papel: string, href: string): Esperado {
  // O login da fábrica é desviado ao painel antes da página: para ele vale a regra do papel (volta).
  if (papel !== PAPEL_FABRICA && ITENS.some(i => i.href === href && i.liberacao)) return 'nao_encontrada'
  return podeAcessar({ papel }, href, {}) ? 'abre' : 'volta'
}

export type VisitaMatriz = {
  href: string
  caminhoFinal: string
  status: number | null
  /** A tela de erro do (dashboard)/error.tsx apareceu. */
  telaDeErro: boolean
  /** A tela padrão de "não encontrado" do Next apareceu (texto exato dela; página comum e tela de erro não têm). */
  telaNaoEncontrada?: boolean
}

/** Para onde volta quem abre uma rota sem acesso: o login da fábrica, ao painel dele. */
export function destinoSemAcesso(papel: string): string {
  return papel === PAPEL_FABRICA ? ROTA_PAINEL_FABRICA : '/dashboard'
}

/** Sem acesso: volta ao destino do papel, sem tela de erro. Com acesso: abre a própria rota. */
export function falhaDaVisita(esperado: Esperado, v: VisitaMatriz, destino = '/dashboard'): string | null {
  if (v.status === null) return 'sem resposta'
  if (v.status >= 500) return `status ${v.status}`
  if (v.caminhoFinal.startsWith('/login')) return 'caiu no /login'
  if (v.telaDeErro) return 'mostrou "Erro ao carregar a página"'
  if (esperado === 'nao_encontrada') {
    if (v.caminhoFinal !== v.href) return `esperava "não encontrado" e foi para ${v.caminhoFinal}`
    // Dentro do dashboard o loading.tsx começa a resposta antes da página: status 200 com a tela (decisão do Luis, #363).
    if (v.status === 404 || (v.status === 200 && v.telaNaoEncontrada)) return null
    return `esperava "não encontrado" e veio status ${v.status} sem a tela de não encontrado`
  }
  if (esperado === 'volta' && v.caminhoFinal !== destino) return `sem permissão e ficou em ${v.caminhoFinal}`
  if (esperado === 'abre' && v.caminhoFinal !== v.href) return `com permissão e foi para ${v.caminhoFinal}`
  return null
}

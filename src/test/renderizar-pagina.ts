// Página de Server Component em teste de banco. A sessão e o cookie de grupo ativo são a fronteira simulada
// (mock.module, registrado ao importar este arquivo); as consultas e o grupo ativo rodam de verdade. redirect e
// notFound viram `Desvio`, para o teste ver o destino. Chame `restaurarMocks()` no `after` do arquivo.
import { mock } from 'node:test'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

export class Desvio extends Error {
  constructor(readonly tipo: 'redirect' | 'notFound', readonly destino?: string) { super(tipo) }
}

export type Sessao = { id: string; nome: string; email: string; papel: string; lojaId: string | null; contaId: string | null; gruposAcesso: string[]; gruposAprovacao: string[] }

const atual: { usuario: Sessao | null; grupoAtivo: string | undefined } = { usuario: null, grupoAtivo: undefined }

export function entrarComo(usuario: Sessao, grupoAtivo?: string) {
  atual.usuario = usuario
  atual.grupoAtivo = grupoAtivo
}

export function definirGrupoAtivo(grupoAtivo?: string) {
  atual.grupoAtivo = grupoAtivo
}

const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => atual.usuario } }),
  mock.module('next/headers', {
    namedExports: { cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && atual.grupoAtivo ? { value: atual.grupoAtivo } : undefined) }) },
  }),
  mock.module('next/navigation', {
    namedExports: {
      redirect: (destino: string) => { throw new Desvio('redirect', destino) },
      notFound: () => { throw new Desvio('notFound') },
      // Componentes de cliente da página pedem o roteador ao renderizar; o teste não navega, então são falsos.
      useRouter: () => ({ push() {}, replace() {}, refresh() {}, prefetch() {}, back() {} }),
      usePathname: () => '/',
      useSearchParams: () => new URLSearchParams(),
      useParams: () => ({}),
    },
  }),
]

export function restaurarMocks() {
  mocks.forEach(m => m.restore())
}

type Pagina = (props: { searchParams: Promise<Record<string, string>> }) => Promise<ReactNode>

// HTML da página, ou o Desvio quando ela redireciona ou não encontra.
export async function htmlDaPagina(pagina: Pagina, params: Record<string, string>): Promise<string | Desvio> {
  try {
    return renderToStaticMarkup(createElement('div', null, await pagina({ searchParams: Promise.resolve(params) })))
  } catch (e) {
    if (e instanceof Desvio) return e
    throw e
  }
}

// Árvore que a página devolve, sem renderizar os componentes filhos: para ler as props de um componente de tela.
export async function arvoreDaPagina(pagina: Pagina, params: Record<string, string>): Promise<ReactNode | Desvio> {
  try {
    return await pagina({ searchParams: Promise.resolve(params) })
  } catch (e) {
    if (e instanceof Desvio) return e
    throw e
  }
}

// Props do primeiro elemento do tipo pedido dentro da árvore (undefined se a página não o monta).
export function propsDe(no: unknown, componente: unknown): Record<string, unknown> | undefined {
  if (!no || typeof no !== 'object') return undefined
  if (Array.isArray(no)) {
    for (const filho of no) {
      const achado = propsDe(filho, componente)
      if (achado) return achado
    }
    return undefined
  }
  const elemento = no as { type?: unknown; props?: { children?: unknown } & Record<string, unknown> }
  if (elemento.type === componente) return elemento.props
  return propsDe(elemento.props?.children, componente)
}

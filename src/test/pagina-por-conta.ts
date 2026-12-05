import { after, before, mock } from 'node:test'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { apagarContasSemeadas, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'

/**
 * Teste de banco de uma página (Server Component) renderizada na sessão de quem é de cada Conta.
 * Só a fronteira de fora é simulada (sessão, cookies, redirect, notFound); grupo ativo e consultas rodam
 * de verdade no Postgres descartável. Chame no topo do arquivo, antes de importar a página. Ao fim apaga as
 * Contas semeadas e o que pende delas (`apagarContasSemeadas`).
 * `entrar(sessao, grupoNoCookie)` põe uma sessão pronta (persona, papel específico) e o cookie `grupoAtivo`.
 */
export class NaoEncontrada extends Error {}

export type PapelDaSessao = 'admin_socio' | 'admin_geral' | 'aux_adm' | 'vendedor'

// Props do primeiro elemento do tipo pedido na árvore que a página devolve (undefined se ela não o monta).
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

export function paginaPorConta(prefixo: string) {
  const url = process.env.TEST_DATABASE_URL
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
  process.env.DATABASE_URL = url

  let sessao: Record<string, unknown> = {}
  let grupoNoCookie: string | undefined
  // Query da URL que os componentes de cliente leem (useSearchParams); a página recebe a mesma por `searchParams`.
  let queryDaUrl = new URLSearchParams()
  const mocks = [
    mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
    mock.module('next/headers', { namedExports: { cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && grupoNoCookie ? { value: grupoNoCookie } : undefined) }) } }),
    mock.module('next/navigation', { namedExports: {
      redirect: (destino: string) => { throw new Error(`redirect ${destino}`) },
      notFound: () => { throw new NaoEncontrada() },
      // Componentes de cliente da página pedem o roteador ao renderizar; o teste não navega, então são falsos.
      useRouter: () => ({ push() {}, replace() {}, refresh() {}, prefetch() {}, back() {} }),
      usePathname: () => '/',
      useSearchParams: () => queryDaUrl,
      useParams: () => ({}),
    } }),
  ]
  let db: typeof import('@/lib/db')['db']
  const contas: Base[] = []

  before(async () => { ({ db } = await import('@/lib/db')) })
  after(async () => {
    try {
      await apagarContasSemeadas(db, { contaIds: contas.map(c => c.contaId), prefixo })
    } finally {
      for (const m of mocks) m.restore()
      await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
    }
  })

  return {
    db: () => db,
    entrar(usuario: Record<string, unknown>, grupoAtivo?: string) { sessao = usuario; grupoNoCookie = grupoAtivo },
    /** Põe na URL (useSearchParams) a mesma query que a página recebe por `searchParams`. Sem chamada, a URL é vazia. */
    definirUrl(query: Record<string, string | undefined>) {
      queryDaUrl = new URLSearchParams(Object.entries(query).filter((par): par is [string, string] => par[1] !== undefined))
    },
    async conta(nome: string, cnpj: string) {
      const base = await semearContaBase(db, { prefixo, nome, cnpj })
      contas.push(base)
      return base
    },
    /** HTML da página com a sessão que `entrar` pôs (não semeia usuário). Redirect e notFound lançam, como no Next. */
    async renderizarSessao(pagina: () => Promise<ReactNode>) {
      return renderToStaticMarkup(createElement('div', null, await pagina()))
    },
    /** Árvore que a página devolve, sem renderizar: para ler as props de um componente de tela com `propsDe`. */
    arvoreDe(pagina: () => Promise<ReactNode>): Promise<ReactNode> {
      return pagina()
    },
    /**
     * HTML da página na sessão de quem tem o papel. Admin vê o grupo inteiro (sem loja, com acesso ao grupo);
     * os demais, a loja da Conta. `extras` vai em `papeisExtras` da sessão.
     */
    async renderizarComo(pagina: () => Promise<ReactNode>, base: Base, papel: PapelDaSessao, rotulo: string, extras: string[] = []) {
      const grupoInteiro = papel === 'admin_socio' || papel === 'admin_geral'
      const id = await semearUsuario(db, base, { papel, rotulo, semLoja: grupoInteiro, comGrupo: grupoInteiro })
      sessao = {
        id, papel, lojaId: grupoInteiro ? null : base.lojaId, gruposAcesso: grupoInteiro ? [base.grupoId] : [],
        contaId: base.contaId, grupoLiberado: null, papeisExtras: extras,
      }
      // admin_geral escolhe o grupo pelo seletor (cookie `grupoAtivo`); sem ele cairia em qualquer grupo do banco.
      grupoNoCookie = papel === 'admin_geral' ? base.grupoId : undefined
      return renderToStaticMarkup(createElement('div', null, await pagina()))
    },
  }
}

// Seletor de empresa em blocos por Conta (#517, ADR-0019). Regra pura: recebe só os grupos
// que o usuário já pode ver (listarGruposVisiveis) e decide títulos, busca e iniciais.

export type GrupoDoSeletor = {
  id: string; nome: string; cor: string | null; contaId: string; contaNome: string
  cidade: string | null; cnpj: string | null
  /** Sigla do grupo (#691): quando existe, é o que a linha cinza mostra. */
  sigla: string | null
  /** Lojas do grupo: a pessoa pensa na loja ("Varginha"), não no grupo. */
  lojas: string[]
}

type Grupo = GrupoDoSeletor & { mostrarConta: boolean }

export type BlocoDoSeletor = { titulo: string | null; grupos: Grupo[] }

/**
 * admin_geral (sem Conta de origem): um bloco por Conta. Quem tem grupo de outra Conta
 * (admin_rede): "Sua conta" e "Acesso concedido". Os demais: um bloco só, sem título.
 */
export function blocosDoSeletor(grupos: GrupoDoSeletor[], contaDeOrigem: string | null): BlocoDoSeletor[] {
  if (!contaDeOrigem) {
    const porConta = new Map<string, GrupoDoSeletor[]>()
    for (const g of grupos) porConta.set(g.contaId, [...(porConta.get(g.contaId) ?? []), g])
    return [...porConta.values()]
      .sort((a, b) => a[0].contaNome.localeCompare(b[0].contaNome, 'pt-BR'))
      // Toda Conta leva título, mesmo com o nome igual ao do grupo: sem ele, a linha parece
      // ser da Conta de cima.
      .map(gs => ({ titulo: gs[0].contaNome || null, grupos: gs.map(g => ({ ...g, mostrarConta: false })) }))
  }
  const minha = grupos.filter(g => g.contaId === contaDeOrigem)
  const outras = grupos.filter(g => g.contaId !== contaDeOrigem)
  if (!outras.length) return [{ titulo: null, grupos: grupos.map(g => ({ ...g, mostrarConta: false })) }]
  return [
    { titulo: 'Sua conta', grupos: minha.map(g => ({ ...g, mostrarConta: false })) },
    { titulo: 'Acesso concedido', grupos: outras.map(g => ({ ...g, mostrarConta: true })) },
  ]
}

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
export const mesmoNome = (a: string, b: string) => semAcento(a.trim()) === semAcento(b.trim())
export const contem = (texto: string, busca: string) => semAcento(texto).includes(semAcento(busca.trim()))

/** Linha cinza do grupo: com sigla, a sigla (#691); sem, a Conta (se for de fora) e a cidade. Achou pela loja: mostra qual, nos dois casos. */
export function linhaCinzaDoGrupo(g: Grupo, busca: string): string {
  // Achou pela loja: mostra qual, senão a pessoa não entende por que o grupo apareceu.
  // Loja com o nome do grupo não explica nada: não entra.
  const loja = busca.trim() && !mesmoNome(g.nome, busca) ? g.lojas.find(l => contem(l, busca) && !mesmoNome(l, g.nome)) : undefined
  const lojaAchada = loja ? `Loja ${loja}` : null
  if (g.sigla) return [g.sigla, lojaAchada].filter(Boolean).join(', ')
  return [g.mostrarConta && !mesmoNome(g.contaNome, g.nome) && g.contaNome, lojaAchada ?? g.cidade].filter(Boolean).join(', ')
}

/** Busca por nome, sigla, Conta, cidade, loja ou parte do CNPJ (só os dígitos). Bloco que fica vazio sai. */
export function filtrarBlocos(blocos: BlocoDoSeletor[], busca: string): BlocoDoSeletor[] {
  const q = semAcento(busca.trim())
  if (!q) return blocos
  const digitos = busca.replace(/\D/g, '')
  return blocos
    .map(b => ({
      ...b,
      grupos: b.grupos.filter(g =>
        semAcento([g.nome, g.sigla ?? '', g.contaNome, g.cidade ?? '', b.titulo ?? '', ...g.lojas].join(' ')).includes(q)
        || (digitos.length >= 3 && (g.cnpj ?? '').replace(/\D/g, '').includes(digitos))),
    }))
    .filter(b => b.grupos.length)
}

// Primeira e última palavra ("Grupo Teste BH" vira GB); número curto no fim entra (CF2).
export function iniciaisDoGrupo(nome: string): string {
  const p = nome.replace(/-/g, ' ').split(/\s+/).filter(Boolean)
  const fim = p.length > 1 && /^\d+$/.test(p[p.length - 1]) ? p.pop()! : ''
  const n = fim.length <= 2 ? fim : ''
  const base = p.length > 1 ? p[0][0] + p[p.length - 1][0] : (p[0] ?? '').slice(0, n ? 1 : 2)
  return base.toUpperCase() + n
}

/**
 * Para onde a tela recarrega depois de trocar de grupo (#981): a mesma tela, sem a query string. Os
 * filtros (loja, mecânico, vendedor...) guardam ids do grupo anterior, que o novo grupo não tem; a
 * tela os mostraria como UUID cru e como "filtro ativo". Período e aba também voltam ao padrão: trocar
 * de empresa é trocar de contexto.
 */
export function urlAposTrocarGrupo(local: Pick<Location, 'pathname'>): string {
  return local.pathname
}

// Papéis do módulo de Peças, em arquivo próprio e não em `actions.ts`: aquele
// arquivo tem 'use server' no topo, e ali todo export precisa ser função async
// — constante não sai de lá. Sem este módulo as listas ficam duplicadas entre a
// página e as actions, e foi exatamente uma cópia desalinhada que derrubou a
// página de Peças para o mecânico: a guarda de rota deixava entrar e a action
// chamada no render barrava.

/** Gere o catálogo: define preço e enxerga os pedidos na fábrica. */
const GESTORES_PECAS = ['admin_geral', 'admin_socio', 'aux_adm'] as const

import { PAPEIS_VENDE } from '@/lib/papeis-vende'

/** Registra venda de peça. Mecânico fica de fora — ele só consulta o catálogo. */
export const PAPEIS_VENDA_PECA = PAPEIS_VENDE

export function podeGerirPecas(papel: string): boolean {
  return (GESTORES_PECAS as readonly string[]).includes(papel)
}

export function podeVenderPeca(papel: string): boolean {
  return (PAPEIS_VENDA_PECA as readonly string[]).includes(papel)
}

// aux_adm opera a loja e não edita o catálogo pelo lápis (#575); o resto segue em podeGerirPecas.
// admin_rede chega à action como admin_socio (usuarioDaRede); fica na lista para a regra bater com o #575.
const EDITAM_LAPIS = ['admin_geral', 'admin_socio', 'admin_rede'] as const

export function podeEditarLapis(papel: string): boolean {
  return (EDITAM_LAPIS as readonly string[]).includes(papel)
}

const ADMINS_ESTOQUE = ['admin_geral', 'admin_socio'] as const

/** Quem opera mais de uma loja e por isso escolhe a loja; os demais trabalham sempre na própria. */
export const escolheLojaDoEstoque = (papel: string): boolean => (ADMINS_ESTOQUE as readonly string[]).includes(papel)

/**
 * Loja cujo estoque o usuário vê e ajusta (#195). Usuário de loja: sempre a própria.
 * Admin: a pedida, se estiver entre as `permitidas` (lojas do grupo ativo); sem pedido,
 * a própria ou a primeira permitida. Pedido fora das permitidas não vira loja nenhuma.
 */
export function lojaDoEstoque(
  usuario: { papel: string; lojaId: string | null },
  permitidas: readonly string[],
  pedida?: string | null,
): string | null {
  if (!escolheLojaDoEstoque(usuario.papel)) return usuario.lojaId
  if (pedida) return permitidas.includes(pedida) ? pedida : null
  return usuario.lojaId && permitidas.includes(usuario.lojaId) ? usuario.lojaId : (permitidas[0] ?? null)
}

/** Estoque é em unidades inteiras (decisão do Luis, 27/10/2026). `null` = aceito. */
export function recusaDoEstoque(quantidade: number): string | null {
  if (!Number.isInteger(quantidade)) return 'Estoque é em unidades inteiras, sem vírgula'
  if (quantidade < 0) return 'Estoque não pode ser negativo'
  return null
}


// Fica em src/lib: a gravação da venda (aplicarVendaPeca, editarVendaPecaTx) também confere.
export { recusaDaQuantidadeVendida } from '@/lib/quantidade-vendida'

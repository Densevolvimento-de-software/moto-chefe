// ─── Quem gerencia quais usuários (#322, adendo ao ADR-0018) ──────────────────
// Regra pura, sem banco nem sessão. As actions de /admin/usuarios montam o gestor
// (grupos que ele vê, de @/lib/acesso-grupo) e o alvo, e recusam o que daqui vier.
//
// O sócio gerencia só quem está inteiro dentro dos grupos que ele vê, não a Conta
// inteira (adendo #193). "Inteiro": loja, grupos de acesso e de aprovação. Basta um
// grupo de fora para o usuário sair do alcance; senão o sócio trocaria a senha de um
// par com mais grupos e entraria por ele.

import { ITENS, acessaModulo, liberavelPara, type UsuarioNav } from '@/lib/navegacao'
import { PAPEL_FABRICA } from '@/lib/login-fabrica'
import { guardaCategorizaDespesa } from '@/lib/listas-do-cadastro'

export type Gestor = {
  id: string
  papel: string
  gruposVisiveis: string[]
  /** Grupos onde o próprio gestor aprova (o da loja dele e os marcados). */
  gruposAprovacao: string[]
  itensLiberaveis: string[]
  aprovaPagamentoSensivel: boolean
  /** Tem a permissão Gerenciar cargos (#617); ausente = não. */
  podeCargos?: boolean
}

export type AlvoGestao = {
  papel: string
  grupoDaLoja: string | null
  gruposAcesso: string[]
  gruposAprovacao: string[]
}

export type CadastroGestao = AlvoGestao & {
  modulosExtras: string[]
  modulosBloqueados: string[]
  aprovaPagamentoSensivel: boolean
  ativo: boolean
  /** Só com papel 'cargo' (#616). */
  cargoId?: string | null
  /** O formulário informou uma loja; grupoDaLoja null aí é loja que não existe. */
  lojaPedida?: boolean
}

// Na persona do admin_rede (#517) também: ele vê só o grupo liberado, e podeGerenciar
// já deixa de fora quem tem qualquer outro grupo da Conta dona.
export function ehGestorDeUsuarios(gestor: { papel: string }): boolean {
  return gestor.papel === 'admin_geral' || gestor.papel === 'admin_socio'
}

/**
 * Cria, edita e apaga cargo e dá cargo a um usuário (#617): admin_geral sempre; sócio e admin de
 * rede com a permissão ligada pelo admin_geral, e nunca na persona de um grupo liberado.
 */
export function podeGerenciarCargos(usuario: UsuarioNav): boolean {
  return acessaModulo(usuario, 'cargos')
}

const ITENS_SO_ADMIN_GERAL_LIBERA = ITENS.filter(i => i.soAdminGeralLibera).map(i => i.id)

/** Ligar, desligar ou bloquear uma permissão que só o admin_geral controla. */
function mudouPermissaoDoAdminGeral(
  antes: Pick<CadastroGestao, 'modulosExtras' | 'modulosBloqueados'> | null, depois: Pick<CadastroGestao, 'modulosExtras' | 'modulosBloqueados'>,
): boolean {
  const muda = (a: string[] | undefined, d: string[], id: string) => (a ?? []).includes(id) !== d.includes(id)
  return ITENS_SO_ADMIN_GERAL_LIBERA.some(id =>
    muda(antes?.modulosExtras, depois.modulosExtras, id) || muda(antes?.modulosBloqueados, depois.modulosBloqueados, id))
}

function gruposDe(alvo: AlvoGestao): string[] {
  return [...(alvo.grupoDaLoja ? [alvo.grupoDaLoja] : []), ...alvo.gruposAcesso, ...alvo.gruposAprovacao]
}

/**
 * Papel que o sócio não mexe (senha, papel, PIX). admin_geral deveria estar sem loja, mas nada
 * impõe isso: com loja num grupo do sócio, ele trocaria a senha do admin_geral e entraria como tal.
 * admin_rede fica acima do sócio (ADR-0019): só o admin_geral mexe nele.
 */
export function papelAcimaDoSocio(papel: string): boolean {
  return papel === 'admin_geral' || papel === 'admin_rede'
}

export function podeGerenciar(gestor: Pick<Gestor, 'papel' | 'gruposVisiveis'>, alvo: AlvoGestao): boolean {
  // Login da fábrica só se cuida na tela de acessos da fábrica: some desta lista e do formulário.
  if (alvo.papel === PAPEL_FABRICA) return false
  if (gestor.papel === 'admin_geral') return true
  if (gestor.papel !== 'admin_socio') return false
  if (papelAcimaDoSocio(alvo.papel)) return false
  const grupos = gruposDe(alvo)
  return grupos.length > 0 && grupos.every(g => gestor.gruposVisiveis.includes(g))
}

/** Mensagem de recusa, ou null se o gestor pode gravar. `antes` null = criação. */
export function recusaDaGravacao(
  gestor: Gestor,
  antes: (CadastroGestao & { id: string }) | null,
  depois: CadastroGestao,
): string | null {
  // Nem dar nem tirar o papel fabrica por aqui; mesma frase de id inexistente.
  if (antes?.papel === PAPEL_FABRICA || depois.papel === PAPEL_FABRICA) return MENSAGEM_NAO_ENCONTRADO
  // Tela liberável só para certos papéis (Entrada: só aux_adm, #488): vale até para o admin_geral.
  const naoLiberavel = depois.modulosExtras.map(id => ITENS.find(i => i.id === id)).find(i => i && !liberavelPara(i, depois.papel))
  if (naoLiberavel) return `${naoLiberavel.label} não pode ser liberada para esta função`
  if (gestor.papel === 'admin_geral') return null
  if (gestor.papel !== 'admin_socio') return 'Sem permissão para gerenciar usuários'
  // Mesma frase de id inexistente: a recusa não revela que o usuário existe fora do alcance.
  if (antes && !podeGerenciar(gestor, antes)) return MENSAGEM_NAO_ENCONTRADO
  // Para a Conta não ficar sem sócio.
  if (antes?.id === gestor.id && (depois.papel !== antes.papel || !depois.ativo)) {
    return 'Você não pode desativar nem trocar o papel de si mesmo'
  }
  if (mudouPermissaoDoAdminGeral(antes, depois)) return 'Só o Admin Geral liga ou desliga Gerenciar cargos'
  // Quem já tem o cargo mantém e edita o resto; mudar para cargo ou de cargo é atribuir.
  if (depois.papel === 'cargo' && !gestor.podeCargos && !(antes?.papel === 'cargo' && antes.cargoId === depois.cargoId)) {
    return 'Só quem gerencia cargos atribui cargo'
  }
  if (depois.papel === 'admin_geral') return 'Só o Admin Geral dá o papel Admin Geral'
  if (depois.papel === 'admin_rede') return 'Só o Admin Geral dá o papel Admin de Rede'
  // Loja inexistente e loja de grupo que o sócio não vê recebem a mesma frase.
  if (depois.lojaPedida && (depois.grupoDaLoja === null || !gestor.gruposVisiveis.includes(depois.grupoDaLoja))) {
    return 'Loja não encontrada'
  }
  // Sem loja nem grupo, o usuário sairia do alcance do próprio sócio que o criou.
  // Só o sócio usa grupos de acesso; os demais papéis precisam de loja.
  if (depois.grupoDaLoja === null && (depois.papel !== 'admin_socio' || depois.gruposAcesso.length === 0)) {
    return MENSAGEM_ESCOLHA_A_LOJA
  }
  if (!podeGerenciar(gestor, depois)) return 'Você só pode usar lojas e grupos que você mesmo vê'
  // Só o que o sócio acrescenta passa pelo limite de telas: o que o admin_geral já deu
  // ao usuário fica, senão o sócio não conseguiria nem corrigir o nome dele.
  const telasNovas = depois.modulosExtras.filter(id => !(antes?.modulosExtras ?? []).includes(id))
  // Tirar um bloqueio também devolve a tela: vale o mesmo limite.
  const desbloqueadas = (antes?.modulosBloqueados ?? []).filter(id => !depois.modulosBloqueados.includes(id))
  if (![...telasNovas, ...desbloqueadas].every(id => gestor.itensLiberaveis.includes(id))) {
    return 'Você só pode liberar telas que você mesmo tem'
  }
  // Ver um grupo não é aprovar nele: aprovação só onde o próprio sócio aprova.
  const aprovacoesNovas = depois.gruposAprovacao.filter(g => !(antes?.gruposAprovacao ?? []).includes(g))
  if (!aprovacoesNovas.every(g => gestor.gruposAprovacao.includes(g))) {
    return 'Você só pode dar aprovação nos grupos onde você mesmo aprova'
  }
  if (depois.aprovaPagamentoSensivel && !antes?.aprovaPagamentoSensivel && !gestor.aprovaPagamentoSensivel) {
    return 'Você só pode dar aprovação de pagamento sensível se você mesmo aprova'
  }
  return null
}

const PAPEIS = ['admin_geral', 'admin_rede', 'admin_socio', 'aux_adm', 'vendedor', 'mecanico', 'motorista', 'cargo'] as const

export type PapelBase = Exclude<(typeof PAPEIS)[number], 'admin_geral' | 'admin_rede' | 'cargo'>

/** Os papéis que o sócio dá a um usuário. São também os que um cargo aceita como base (#616). */
export const PAPEIS_BASE_DO_CARGO = PAPEIS.filter((p): p is PapelBase => p !== 'admin_geral' && p !== 'admin_rede' && p !== 'cargo')

/**
 * Marca "categoriza as saídas do banco" a gravar (#149): só para quem a marca vale (guardaCategorizaDespesa,
 * a mesma regra da tela e da leitura) e só quem a tela deixa marcar muda o valor; para os demais fica o que
 * estava gravado (false ao criar).
 */
export function categorizaParaGravar(
  gestor: Gestor,
  cadastro: { papelDasListas: string; pedido: boolean | undefined; gravado: boolean | null },
): boolean {
  if (!guardaCategorizaDespesa(cadastro.papelDasListas)) return false
  return limitesDaTela(gestor).marcaCategorizaDespesa ? cadastro.pedido === true : cadastro.gravado === true
}

/** O que a tela de /admin/usuarios oferece: os mesmos limites que recusaDaGravacao confere. */
export function limitesDaTela(gestor: Gestor) {
  const geral = gestor.papel === 'admin_geral'
  const podeCargos = geral || gestor.podeCargos === true
  const papeis: string[] = geral ? [...PAPEIS] : [...PAPEIS_BASE_DO_CARGO, ...(podeCargos ? ['cargo'] : [])]
  return {
    meuId: gestor.id,
    podeExcluir: podeExcluir(gestor),
    papeis,
    podeCargos,
    /** null = todas as telas. */
    itensLiberaveis: geral ? null : gestor.itensLiberaveis,
    /** Telas que só o admin_geral liga ou desliga: o sócio vê as que o usuário já tem, travadas. */
    itensTravados: geral ? [] : ITENS_SO_ADMIN_GERAL_LIBERA,
    aprovaPagamentoSensivel: geral || gestor.aprovaPagamentoSensivel,
    /** Só o admin_geral liga ou desliga "categoriza as saídas do banco"; para os demais a caixa fica travada. */
    marcaCategorizaDespesa: geral,
    /** null = todos os grupos. */
    gruposAprovacao: geral ? null : gestor.gruposAprovacao,
    travaASiMesmo: !geral,
  }
}

export type LimitesDaTela = ReturnType<typeof limitesDaTela>

/** Excluir recusado porque algo aponta para o usuário (venda, estoque, OS, liberação...). */
export const COM_HISTORICO = 'Este usuário tem histórico no sistema. Desative em vez de excluir.'
// Mesma frase para id de outra Conta e id inexistente: não revela que o registro existe (AGENTS.md, "Multi-grupo").
export const MENSAGEM_NAO_ENCONTRADO = 'Usuário não encontrado'
export const MENSAGEM_ESCOLHA_A_LOJA = 'Escolha a loja do usuário'

// Excluir apaga o login e esbarra no histórico (vendas, OS) que aponta para o usuário.
export function podeExcluir(gestor: { papel: string }): boolean {
  return gestor.papel === 'admin_geral'
}

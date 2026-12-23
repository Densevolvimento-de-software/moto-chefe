import type { LucideIcon } from 'lucide-react'
import { ROTA_PAINEL_FABRICA } from '@/lib/painel-fabrica'
import { PAPEL_FABRICA } from '@/lib/login-fabrica'
import { ROTA_ACESSOS_FABRICA } from '@/lib/acessos-fabrica'
import { ROTA_LIBERACAO_GRADUAL } from '@/lib/liberacao-gradual-mudanca'
import { ROTA_CHAVE_MOTOCHEFE, ROTA_LOJAS_MOTOCHEFE } from '@/lib/motochefe-marcacao'
import { ROTA_METAS_INDIVIDUAIS, TITULO_METAS_E_COMISSAO } from '@/lib/metas-individuais-opcao'
import { ROTA_DEFINIR_METAS_INDIVIDUAIS } from '@/lib/metas-individuais'
import { CHAVE_PENDENCIAS_CHECKLIST, type ChaveLiberacao } from '@/lib/liberacao-gradual-lista'
import { ehLojaCd } from '@/lib/loja-cd'
import {
  ArrowLeftRight, BarChart3, Bike, Building2, CalendarDays, CalendarRange,
  ClipboardList, CreditCard, Database, FileBarChart, FileSpreadsheet, FileText, Receipt,
  HandCoins, Headset, Home, IdCard, Landmark, Layers, Megaphone, Package,
  Package2, PackageCheck, PackagePlus, QrCode, Radar, Settings2, Shield,
  ShoppingBag, ShoppingCart, Tag, Tags, Target, Ticket, TrendingDown, Users, Wallet, FolderOpen,
  Wrench, ListChecks, Calculator, Trophy, ReceiptText, FileSignature, BadgeDollarSign, History, Star, Network, BadgeCheck, KeyRound, Store, FlaskConical, HeartPulse} from 'lucide-react'

// 'cargo' é o papel interno de quem tem cargo da Conta (#449): sozinho não dá poder nenhum. Com
// cargo achado, a sessão troca 'cargo' pelo papel base (usuarioComCargo, #616).
export type Papel = 'admin_geral' | 'admin_socio' | 'aux_adm' | 'vendedor' | 'mecanico' | 'motorista' | 'cargo'
export type Slug = 'comercial' | 'oficina' | 'estoque' | 'financeiro' | 'gestao' | 'configuracao' | 'plataforma'

export type ItemNav = {
  /** Chave gravada em usuarios.modulos_extras/bloqueados. Estável: não muda se o href mudar. */
  id: string
  href: string
  label: string
  icon: LucideIcon
  /** null = só aparece solto no sidebar, sem hub (Dashboard). */
  categoria: Slug | null
  /** Subtítulo dentro da categoria; itens da mesma seção ficam juntos em ITENS. */
  secao?: string
  papeis: Papel[]
  /** Também solto no topo do sidebar, além de aparecer no hub da categoria. */
  destaque?: true
  /** Permissão não sai da tabela; quem chama informa em RegrasProprias. */
  regraPropria?: true
  /**
   * Liberação gradual (ADR-0022) que governa o item: desligada para o grupo, some do menu e dos hubs
   * para todo papel. Ligada, o papel de `papeis` continua valendo. Vem com `regraPropria`, que o
   * tira do seletor de módulo por pessoa.
   */
  liberacao?: ChaveLiberacao
  /** Some do menu e dos hubs, mas a rota continua liberada para quem tem a permissão. */
  oculto?: true
  /**
   * Só quem TEM o papel admin_geral como papel principal (#306): nem liberação individual
   * (modulosExtras) nem papel extra abrem. É a mesma regra das actions dessas telas.
   */
  soAdminGeral?: true
  /**
   * Só o papel abre, nunca a liberação individual: a tela depende de poder que o papel dá
   * nas actions (Usuários, #322). Liberar daria só um link que redireciona.
   */
  soPeloPapel?: true
  /**
   * Liberação individual (modulosExtras) só vale para estes papéis; os de `papeis` continuam
   * pelo papel e cargo não recebe. Entrada (#488): liberável só para aux_adm (decisão do Luis).
   */
  liberavelPara?: (Papel | 'admin_rede')[]
  /**
   * Permissão, não página (#617): fora do menu e da matriz de rotas. O href é só âncora, único
   * na tabela.
   */
  semTela?: true
  /**
   * Só o admin_geral liga ou desliga a liberação individual: nem o sócio que a tem a repassa
   * (gestao-usuarios).
   */
  soAdminGeralLibera?: true
  /**
   * Opção do grupo ativo (#443; hoje só metas individuais): como `liberacao`, a regra vem do grupo e
   * o papel de `papeis` continua valendo. Vem com `regraPropria` e `soPeloPapel`.
   */
  opcaoDoGrupo?: true
}

export type UsuarioNav = {
  papel: string
  papeisExtras?: string[] | null
  modulosExtras?: string[] | null
  modulosBloqueados?: string[] | null
  /** Persona do admin_rede num grupo liberado de outra Conta (#517). */
  grupoLiberado?: string | null
  /** `lojas.tipo` da loja do cadastro. 'cd' restringe o menu de quem não é de ADMINS à lista ITENS_DO_CD (#631). */
  lojaTipo?: string | null
}

// Telas da Conta inteira (dado pessoal, log): a persona do admin_rede (#517) não
// abre, porque mostrariam os outros grupos da Conta dona.
const FORA_DA_PERSONA = ['log', 'dados-funcionarios', 'cargos']

/** Resultado das regras que não cabem na tabela de papel, por id de item. */
export type RegrasProprias = Record<string, boolean>

// A categoria tem ícone próprio. Não usar o ícone do primeiro item visível: o
// primeiro item muda conforme a permissão de quem olha, e o menu ficaria com
// ícone diferente para cada papel.
export const CATEGORIAS: { slug: Slug; nome: string; icon: LucideIcon }[] = [
  { slug: 'comercial',    nome: 'Comercial',         icon: ShoppingCart },
  { slug: 'oficina',      nome: 'Oficina',           icon: Wrench },
  { slug: 'estoque',      nome: 'Estoque & Fábrica', icon: Package },
  { slug: 'financeiro',   nome: 'Financeiro',        icon: Wallet },
  { slug: 'gestao',       nome: 'Gestão',            icon: Target },
  { slug: 'configuracao', nome: 'Configuração',      icon: Settings2 },
  { slug: 'plataforma',   nome: 'Plataforma',        icon: Network },
]

const SUPER:     Papel[] = ['admin_geral']
export const ADMINS: Papel[] = [...SUPER, 'admin_socio']
const GESTORES:  Papel[] = [...ADMINS, 'aux_adm']
const COMERCIAL: Papel[] = [...GESTORES, 'vendedor']
const TODOS:     Papel[] = [...COMERCIAL, 'mecanico']
// Motorista fica FORA de TODOS de propósito: TODOS abre a oficina inteira (OS,
// agenda, garantia, cupom, peças), que não é trabalho dele. Ele entra no sistema
// só para pegar o holerite, então só os itens marcados com BASICO aparecem.
const BASICO:    Papel[] = [...TODOS, 'motorista', 'cargo']

// `oculto: true` temporário: menu enxuto para a apresentação de 06/10/2026.
// Sai com o revert do PR, quando o Luis decidir.
export const ITENS: ItemNav[] = [
  { id: 'dashboard',      href: '/dashboard',      label: 'Dashboard',         icon: Home,          categoria: null,           papeis: BASICO,    destaque: true },
  // Página pessoal, não operacional: fica solta no menu como o Dashboard, sem
  // categoria. Último dos destaques para não empurrar Vendas e OS para baixo.
  { id: 'meus-documentos', href: '/meus-documentos', label: 'Meus Documentos',  icon: FolderOpen,    categoria: null,           papeis: BASICO,    destaque: true },

  // ── Comercial
  { id: 'vendas',         href: '/vendas',         label: 'Vendas',            icon: ShoppingCart,  categoria: 'comercial',    papeis: COMERCIAL, destaque: true },
  { id: 'notas-emitidas', href: '/notas-emitidas', label: 'Notas Emitidas',    icon: FileText,      categoria: 'comercial',    papeis: GESTORES, soPeloPapel: true },
  { id: 'pendencias-checklist', href: '/pendencias-checklist', label: 'Pendências de checklist', icon: ListChecks, categoria: 'comercial', papeis: GESTORES, liberacao: CHAVE_PENDENCIAS_CHECKLIST, regraPropria: true, soPeloPapel: true },
  { id: 'demandas',       href: '/demandas',       label: 'Demandas',          icon: ClipboardList, categoria: 'comercial',    papeis: COMERCIAL },
  { id: 'clientes',       href: '/clientes',       label: 'Clientes',          icon: Users,         categoria: 'comercial',    papeis: COMERCIAL },
  { id: 'atendimento',    href: '/atendimento',    label: 'Atendimento',       icon: Headset,       categoria: 'comercial',    papeis: GESTORES, oculto: true },
  { id: 'marketing',      href: '/marketing',      label: 'Marketing',         icon: Megaphone,     categoria: 'comercial',    papeis: GESTORES, oculto: true },
  { id: 'simulador',      href: '/simulador',      label: 'Simulador',         icon: Calculator,    categoria: 'comercial',    papeis: COMERCIAL },
  { id: 'radar',          href: '/radar',          label: 'RADAR',             icon: Radar,         categoria: 'comercial',    papeis: COMERCIAL },

  // ── Oficina
  { id: 'ordens-servico', href: '/ordens-servico', label: 'Ordens de Serviço', icon: Wrench,        categoria: 'oficina',      papeis: TODOS,     destaque: true },
  { id: 'agenda',         href: '/agenda',         label: 'Agenda Oficina',    icon: CalendarDays,  categoria: 'oficina',      papeis: TODOS },
  { id: 'garantias',      href: '/garantias',      label: 'Garantias',         icon: Shield,        categoria: 'oficina',      papeis: TODOS },
  { id: 'cupons',         href: '/cupons',         label: 'Cupons de Revisão', icon: Ticket,        categoria: 'oficina',      papeis: TODOS },
  { id: 'servicos',       href: '/servicos',       label: 'Serviços',          icon: ListChecks,    categoria: 'oficina',      papeis: GESTORES },
  { id: 'montagens',      href: '/montagens',      label: 'Montagens',         icon: Wrench,        categoria: 'oficina',      papeis: GESTORES },
  { id: 'pecas',          href: '/pecas',          label: 'Peças',             icon: Package2,      categoria: 'oficina',      papeis: TODOS },
  { id: 'pecas-fabrica',  href: '/pecas-fabrica',  label: 'Retirada de Peças', icon: PackageCheck,  categoria: 'oficina',      papeis: GESTORES },

  // ── Estoque & Fábrica
  { id: 'showroom',       href: '/estoque',        label: 'Showroom',          icon: Package,       categoria: 'estoque',      papeis: COMERCIAL, destaque: true },
  // Sócio e admin geral pelo papel; liberável por pessoa só para aux_adm, nunca por cargo (#488, decisão do Luis).
  { id: 'entrada',        href: '/entrada',        label: 'Entrada',           icon: PackagePlus,   categoria: 'estoque',      papeis: ADMINS, liberavelPara: ['aux_adm'] },
  { id: 'radar-fiscal',   href: '/radar-fiscal',   label: 'Notas Recebidas',   icon: Radar,         categoria: 'estoque',      papeis: SUPER, soAdminGeral: true },
  { id: 'transferencias', href: '/transferencias', label: 'Transferências',    icon: ArrowLeftRight, categoria: 'estoque',     papeis: COMERCIAL },
  { id: 'precificacao',   href: '/precificacao',   label: 'Precificação',      icon: Tag,           categoria: 'estoque',      papeis: ADMINS },
  { id: 'compras',        href: '/compras',        label: 'Compras',           icon: ShoppingBag,   categoria: 'estoque',      papeis: ADMINS },
  { id: 'relatorio-fabrica', href: '/relatorio-fabrica', label: 'Relatório Fábrica', icon: FileBarChart, categoria: 'estoque', papeis: GESTORES },

  // ── Financeiro
  { id: 'caixa',          href: '/caixa',          label: 'Caixa',             icon: Wallet,        categoria: 'financeiro',   papeis: GESTORES },
  { id: 'pix',            href: '/pix-mcp',        label: 'PIX',               icon: QrCode,        categoria: 'financeiro',   papeis: COMERCIAL },
  { id: 'conciliacao',    href: '/conciliacao',    label: 'Conciliação',       icon: CreditCard,    categoria: 'financeiro',   papeis: GESTORES },
  { id: 'cartoes',        href: '/cartoes',        label: 'Cartões de Crédito', icon: CreditCard,   categoria: 'financeiro',   papeis: ADMINS, oculto: true },
  { id: 'contas-pagar',   href: '/contas-pagar',   label: 'Contas a Pagar',    icon: Receipt,       categoria: 'financeiro',   papeis: ADMINS },
  { id: 'despesas',       href: '/despesas',       label: 'Despesas',          icon: TrendingDown,  categoria: 'financeiro',   papeis: ADMINS },
  { id: 'financeiro',     href: '/financeiro',     label: 'Financeiro',        icon: BarChart3,     categoria: 'financeiro',   papeis: ADMINS },
  { id: 'dre',            href: '/admin/dre',      label: 'DRE',               icon: FileSpreadsheet, categoria: 'financeiro', papeis: ADMINS },
  { id: 'folha',          href: '/folha-pagamento', label: 'Folha de Pagamento', icon: HandCoins,   categoria: 'financeiro',   papeis: ADMINS },

  // ── Gestão
  { id: 'coletiva',       href: '/relatorios/coletiva',   label: 'Reunião de Vendas', icon: Trophy,    categoria: 'gestao',       papeis: ADMINS },
  { id: 'fechamento',     href: '/relatorios/fechamento', label: 'Fechamento',  icon: FileBarChart,  categoria: 'gestao',       papeis: ADMINS },
  { id: 'individual',     href: '/relatorios/individual', label: 'Desempenho Individual', icon: IdCard, categoria: 'gestao',    papeis: ADMINS },
  { id: 'metas',          href: '/admin/metas',    label: 'Metas',             icon: Target,        categoria: 'gestao',       papeis: GESTORES },
  // Opção do grupo (#443): só admin_geral e admin_socio, e só em grupo com as metas individuais ligadas. aux_adm não define.
  { id: 'definir-metas-individuais', href: ROTA_DEFINIR_METAS_INDIVIDUAIS, label: 'Metas individuais', icon: Users, categoria: 'gestao', papeis: ADMINS, regraPropria: true, opcaoDoGrupo: true, soPeloPapel: true },
  { id: 'calendario',     href: '/calendario',     label: 'Calendário',        icon: CalendarRange, categoria: 'gestao',       papeis: BASICO },
  { id: 'avaliacoes-google', href: '/admin/avaliacoes-google', label: 'Avaliações Google', icon: Star, categoria: 'gestao', papeis: ADMINS, soPeloPapel: true },
  { id: 'comunicados',    href: '/admin/comunicados', label: 'Comunicados',    icon: Megaphone,     categoria: 'gestao',       papeis: ADMINS },
  { id: 'veiculos-historico', href: '/admin/veiculos-historico', label: 'Histórico de Veículos', icon: FileText, categoria: 'gestao', papeis: ADMINS, oculto: true },
  { id: 'acoes',          href: '/admin/acoes',    label: 'Ações',             icon: Database,      categoria: 'gestao',       papeis: SUPER, soAdminGeral: true, oculto: true },

  // ── Configuração: a ordem aqui é a ordem no menu, e cada `secao` vira um subtítulo.
  { id: 'usuarios',       href: '/admin/usuarios', label: 'Usuários',          icon: Users,         categoria: 'configuracao', secao: 'Acesso', papeis: ADMINS, soPeloPapel: true },
  { id: 'log',            href: '/admin/log',      label: 'Log de acessos',    icon: History,       categoria: 'configuracao', secao: 'Acesso', papeis: ADMINS },
  // Gerenciar cargos (#617): o admin_geral liga por pessoa. O formulário grava o papel real, por isso
  // o admin_rede também; a sessão o traduz para admin_socio antes de chegar aqui.
  { id: 'cargos',         href: '/admin/usuarios#cargos', label: 'Gerenciar cargos', icon: BadgeCheck, categoria: 'configuracao', secao: 'Acesso', papeis: SUPER, liberavelPara: ['admin_socio', 'admin_rede'], oculto: true, semTela: true, soAdminGeralLibera: true },
  // Só pelo papel: a tela troca o PIX dos colegas, para onde vai o pagamento (#680).
  // Aba de Usuários: o menu monta a entrada em itensDoUsuario (navegacao-servidor.ts); a rota segue liberada.
  { id: 'dados-funcionarios', href: '/admin/dados-funcionarios', label: 'Dados de Funcionários', icon: IdCard, categoria: 'configuracao', secao: 'Acesso', papeis: ADMINS, soPeloPapel: true, oculto: true },
  { id: 'notas-fiscais',  href: '/admin/notas-fiscais', label: 'Notas Fiscais', icon: ReceiptText,   categoria: 'configuracao', secao: 'Fiscal e documentos', papeis: ADMINS },
  { id: 'bling',          href: '/admin/bling',    label: 'Bling',             icon: Settings2,     categoria: 'configuracao', secao: 'Fiscal e documentos', papeis: SUPER, soAdminGeral: true, oculto: true },
  // aux_adm vê o contrato do grupo para orientar a loja; só sócio e admin_geral editam.
  { id: 'contratos',      href: '/admin/contratos', label: 'Contratos',        icon: FileSignature, categoria: 'configuracao', secao: 'Fiscal e documentos', papeis: GESTORES },
  { id: 'modelos',        href: '/admin/modelos',  label: 'Modelos',           icon: Bike,          categoria: 'configuracao', secao: 'Cadastros', papeis: ADMINS },
  { id: 'categorias-caixa', href: '/admin/categorias-caixa', label: 'Categorias de Caixa', icon: Tags, categoria: 'configuracao', secao: 'Cadastros', papeis: ADMINS },
  { id: 'maquininhas',    href: '/admin/maquininhas', label: 'Maquininhas',  icon: CreditCard,    categoria: 'configuracao', secao: 'Cadastros', papeis: ADMINS },
  { id: 'bancos',         href: '/admin/bancos',   label: 'Bancos',            icon: Landmark,      categoria: 'configuracao', secao: 'Cadastros', papeis: ADMINS },
  { id: 'calendario-categorias', href: '/admin/calendario-categorias', label: 'Categorias de Calendário', icon: CalendarRange, categoria: 'configuracao', secao: 'Cadastros', papeis: ADMINS },
  { id: 'canais',         href: '/admin/canais',   label: 'Canais',            icon: Megaphone,     categoria: 'configuracao', secao: 'Cadastros', papeis: GESTORES, oculto: true },
  { id: 'origens',        href: '/admin/origens',  label: 'Origens',           icon: Tag,           categoria: 'configuracao', secao: 'Cadastros', papeis: GESTORES },
  { id: 'kommo',          href: '/admin/kommo',    label: 'Kommo',             icon: Headset,       categoria: 'configuracao', secao: 'Cadastros', papeis: SUPER, soAdminGeral: true, oculto: true },

  // ── Plataforma: administração do MOVA como produto, só admin_geral (salvo Lojas, que o admin_socio lê, #632).
  { id: 'grupos',         href: '/admin/grupos',   label: 'Grupos',            icon: Layers,        categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
  // O admin_geral edita; o admin_socio (e o admin_rede, que chega como sócio) só lê, com o CNPJ de cada loja (#632). Só pelo papel.
  { id: 'lojas',          href: '/admin/lojas',    label: 'Lojas',             icon: Building2,     categoria: 'plataforma', papeis: ADMINS, soPeloPapel: true },
  { id: 'adesoes',        href: '/admin/adesoes',  label: 'Adesões',           icon: FileSignature, categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
  { id: 'mensalidades',   href: '/admin/mensalidades', label: 'Mensalidades',  icon: BadgeDollarSign, categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
  // Números do mês da cobrança do MOVA (#971): só leitura, de todas as lojas; só o admin_geral.
  { id: 'saude-financeira', href: '/admin/saude-financeira', label: 'Saúde financeira', icon: HeartPulse, categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
  // Tabela de preço sugerido da MotoChefe (#522): da plataforma, só admin_geral carrega.
  { id: 'precos-padrao',  href: '/admin/precos-padrao', label: 'Preços MotoChefe', icon: BadgeDollarSign, categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
  // Lojas que a API de leitura da MotoChefe Brasil devolve, e as Contas autorizadas (#321): só o admin_geral.
  { id: 'lojas-motochefe', href: ROTA_LOJAS_MOTOCHEFE, label: 'Lojas MotoChefe', icon: Store, categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
  // Chave da API MotoChefe Brasil (#322): gerar, trocar e revogar; só o admin_geral.
  { id: 'chave-motochefe', href: ROTA_CHAVE_MOTOCHEFE, label: 'Chave da API', icon: KeyRound, categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
  // Liberação gradual (#364, ADR-0022): ligar uma função para alguns grupos e depois para todos; só o admin_geral.
  { id: 'liberacao-gradual', href: ROTA_LIBERACAO_GRADUAL, label: 'Liberação gradual', icon: FlaskConical, categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
  { id: 'metas-individuais', href: ROTA_METAS_INDIVIDUAIS, label: TITULO_METAS_E_COMISSAO, icon: Users, categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
  // Estoque e vendas MotoChefe de todas as Contas para a fábrica: lê fora da Conta, por isso
  // no menu só o admin_geral, sem liberação individual; o login da fábrica abre por visivel().
  { id: 'painel-fabrica', href: ROTA_PAINEL_FABRICA, label: 'Painel Fábrica MotoChefe', icon: FileBarChart, categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
  // Login e senha da fábrica (papel `fabrica`), fora do /admin/usuarios de propósito (#3).
  { id: 'acessos-fabrica', href: ROTA_ACESSOS_FABRICA, label: 'Acessos da Fábrica', icon: IdCard, categoria: 'plataforma', papeis: SUPER, soAdminGeral: true },
]

// Telas que quem tem o CD como loja e não é de ADMINS abre (#631, D3, ADR-0030): lista branca de ids de ITENS. A lista só tira,
// nunca dá: cada tela continua dependendo do papel (o aux_adm no CD não ganha Compras, que é de ADMINS). Item novo em ITENS
// fica fora do CD até entrar aqui.
export const ITENS_DO_CD: readonly string[] = [
  'dashboard', 'meus-documentos', 'showroom', 'entrada', 'transferencias', 'compras', 'montagens',
  'usuarios', 'folha', 'calendario', 'acoes', 'lojas',
]

// Cópia deliberada de temPapel em @/lib/auth:68 — este arquivo não pode
// importar @/lib/auth (carrega o db no topo do módulo). As duas funções
// precisam mudar juntas se a regra de papel/papeisExtras mudar.
function temPapelNav(usuario: UsuarioNav, papel: string): boolean {
  return usuario.papel === papel || (usuario.papeisExtras ?? []).includes(papel)
}

/** A liberação individual deste item vale para o papel? (Sem restrição, vale para todos.) */
export function liberavelPara(item: Pick<ItemNav, 'liberavelPara'>, papel: string): boolean {
  return !item.liberavelPara || item.liberavelPara.some(p => p === papel)
}

function visivel(item: ItemNav, usuario: UsuarioNav, regras: RegrasProprias): boolean {
  // Bloqueio individual ganha de tudo — inclusive de liberação individual.
  if ((usuario.modulosBloqueados ?? []).includes(item.id)) return false
  // Login da fábrica: só o painel dela, nem com liberação individual (rotas da API que
  // liberam por modulosExtras não passam pelo middleware).
  if (usuario.papel === PAPEL_FABRICA) return item.href === ROTA_PAINEL_FABRICA
  // CD: o papel principal fora de ADMINS só passa com a tela na lista do CD, antes de tudo o mais para que nem a liberação
  // individual, nem o papel extra, nem a regra do grupo abram tela fora dela. Decide pelo tipo da loja, sem ler a chave do grupo.
  if (ehLojaCd(usuario.lojaTipo) && !ADMINS.some(p => p === usuario.papel) && !ITENS_DO_CD.includes(item.id)) return false
  if (usuario.grupoLiberado && FORA_DA_PERSONA.includes(item.id)) return false
  if (item.liberacao || item.opcaoDoGrupo) {
    if (regras[item.id] !== true) return false
  } else if (item.regraPropria) return regras[item.id] === true
  if (item.soAdminGeral) return usuario.papel === 'admin_geral'
  if (!item.soPeloPapel && liberavelPara(item, usuario.papel) && (usuario.modulosExtras ?? []).includes(item.id)) return true
  return item.papeis.some(p => temPapelNav(usuario, p))
}

export function itensVisiveis(usuario: UsuarioNav, regras: RegrasProprias): ItemNav[] {
  return ITENS.filter(i => visivel(i, usuario, regras))
}

// O que o sidebar e os hubs mostram. Separado de itensVisiveis porque item
// oculto continua acessível pela URL — oculta só a visualização.
export function itensDoMenu(usuario: UsuarioNav, regras: RegrasProprias): ItemNav[] {
  return itensVisiveis(usuario, regras).filter(i => !i.oculto)
}

export function podeAcessar(usuario: UsuarioNav, href: string, regras: RegrasProprias): boolean {
  const item = ITENS.find(i => i.href === href)
  // Rota fora da tabela não é liberada por omissão — quem adicionar página nova
  // precisa declará-la aqui, e é isso que a torna alcançável.
  if (!item) return false
  return visivel(item, usuario, regras)
}

/**
 * Gate de action por módulo, com a regra do menu: lista positiva, então papel novo (como
 * 'cargo') não entra por omissão. Item com regraPropria não serve aqui.
 */
export function acessaModulo(usuario: UsuarioNav, id: string): boolean {
  const item = ITENS.find(i => i.id === id)
  return !!item && !item.regraPropria && visivel(item, usuario, {})
}

/**
 * Rota do menu que fica ativa no caminho atual: a de maior prefixo de segmento. Assim "/admin/motochefe" não acende
 * junto com a rota irmã "/admin/motochefe/chave". Subrota de detalhe (ex.: /estoque/<id>) continua no item pai.
 */
export function rotaAtivaDoMenu(caminho: string, rotas: string[]): string | null {
  // Dados dos funcionários é aba de Usuários e não tem item próprio no menu: a rota acende Usuários.
  const usuarios = '/admin/usuarios'
  const dados = '/admin/dados-funcionarios'
  const naAbaDados = caminho === dados || caminho.startsWith(`${dados}/`)
  if (naAbaDados && !rotas.includes(dados) && rotas.includes(usuarios)) caminho = usuarios
  let melhor: string | null = null
  for (const rota of rotas) {
    const casa = caminho === rota || caminho.startsWith(`${rota}/`)
    if (casa && (melhor === null || rota.length > melhor.length)) melhor = rota
  }
  return melhor
}

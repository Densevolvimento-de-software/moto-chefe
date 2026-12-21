// Uma chave com dois usos de propósito: o dossiê do aux_adm (#447) e o selo de checklist (#448) abrem juntos.
export const CHAVE_PENDENCIAS_CHECKLIST = 'pendencias_checklist' as const

// Liberação da permissão de NF de saída por vendedor (ADR-0024). A concessão por pessoa fica em usuarios.emite_nf_saida.
export const CHAVE_NF_SAIDA_VENDEDOR = 'nf_saida_vendedor' as const
// Painel do mecânico sem o faturamento da loja (dashboard; só o papel mecanico).
export const CHAVE_DASHBOARD_MECANICO_SEM_FATURAMENTO = 'dashboard_mecanico_sem_faturamento' as const

// Catálogo de peças por loja (#641): o dono do item é a loja com linha em pecas_estoque_loja. Renomear perde o estado gravado.
export const CHAVE_CATALOGO_PECAS_POR_LOJA = 'catalogo_pecas_por_loja' as const
// Entrada de XML que move moto já cadastrada de outro CNPJ da Conta (ADR-0026; Cesar, 08/12). Decide pelo grupo da loja de
// destino. Desligada, a moto volta a ser recusa de chassi já cadastrado, como antes.
export const CHAVE_MOVER_MOTO_OUTRO_CNPJ = 'mover_moto_outro_cnpj' as const
// "Cancelar venda" com a NF de devolução Autorizada (#713). Decide pelo grupo da loja da venda; desligada, é o comportamento de antes da #713.
export const CHAVE_CANCELAR_VENDA_DEVOLVIDA = 'cancelar_venda_devolvida' as const
// Grupo com mais de um CNPJ e CD no cadastro (ADR-0026, #632). Decide pelo grupo da loja que se cria. Desligada, o grupo
// usa um CNPJ só e não tem CD, como antes.
export const CHAVE_GRUPO_VARIOS_CNPJS = 'grupo_varios_cnpjs' as const
// Editar natureza, CFOP, NCM, CEST e origem só na nota de moto (#842, ADR-0031). Fiscal, exceção do ADR-0022 decidida pelo Luis:
// vale o grupo do CNPJ que emite a NF, como `nf_ano_revisao`. Desligada, a nota sai pela regra e pela ficha, como antes.
export const CHAVE_NF_TRIBUTACAO_EDITAVEL = 'nf_tributacao_editavel' as const
// Open Finance conta a conta (#634, ADR-0028): leitura e lista das contas da URL do mcp.ai, por grupo. Decide pelo grupo do
// registro, nunca pelo grupo ativo do menu. Desligada, a rota recusa e nenhuma tela de hoje muda.
export const CHAVE_OPEN_FINANCE_POR_CONTA = 'open_finance_por_conta' as const
// Precificação: copiar os preços de uma loja para outras do grupo (#932). Decide pelo grupo da loja de origem, que o servidor confere
// ser o do grupo ativo. Desligada, a Precificação fica como era, sem o botão, e a ação recusa.
export const CHAVE_COPIAR_PRECOS_LOJAS = 'copiar_precos_lojas' as const

// Lista única das Liberações gradual (ADR-0022). A chave fica gravada no banco: renomear uma chave
// perde o estado dela. Tirar uma chave daqui é o passo de remoção (#365).
export const LIBERACOES_GRADUAIS = [
  { chave: 'despesas_conta_outro_cnpj', nome: 'Despesas: conta de outro CNPJ' },
  { chave: 'bancos_conta_outro_cnpj', nome: 'Bancos: conta de outro CNPJ' },
  { chave: CHAVE_PENDENCIAS_CHECKLIST, nome: 'Pendências de checklist' },
  { chave: 'nf_ano_revisao', nome: 'NF de moto: revisão e ano na observação' },
  { chave: CHAVE_NF_SAIDA_VENDEDOR, nome: 'NF de saída pelo vendedor' },
  { chave: CHAVE_DASHBOARD_MECANICO_SEM_FATURAMENTO, nome: 'Dashboard do mecânico: sem faturamento da loja' },
  { chave: CHAVE_CATALOGO_PECAS_POR_LOJA, nome: 'Peças: catálogo por loja' },
  { chave: CHAVE_GRUPO_VARIOS_CNPJS, nome: 'Grupo com vários CNPJs' },
  { chave: CHAVE_OPEN_FINANCE_POR_CONTA, nome: 'Open Finance: respostas por conta' },
  { chave: CHAVE_MOVER_MOTO_OUTRO_CNPJ, nome: 'Entrada: moto de outro CNPJ do grupo' },
  { chave: CHAVE_CANCELAR_VENDA_DEVOLVIDA, nome: 'Vendas: cancelar venda com NF devolvida' },
  { chave: CHAVE_NF_TRIBUTACAO_EDITAVEL, nome: 'NF de moto: editar a tributação na nota' },
  { chave: CHAVE_COPIAR_PRECOS_LOJAS, nome: 'Precificação: copiar preços para outras lojas' },
] as const

export type ChaveLiberacao = (typeof LIBERACOES_GRADUAIS)[number]['chave']

export const ESTADOS_LIBERACAO = ['desligada', 'escolhidos', 'todos'] as const
export type EstadoLiberacao = (typeof ESTADOS_LIBERACAO)[number]

const NOMES = Object.fromEntries(LIBERACOES_GRADUAIS.map(l => [l.chave, l.nome])) as Record<ChaveLiberacao, string>

export const nomeDaLiberacao = (chave: ChaveLiberacao): string => NOMES[chave]

// Formato de toda chave da lista (snake_case). O pedido de exclusão recebe a chave de FORA da lista, então só passa o que
// tem este formato: texto cru, enorme ou com caractere de controle nunca chega ao banco nem ao log.
export const FORMATO_DA_CHAVE = /^[a-z0-9_]{1,64}$/
export const ehFormatoDeChave = (valor: unknown): valor is string => typeof valor === 'string' && FORMATO_DA_CHAVE.test(valor)

export function ehChaveDaLista(valor: string): valor is ChaveLiberacao {
  return LIBERACOES_GRADUAIS.some(liberacao => liberacao.chave === valor)
}

export function ehEstado(valor: string): valor is EstadoLiberacao {
  return (ESTADOS_LIBERACAO as readonly string[]).includes(valor)
}

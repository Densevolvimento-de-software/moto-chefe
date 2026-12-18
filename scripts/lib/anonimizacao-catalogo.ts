/**
 * Classificação de cada coluna com dado pessoal, segredo ou arquivo da réplica de staging.
 * Fonte da tabela humana: docs/infra/staging-replica-inventario.md. Mudou uma regra aqui, mude lá.
 *
 * Colunas que não aparecem aqui ficam como estão. A conferência do anonimizar-replica.ts
 * lista pelo nome as colunas com nome suspeito que não têm regra, para revisão.
 */
import type { TipoFalso } from './anonimizacao'

export type Regra =
  | { k: 'mapa'; tipo: TipoFalso } // troca por falso do tipo; mesmo valor, mesmo falso em todas as tabelas
  | { k: 'mapa_se'; tipo: TipoFalso; matches: string } // igual ao mapa, mas só para valor que casa o regex (Postgres `~`); o resto fica
  | { k: 'fixo'; valor: string } // valor fixo (texto, data, enum ou jsonb)
  | { k: 'texto' } // texto livre: placeholder
  | { k: 'nulo' } // dado técnico sensível (IP, geo, hash, URL de arquivo): NULL
  | { k: 'segredo' } // credencial: NULL, ou '' se a coluna é NOT NULL
  | { k: 'ruido'; por: string; modo: 'soma' | 'fator' } // valor ligado a pessoa: deslocado por um número fixo por usuário
  | { k: 'pix' } // chave PIX: falso conforme o tipo da chave
  | { k: 'senha_teste' } // auth.users.encrypted_password: bcrypt da SEED_SENHA
  | { k: 'manter'; motivo: string }

/**
 * A tabela não existe na cópia, mas uma migração do repo a cria (ex.: cnpjs_grupo, 0227; precificacao_loja, 0262): a regra dela
 * vale depois da migração, e até lá é pulada. `\b` impede `precificacao` de casar com `precificacao_loja`.
 */
export function criadaPorMigracao(tabela: string, migracoes: string): boolean {
  const nome = tabela.split('.').pop()!
  return new RegExp(`create table (if not exists )?(public\\.)?${nome}\\b`, 'i').test(migracoes)
}

/** Ação numa chave de um jsonb (caminho a partir da raiz). */
/** `matches`: regex (Postgres `~`) que o valor precisa casar para a ação valer; sem ele, texto comum na mesma chave viraria falso. */
export type AcaoJson = { caminho: string[]; acao: Regra | { k: 'remover' }; matches?: string }

/** Forma de CEP (com ou sem traço). Vale para a cidade só quando o valor tem essa forma. */
export const CEP_NO_LUGAR_DE_CIDADE = '^[0-9]{5}-?[0-9]{3}$'

/**
 * Colunas de vocabulário e catálogo (modelo, código e nome de produto, precificação, marca, categoria).
 * Um valor que aparece aqui não é nome de pessoa, mesmo que também seja o nome de um lead: a varredura
 * ignora esse valor como nome (inventário §6, item 2). Não entram na anonimização.
 */
export const COLUNAS_DE_VOCABULARIO: string[] = [
  'modelos.modelo', 'ordens_servico.modelo_externo', 'ordens_servico.marca_externa',
  'veiculos_historico.modelo', 'veiculos_historico.marca', 'precificacao.nome', 'precificacao_loja.nome', 'simulador_precos.nome',
  'motos_fiscal.c_prod', 'os_itens.descricao', 'despesas.categoria', 'despesas_open_finance.categoria',
]

/**
 * Forma de pagamento dentro de cada item das listas (código do sistema: pix, cartao_credito...). Vocabulário, como
 * as colunas acima. O valor 'Não informado' também está em vendas.cliente_nome (529 vendas): sem isto, entra
 * como nome original e acusa a lista na varredura.
 */
export const CAMINHOS_DE_VOCABULARIO_JSON: [string, string[]][] = [
  ['vendas.pagamentos', ['*', 'tipo']],
  ['ordens_servico.pagamentos', ['*', 'tipo']],
  ['vendas_pecas.pagamentos', ['*', 'tipo']],
  ['documentos_assinatura.dados_json', ['pagamentos', '*', 'tipo']],
]

/** Caminhos de jsonb com nome de empresa (loja, razão social de vendedora): mantidos (decisão, inventário §6, item 4). */
export const CAMINHOS_DE_EMPRESA_JSON: [string, string[]][] = [
  ['documentos_assinatura.dados_json', ['lojaNome']],
  ['documentos_assinatura.dados_json', ['vendedoraRazaoSocial']],
]

/** Colunas de cidade de cliente: o nome do município fica; a varredura não o conta como nome de pessoa. */
export const COLUNAS_DE_CIDADE: string[] = ['clientes.cidade', 'vendas.cliente_cidade']

export const COLUNAS: Record<string, Regra> = {
  // ─── Usuários e Auth ─────────────────────────────────────────────────────
  'usuarios.nome': { k: 'mapa', tipo: 'nome' },
  'usuarios.email': { k: 'mapa', tipo: 'email' },
  'usuarios.conecta': { k: 'nulo' }, // link individual do menu Conecta: pode trazer o nome da pessoa
  'usuarios_dados.cpf': { k: 'mapa', tipo: 'doc' },
  'usuarios_dados.pix_chave': { k: 'pix' },
  'usuarios_dados.data_nascimento': { k: 'fixo', valor: '1990-01-15' },
  'auth.users.email': { k: 'mapa', tipo: 'email' },
  'auth.users.encrypted_password': { k: 'senha_teste' },
  'auth.users.phone': { k: 'nulo' },
  'auth.users.last_sign_in_at': { k: 'nulo' },
  'auth.users.raw_user_meta_data': { k: 'fixo', valor: '{}' },
  'auth.users.confirmation_token': { k: 'fixo', valor: '' },
  'auth.users.recovery_token': { k: 'fixo', valor: '' },
  'auth.users.email_change_token_new': { k: 'fixo', valor: '' },
  'auth.users.email_change': { k: 'fixo', valor: '' },
  'auth.users.email_change_token_current': { k: 'fixo', valor: '' },
  'auth.users.phone_change': { k: 'fixo', valor: '' },
  'auth.users.phone_change_token': { k: 'fixo', valor: '' },
  'auth.users.reauthentication_token': { k: 'fixo', valor: '' },

  // ─── Folha (valor ligado a pessoa: deslocado, não copiado) ──────────────
  'funcionarios_config.salario': { k: 'ruido', por: 'usuario_id', modo: 'soma' },
  'funcionarios_config.ajuda_custo': { k: 'ruido', por: 'usuario_id', modo: 'soma' },
  'funcionarios_config.adiantamento_fixo': { k: 'ruido', por: 'usuario_id', modo: 'soma' },
  'funcionarios_config.comissao_percentual': { k: 'ruido', por: 'usuario_id', modo: 'fator' },
  'folha_adiantamentos.valor': { k: 'ruido', por: 'usuario_id', modo: 'soma' },
  'folha_adiantamentos.observacao': { k: 'texto' },
  'folha_ajustes_base.valor': { k: 'ruido', por: 'usuario_id', modo: 'soma' },
  'folha_ajustes_base.observacao': { k: 'texto' },
  'folha_regras_comissao.percentual': { k: 'ruido', por: 'usuario_id', modo: 'fator' },
  'folha_regras_comissao.descricao': { k: 'texto' },
  'folha_valores_reais.valor': { k: 'ruido', por: 'usuario_id', modo: 'soma' },
  'holerites.arquivo_path': { k: 'nulo' },
  'holerites.arquivo_nome': { k: 'fixo', valor: 'holerite.pdf' },

  // ─── Clientes, vendas, reservas, demandas, OS ───────────────────────────
  'clientes.nome': { k: 'mapa', tipo: 'nome' },
  'clientes.cpf_cnpj': { k: 'mapa', tipo: 'doc' },
  'clientes.sexo': { k: 'fixo', valor: 'nao_identificado' },
  'clientes.email': { k: 'mapa', tipo: 'email' },
  'clientes.celular': { k: 'mapa', tipo: 'tel' },
  'clientes.endereco': { k: 'fixo', valor: 'Rua Fictícia' },
  'clientes.numero': { k: 'mapa', tipo: 'numero' },
  'clientes.complemento': { k: 'nulo' },
  'clientes.bairro': { k: 'fixo', valor: 'Centro' },
  'clientes.cep': { k: 'mapa', tipo: 'cep' },
  'clientes.inscricao_estadual': { k: 'mapa', tipo: 'ie' },
  // Nome do município fica (DIFAL e IBGE dependem). CEP digitado no lugar da cidade (achado na cópia) é dado de pessoa: troca.
  'clientes.cidade': { k: 'mapa_se', tipo: 'cep', matches: CEP_NO_LUGAR_DE_CIDADE },
  'clientes.uf': { k: 'manter', motivo: 'UF: DIFAL e CFOP dependem dela' },

  'vendas.cliente_nome': { k: 'mapa', tipo: 'nome' },
  'vendas.cliente_cpf': { k: 'mapa', tipo: 'doc' },
  'vendas.cliente_celular': { k: 'mapa', tipo: 'tel' },
  'vendas.cliente_email': { k: 'mapa', tipo: 'email' },
  'vendas.cliente_cep': { k: 'mapa', tipo: 'cep' },
  'vendas.cliente_logradouro': { k: 'fixo', valor: 'Rua Fictícia' },
  'vendas.cliente_numero': { k: 'mapa', tipo: 'numero' },
  'vendas.cliente_complemento': { k: 'nulo' },
  'vendas.cliente_bairro': { k: 'fixo', valor: 'Centro' },
  'vendas.cliente_cidade': { k: 'mapa_se', tipo: 'cep', matches: CEP_NO_LUGAR_DE_CIDADE },
  'vendas.cliente_estado': { k: 'manter', motivo: 'UF: DIFAL e CFOP' },
  'vendas.cliente_inscricao_estadual': { k: 'mapa', tipo: 'ie' },
  'vendas.representante_nome': { k: 'mapa', tipo: 'nome' },
  'vendas.representante_cpf': { k: 'mapa', tipo: 'doc' },
  'vendas.origem_detalhe': { k: 'texto' },
  'vendas.nf_liberacao_motivo': { k: 'texto' },
  'vendas.bling_nfe_id': { k: 'nulo' }, // referência a NF no Bling, integração desligada no staging
  'vendas.entrega': { k: 'nulo' },

  'reservas.cliente_nome': { k: 'mapa', tipo: 'nome' },
  'reservas.cliente_cpf': { k: 'mapa', tipo: 'doc' },
  'reservas.cliente_celular': { k: 'mapa', tipo: 'tel' },
  'reservas.cliente_email': { k: 'mapa', tipo: 'email' },
  'reservas.cliente_cep': { k: 'mapa', tipo: 'cep' },
  'reservas.cliente_logradouro': { k: 'fixo', valor: 'Rua Fictícia' },
  'reservas.cliente_numero': { k: 'mapa', tipo: 'numero' },
  'reservas.cliente_complemento': { k: 'nulo' },
  'reservas.cliente_bairro': { k: 'fixo', valor: 'Centro' },
  'reservas.cancelamento_motivo': { k: 'texto' },

  'demandas.cliente_nome': { k: 'mapa', tipo: 'nome' },
  'demandas.cliente_cpf': { k: 'mapa', tipo: 'doc' },
  'demandas.cliente_celular': { k: 'mapa', tipo: 'tel' },
  'demandas.cliente_email': { k: 'mapa', tipo: 'email' },
  'demandas.cliente_cep': { k: 'mapa', tipo: 'cep' },
  'demandas.cliente_logradouro': { k: 'fixo', valor: 'Rua Fictícia' },
  'demandas.cliente_numero': { k: 'mapa', tipo: 'numero' },
  'demandas.cliente_complemento': { k: 'nulo' },
  'demandas.cliente_bairro': { k: 'fixo', valor: 'Centro' },

  'vendas_pecas.cliente_nome': { k: 'mapa', tipo: 'nome' },
  'vendas_pecas.cliente_documento': { k: 'mapa', tipo: 'doc' },
  'vendas_pecas_edicoes.resumo': { k: 'texto' },
  'orcamentos_pecas.cliente_nome': { k: 'mapa', tipo: 'nome' },
  'orcamentos_pecas.razao_social': { k: 'mapa', tipo: 'nome' },

  'pedidos_venda.observacao': { k: 'texto' },
  'pedidos_venda.entrega': { k: 'nulo' },

  'ordens_servico.cliente_nome_externo': { k: 'mapa', tipo: 'nome' },
  'ordens_servico.cliente_fone_externo': { k: 'mapa', tipo: 'tel' },
  'ordens_servico.cliente_documento_externo': { k: 'mapa', tipo: 'doc' },
  'ordens_servico.placa': { k: 'mapa', tipo: 'placa' },
  'ordens_servico.chassi_os': { k: 'manter', motivo: 'chassi do veículo: decisão do Luis (inventário §6.2)' },
  'ordens_servico.descricao': { k: 'texto' },
  'ordens_servico.diagnostico': { k: 'texto' },
  'ordens_servico.observacoes_finais': { k: 'texto' },
  'ordens_servico.motivo_cancelamento': { k: 'texto' },

  'agendamentos.cliente_nome': { k: 'mapa', tipo: 'nome' },
  'agendamentos.cliente_fone': { k: 'mapa', tipo: 'tel' },
  'agendamentos.descricao_cliente': { k: 'texto' },

  'cupons_revisao.cliente_nome': { k: 'mapa', tipo: 'nome' },
  'cupons_revisao.chassi': { k: 'manter', motivo: 'chassi do veículo: decisão do Luis (inventário §6.2)' },
  'cupons_revisao.observacao': { k: 'texto' },
  'cupons_revisao.motivo_cancelamento': { k: 'texto' },

  'aprovacoes_venda.motivo': { k: 'texto' },
  'transferencias.observacao': { k: 'texto' },
  'historico_estoque.observacao': { k: 'texto' },
  'motos.motivo_arquivo': { k: 'texto' },
  'garantias.descricao': { k: 'texto' },
  'garantias.observacao_encerramento': { k: 'texto' },
  'lancamentos_caixa.descricao': { k: 'texto' },
  'lancamentos_caixa.comprovante_url': { k: 'nulo' },

  // ─── Despesas, contas, PIX, cartão ──────────────────────────────────────
  'despesas.descricao': { k: 'texto' },
  'despesas.beneficiario': { k: 'mapa', tipo: 'nome' },
  'despesas_open_finance.conta_id': { k: 'mapa', tipo: 'id_externo' },
  'despesas_open_finance.transacao_id': { k: 'mapa', tipo: 'id_externo' },
  'despesas_open_finance.favorecido_nome': { k: 'mapa', tipo: 'nome' },
  'despesas_open_finance.descricao': { k: 'texto' },
  'despesas_open_finance.observacao': { k: 'texto' },
  'open_finance_contas_despesa.conta_id': { k: 'mapa', tipo: 'id_externo' },
  'open_finance_contas.conta_mcpai': { k: 'mapa', tipo: 'id_externo' },
  'open_finance_contas.item_mcpai': { k: 'mapa', tipo: 'id_externo' },
  'open_finance_contas.titular_documento': { k: 'mapa', tipo: 'doc' },
  'beneficiarios_despesa.nome': { k: 'mapa', tipo: 'nome' },
  'favorecidos_nao_operacionais.cnpj': { k: 'mapa', tipo: 'doc' },
  'favorecidos_nao_operacionais.nome_padrao': { k: 'mapa', tipo: 'nome' },
  'favorecidos_nao_operacionais.rotulo': { k: 'texto' },
  'favorecidos_nao_operacionais.motivo': { k: 'texto' },
  'contas_pagar.descricao': { k: 'texto' },
  'contas_pagar.observacao': { k: 'texto' },
  'contas_pagar_ocorrencias.observacao': { k: 'texto' },
  'marketing_investimento.observacao': { k: 'texto' },
  'pix_recebimentos.pagador_nome': { k: 'mapa', tipo: 'nome' },
  'pix_recebimentos.pagador_documento': { k: 'mapa', tipo: 'doc' },
  'pix_recebimentos.observacao': { k: 'texto' },
  'pix_recebimentos_mcp.conta_id': { k: 'mapa', tipo: 'id_externo' },
  'pix_recebimentos_mcp.transacao_id': { k: 'mapa', tipo: 'id_externo' },
  'pix_recebimentos_mcp.pagador_nome': { k: 'mapa', tipo: 'nome' },
  'pix_recebimentos_mcp.descricao': { k: 'texto' },
  'conciliacoes_cartao.nsu': { k: 'manter', motivo: 'número da transação da operadora: não identifica pessoa' },
  'importacoes_cartao.erro': { k: 'texto' },
  'fabrica_sync_loja.erro': { k: 'texto' },

  // ─── Integrações: credenciais (segredo) e ids de sistema externo ────────
  'grupos.email_contador': { k: 'mapa', tipo: 'email' },
  // 0227 copia grupos.email_contador para cá (e mantém em sincronia): a regra vale quando a tabela existir.
  'cnpjs_grupo.email_contador': { k: 'mapa', tipo: 'email' },
  'grupos.validapix_email': { k: 'segredo' },
  'grupos.validapix_password': { k: 'segredo' },
  'grupos.bling_client_id': { k: 'segredo' },
  'grupos.bling_client_secret': { k: 'segredo' },
  'grupos.telegram_chat_id': { k: 'segredo' },
  'grupos.mcpai_endpoint_url': { k: 'segredo' },
  'grupos.mcpai_contas_pix_ids': { k: 'fixo', valor: '{}' },
  'lojas.fabrica_email': { k: 'mapa', tipo: 'email' },
  'lojas.fabrica_senha': { k: 'segredo' },
  'bling_config.access_token': { k: 'segredo' },
  'bling_config.refresh_token': { k: 'segredo' },
  'kommo_config.subdominio': { k: 'segredo' },
  'kommo_config.client_id': { k: 'segredo' },
  'kommo_config.client_secret': { k: 'segredo' },
  'kommo_config.access_token': { k: 'segredo' },
  'kommo_config.refresh_token': { k: 'segredo' },
  'notagateway_config.token': { k: 'segredo' },
  'notagateway_config.empresa_id': { k: 'segredo' },
  'notagateway_config.site_danfe': { k: 'nulo' },
  'mercadopago_config.token': { k: 'segredo' },
  'mercadopago_config.user_id': { k: 'mapa', tipo: 'id_externo' }, // único no banco: vira outro id único, não ''
  'mercadopago_config.public_key': { k: 'segredo' },
  'mercadopago_config.titular_documento': { k: 'mapa', tipo: 'doc' },
  'mercadopago_config.ultima_falha_erro': { k: 'texto' },
  'avaliacoes_google_config.api_key': { k: 'segredo' },
  'api_chaves.hash': { k: 'mapa', tipo: 'id_externo' }, // único no banco
  'certificados_digitais.arquivo': { k: 'segredo' },
  'certificados_digitais.senha': { k: 'segredo' },
  'certificados_digitais.titular': { k: 'mapa', tipo: 'nome' },
  'mensalidades.mp_preference_id': { k: 'mapa', tipo: 'id_externo' },
  'mensalidades.mp_payment_id': { k: 'mapa', tipo: 'id_externo' },
  'mensalidades.link_pagamento': { k: 'nulo' },
  'mensalidade_webhook_eventos.mp_notification_id': { k: 'mapa', tipo: 'id_externo' },
  'mensalidade_webhook_eventos.data_id': { k: 'mapa', tipo: 'id_externo' },
  'mensalidade_webhook_eventos.erro': { k: 'texto' },
  'nfe_dfe_sync.ultimo_erro': { k: 'texto' },

  'kommo_leads.nome': { k: 'mapa', tipo: 'nome' },
  'kommo_leads.kommo_user_id': { k: 'mapa', tipo: 'id_externo' },
  'kommo_tarefas_abertas.texto': { k: 'texto' },
  'kommo_tarefas_abertas.kommo_user_id': { k: 'mapa', tipo: 'id_externo' },
  'kommo_user_map.nome_kommo': { k: 'mapa', tipo: 'nome' },
  'kommo_user_map.kommo_user_id': { k: 'mapa', tipo: 'id_externo' },
  'kommo_atividade_diaria.kommo_user_id': { k: 'mapa', tipo: 'id_externo' },
  'kommo_sources.nome': { k: 'mapa', tipo: 'nome' },

  'avaliacoes_google.autor': { k: 'mapa', tipo: 'nome' },
  'avaliacoes_google.autor_uri': { k: 'nulo' },
  'avaliacoes_google.texto': { k: 'texto' },
  'avaliacoes_google.google_id': { k: 'mapa', tipo: 'id_externo' },
  'avaliacoes_google_lojas.erro_sincronizacao': { k: 'texto' },
  'avaliacoes_google_placas.nome': { k: 'texto' },

  // ─── Logs e eventos: IP, navegador, geo e blobs ─────────────────────────
  'api_acessos.ip': { k: 'nulo' },
  'api_acessos.user_agent': { k: 'nulo' },
  'log_acoes.ip': { k: 'nulo' },
  'log_acoes.user_agent': { k: 'nulo' },
  'assinatura_eventos.ip': { k: 'nulo' },
  'assinatura_eventos.user_agent': { k: 'nulo' },
  'assinatura_codigos.codigo_hash': { k: 'segredo' },
  'contratos_adesao_codigos.codigo_hash': { k: 'segredo' },
  'contratos_adesao_eventos.ip': { k: 'nulo' },
  'contratos_adesao_eventos.user_agent': { k: 'nulo' },

  // ─── Assinatura e contrato: documento com dado pessoal embutido ─────────
  // Texto de contrato do grupo (empresa): 32 linhas, sem CPF, e-mail ou telefone (medido na cópia).
  'contratos_grupo.texto': { k: 'manter', motivo: 'texto de contrato da empresa: medido sem CPF, e-mail ou telefone' },
  'documentos_assinatura.html_snapshot': { k: 'fixo', valor: '<p>Documento de teste anonimizado</p>' },
  'documentos_assinatura.snapshot_hash': { k: 'nulo' },
  'documentos_assinatura.doc_hash': { k: 'nulo' },
  'documentos_assinatura.celular_destino': { k: 'mapa', tipo: 'tel' },
  'documentos_assinatura.email_destino': { k: 'mapa', tipo: 'email' },
  'documentos_assinatura.selfie_path': { k: 'nulo' },
  'documentos_assinatura.selfie_hash': { k: 'nulo' },
  'documentos_assinatura.assinatura_path': { k: 'nulo' },
  'documentos_assinatura.assinatura_hash': { k: 'nulo' },
  'documentos_assinatura.via_fisica_path': { k: 'nulo' },
  'documentos_assinatura.via_fisica_hash': { k: 'nulo' },
  'documentos_assinatura.ip_assinatura': { k: 'nulo' },
  'documentos_assinatura.user_agent': { k: 'nulo' },
  'documentos_assinatura.geo_lat': { k: 'nulo' },
  'documentos_assinatura.geo_lon': { k: 'nulo' },
  'documentos_assinatura.geo_precisao': { k: 'nulo' },
  // Token de assinatura é segredo, mas é único e NOT NULL: '' violaria o unique. Troca por id falso único (não abre link).
  'documentos_assinatura.token': { k: 'mapa', tipo: 'id_externo' },
  'contratos_adesao.html_snapshot': { k: 'fixo', valor: '<p>Contrato de teste anonimizado</p>' },
  'contratos_adesao.snapshot_hash': { k: 'nulo' },
  'contratos_adesao.doc_hash': { k: 'nulo' },
  'contratos_adesao.email_destino': { k: 'mapa', tipo: 'email' },
  'contratos_adesao.selfie_path': { k: 'nulo' },
  'contratos_adesao.selfie_hash': { k: 'nulo' },
  'contratos_adesao.assinatura_path': { k: 'nulo' },
  'contratos_adesao.assinatura_hash': { k: 'nulo' },
  'contratos_adesao.ip_assinatura': { k: 'nulo' },
  'contratos_adesao.user_agent': { k: 'nulo' },
  'contratos_adesao.geo_lat': { k: 'nulo' },
  'contratos_adesao.geo_lon': { k: 'nulo' },
  'contratos_adesao.geo_precisao': { k: 'nulo' },
  // Mesmo caso do token de documentos_assinatura: segredo único e NOT NULL.
  'contratos_adesao.token': { k: 'mapa', tipo: 'id_externo' },

  // ─── Adesão de franquia: responsável, acessos e certificado ─────────────
  'adesoes_mova.responsavel': { k: 'mapa', tipo: 'nome' },
  'adesoes_mova.responsavel_cpf': { k: 'mapa', tipo: 'doc' },
  'adesoes_mova.celular': { k: 'mapa', tipo: 'tel' },
  'adesoes_mova.email': { k: 'mapa', tipo: 'email' },
  'adesoes_mova.cert_arquivo': { k: 'segredo' },
  'adesoes_mova.cert_senha': { k: 'segredo' },
  'adesoes_mova.store_login': { k: 'segredo' },
  'adesoes_mova.store_senha': { k: 'segredo' },
  'adesoes_mova.cnpj_arquivo_path': { k: 'nulo' },
  'adesoes_mova.usuarios': { k: 'fixo', valor: '[]' },
  'adesoes_mova.motivo_recusa': { k: 'texto' },
  'adesoes_mova.aviso_recusa': { k: 'texto' },
  'leads_convencao.nome': { k: 'mapa', tipo: 'nome' },
  'leads_convencao.email': { k: 'mapa', tipo: 'email' },
  'leads_convencao.whatsapp': { k: 'mapa', tipo: 'tel' },

  // ─── Notas fiscais: destinatário, links assinados e textos ──────────────
  'nfe_bling_arquivo.documento': { k: 'mapa', tipo: 'doc' },
  'nfe_bling_arquivo.xml_path': { k: 'nulo' },
  'nfe_bling_arquivo.pdf_path': { k: 'nulo' },
  'nfe_bling_arquivo.bling_nfe_id': { k: 'mapa', tipo: 'id_externo' },
  'nfe_recebidas.xml': { k: 'nulo' },
  'notas_fiscais_saida.id_externo': { k: 'mapa', tipo: 'id_externo' },
  'notas_fiscais_saida.link_danfe': { k: 'nulo' },
  'notas_fiscais_saida.link_xml': { k: 'nulo' },
  'notas_fiscais_saida.cancelamento_motivo': { k: 'texto' },
  // mensagem livre da SEFAZ/Nota Gateway: pode trazer nome de destinatário; o status (enum) continua
  'notas_fiscais_saida.motivo_status': { k: 'texto' },
  'notas_fiscais_saida_cartas.motivo_status': { k: 'texto' },
  'notas_fiscais_saida_inutilizacoes.motivo_status': { k: 'texto' },
  'notas_fiscais_saida.cancelamento_contador': { k: 'mapa', tipo: 'nome' },
  'notas_fiscais_saida_cartas.correcao': { k: 'texto' },
  // id de sistema externo da carta e da inutilização: não identifica pessoa (a NF-e já tem o falso acima).
  'notas_fiscais_saida_cartas.id_externo': { k: 'manter', motivo: 'id da carta na Nota Gateway: não é pessoal' },
  'notas_fiscais_saida_inutilizacoes.id_externo': { k: 'manter', motivo: 'id da inutilização na Nota Gateway: não é pessoal' },
  'notas_fiscais_saida_inutilizacoes.justificativa': { k: 'texto' },

  // ─── Textos livres de uso geral ─────────────────────────────────────────
  'comunicados.titulo': { k: 'fixo', valor: 'Comunicado de teste' },
  'comunicados.conteudo': { k: 'texto' },
  'calendario_eventos.titulo': { k: 'texto' },
  'calendario_eventos.descricao': { k: 'texto' },
}

/** Chaves de jsonb com dado pessoal (ou remoção quando o conteúdo não é necessário para teste). */
export const JSON_COLUNAS: Record<string, AcaoJson[]> = {
  'auth.identities.identity_data': [
    { caminho: ['email'], acao: { k: 'mapa', tipo: 'email' } },
    { caminho: ['full_name'], acao: { k: 'remover' } },
    { caminho: ['name'], acao: { k: 'remover' } },
    { caminho: ['phone'], acao: { k: 'remover' } },
    { caminho: ['avatar_url'], acao: { k: 'remover' } },
  ],
  'aprovacoes_venda.dados_venda': [
    { caminho: ['clienteNome'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['clienteCpf'], acao: { k: 'mapa', tipo: 'doc' } },
    { caminho: ['clienteEmail'], acao: { k: 'mapa', tipo: 'email' } },
    { caminho: ['clienteCelular'], acao: { k: 'mapa', tipo: 'tel' } },
    { caminho: ['clienteCep'], acao: { k: 'mapa', tipo: 'cep' } },
    { caminho: ['clienteLogradouro'], acao: { k: 'fixo', valor: 'Rua Fictícia' } },
    { caminho: ['clienteNumero'], acao: { k: 'mapa', tipo: 'numero' } },
    { caminho: ['clienteBairro'], acao: { k: 'fixo', valor: 'Centro' } },
    { caminho: ['clienteComplemento'], acao: { k: 'remover' } },
    { caminho: ['clienteInscricaoEstadual'], acao: { k: 'mapa', tipo: 'ie' } },
    { caminho: ['representanteNome'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['representanteCpf'], acao: { k: 'mapa', tipo: 'doc' } },
    { caminho: ['origemDetalhe'], acao: { k: 'texto' } },
  ],
  // Coluna que é uma lista de pagamentos (raiz é array): mesmo porNome de documentos_assinatura.dados_json.
  'vendas.pagamentos': [
    { caminho: ['*', 'conciliadoManual', 'porNome'], acao: { k: 'remover' } },
    // Código de autorização da operadora não tem espaço: com espaço é texto livre, e na cópia casou nome de pessoa.
    { caminho: ['*', 'autorizacao'], acao: { k: 'remover' }, matches: ' ' },
  ],
  'ordens_servico.pagamentos': [
    { caminho: ['*', 'conciliadoManual', 'porNome'], acao: { k: 'remover' } },
    // Código de autorização da operadora não tem espaço: com espaço é texto livre, e na cópia casou nome de pessoa.
    { caminho: ['*', 'autorizacao'], acao: { k: 'remover' }, matches: ' ' },
  ],
  'vendas_pecas.pagamentos': [
    { caminho: ['*', 'conciliadoManual', 'porNome'], acao: { k: 'remover' } },
    // Código de autorização da operadora não tem espaço: com espaço é texto livre, e na cópia casou nome de pessoa.
    { caminho: ['*', 'autorizacao'], acao: { k: 'remover' }, matches: ' ' },
  ],
  'vendas_pecas_edicoes.antes': [
    { caminho: ['clienteNome'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['clienteDocumento'], acao: { k: 'mapa', tipo: 'doc' } },
  ],
  'vendas_pecas_edicoes.depois': [
    { caminho: ['clienteNome'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['clienteDocumento'], acao: { k: 'mapa', tipo: 'doc' } },
  ],
  'notas_fiscais_saida.payload': [
    { caminho: ['id'], acao: { k: 'mapa', tipo: 'id_externo' } },
    { caminho: ['informacoesAdicionais'], acao: { k: 'texto' } },
    { caminho: ['cliente', 'cpfCnpj'], acao: { k: 'mapa', tipo: 'doc' } },
    { caminho: ['cliente', 'nome'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['cliente', 'email'], acao: { k: 'mapa', tipo: 'email' } },
    { caminho: ['cliente', 'telefone'], acao: { k: 'mapa', tipo: 'tel' } },
    { caminho: ['cliente', 'inscricaoEstadual'], acao: { k: 'mapa', tipo: 'ie' } },
    { caminho: ['cliente', 'endereco', 'logradouro'], acao: { k: 'fixo', valor: 'Rua Fictícia' } },
    { caminho: ['cliente', 'endereco', 'numero'], acao: { k: 'mapa', tipo: 'numero' } },
    { caminho: ['cliente', 'endereco', 'complemento'], acao: { k: 'remover' } },
    { caminho: ['cliente', 'endereco', 'bairro'], acao: { k: 'fixo', valor: 'Centro' } },
    { caminho: ['cliente', 'endereco', 'cep'], acao: { k: 'mapa', tipo: 'cep' } },
    { caminho: ['transporte', 'enderecoEntrega'], acao: { k: 'remover' } },
  ],
  // bandeira, serial, id e estornado ficam: sem CPF, nome ou telefone (conferido por forma, ver inventário §6).
  'conciliacoes_cartao.raw_data': [
    { caminho: ['portador'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['ultimos4'], acao: { k: 'fixo', valor: '0000' } },
  ],
  'log_acoes.detalhe': [
    { caminho: ['cliente'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['email'], acao: { k: 'mapa', tipo: 'email' }, matches: '@' },
    // 'para' guarda o e-mail do contador em notas_enviadas_contador; nas outras ações guarda texto comum.
    { caminho: ['para'], acao: { k: 'mapa', tipo: 'email' }, matches: '@' },
    { caminho: ['nome'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['titular'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['alvoNome'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['vendedor'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['vendedorAnterior'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['motivo'], acao: { k: 'texto' } },
    { caminho: ['motivoStatus'], acao: { k: 'texto' } },
    { caminho: ['motivoAnterior'], acao: { k: 'texto' } },
    { caminho: ['campos'], acao: { k: 'remover' } },
  ],
  'assinatura_eventos.detalhe': [
    { caminho: ['numero'], acao: { k: 'mapa', tipo: 'tel' } },
    { caminho: ['arquivo'], acao: { k: 'remover' } },
    { caminho: ['viaHash'], acao: { k: 'remover' } },
  ],
  'contratos_adesao_eventos.detalhe': [
    { caminho: ['motivo'], acao: { k: 'texto' } },
  ],
  'documentos_assinatura.evidencias_json': [
    { caminho: ['celularDestino'], acao: { k: 'mapa', tipo: 'tel' } },
    { caminho: ['ipAssinatura'], acao: { k: 'remover' } },
    { caminho: ['userAgent'], acao: { k: 'remover' } },
    { caminho: ['selfieHash'], acao: { k: 'remover' } },
    { caminho: ['assinaturaHash'], acao: { k: 'remover' } },
    { caminho: ['snapshotHash'], acao: { k: 'remover' } },
  ],
  'documentos_assinatura.dados_json': [
    { caminho: ['clienteCpf'], acao: { k: 'mapa', tipo: 'doc' } },
    { caminho: ['clienteEmail'], acao: { k: 'mapa', tipo: 'email' } },
    { caminho: ['clienteEndereco'], acao: { k: 'fixo', valor: 'Rua Fictícia, 100 - Centro' } },
    { caminho: ['clienteNome'], acao: { k: 'mapa', tipo: 'nome' } },
    { caminho: ['representanteCpf'], acao: { k: 'mapa', tipo: 'doc' } },
    { caminho: ['representanteNome'], acao: { k: 'mapa', tipo: 'nome' } },
    // Cada pagamento conciliado à mão guarda o nome de quem conciliou (porNome). Sai; o porId (id de usuário) fica.
    { caminho: ['pagamentos', '*', 'conciliadoManual', 'porNome'], acao: { k: 'remover' } },
    { caminho: ['pagamentos', '*', 'autorizacao'], acao: { k: 'remover' }, matches: ' ' },
  ],
  'documentos_assinatura.respostas_json': [
    { caminho: ['observacoes'], acao: { k: 'texto' } },
  ],
  'contratos_adesao.evidencias_json': [
    { caminho: ['emailDestino'], acao: { k: 'mapa', tipo: 'email' } },
    { caminho: ['ipAssinatura'], acao: { k: 'remover' } },
    { caminho: ['userAgent'], acao: { k: 'remover' } },
    { caminho: ['selfieHash'], acao: { k: 'remover' } },
    { caminho: ['assinaturaHash'], acao: { k: 'remover' } },
    { caminho: ['snapshotHash'], acao: { k: 'remover' } },
  ],
}

/** Mapeia o tipo da chave PIX (coluna pix_tipo) para o tipo de falso. Mesmo mapeamento vai ao SQL. */
export const TIPO_PIX_PARA_FALSO: Record<string, TipoFalso> = {
  email: 'email',
  cpf: 'doc',
  cnpj: 'doc',
  celular: 'tel',
  telefone: 'tel',
}
export const TIPO_PIX_PADRAO: TipoFalso = 'pix_aleatoria'

export function tipoFalsoDaChavePix(pixTipo: string | null): TipoFalso {
  return (pixTipo && TIPO_PIX_PARA_FALSO[pixTipo]) || TIPO_PIX_PADRAO
}

-- #441: opção do grupo que liga as metas individuais (desligada para todos). Só o admin_geral liga e
-- desliga, pela tela /admin/metas-individuais; desligar não apaga metas.
alter table grupos add column metas_individuais_ligadas boolean not null default false;

-- Tipo novo do log para a opção do grupo. A lista inteira é repetida: recriar o check sem um tipo proíbe
-- gravar esse tipo (ver 0215). O teste "a lista do check é a mesma de TIPOS_LOG" pega a omissão.
alter table log_acoes drop constraint log_acoes_tipo_check;
alter table log_acoes add constraint log_acoes_tipo_check check (tipo in (
  'login', 'troca_grupo', 'acesso_dia', 'venda_cancelada', 'nf_emitida',
  'nf_cancelada', 'permissao_alterada', 'certificado_aplicado',
  'portal_aplicado', 'notas_enviadas_contador', 'logo_danfe_enviada',
  'preco_compra_alterado', 'grupo_movido_de_conta',
  'transferencia_grupos_alterada', 'moto_arquivada', 'moto_desarquivada',
  'moto_removida', 'vendedor_venda_trocado', 'entrega_alterada',
  'loja_motochefe_alterada', 'autorizacao_conta_alterada', 'api_chave_gerada',
  'api_chave_trocada', 'api_chave_revogada', 'liberacao_alterada',
  'opcao_grupo_alterada'
));

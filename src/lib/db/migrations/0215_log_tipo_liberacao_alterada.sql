-- #364 (Liberação gradual, ADR-0022): um tipo só do log de ações para toda mudança da liberação
-- (ligar para todos, desligar, marcar ou desmarcar grupo e, na #365, excluir). O que mudou vai no detalhe.
-- A lista inteira é repetida: recriar o check sem um tipo proíbe gravar esse tipo. Parte da lista da 0212.
-- Se outra migração que recria este check (ex.: a 0213 do PR #376) entrar depois, ela refaz a lista com
-- 'liberacao_alterada'; o teste "a lista do check é a mesma de TIPOS_LOG" pega a omissão.
alter table log_acoes drop constraint log_acoes_tipo_check;
alter table log_acoes add constraint log_acoes_tipo_check check (tipo in (
  'login', 'troca_grupo', 'acesso_dia',
  'venda_cancelada', 'nf_emitida', 'nf_cancelada', 'permissao_alterada',
  'certificado_aplicado', 'portal_aplicado', 'notas_enviadas_contador',
  'logo_danfe_enviada', 'preco_compra_alterado', 'grupo_movido_de_conta',
  'transferencia_grupos_alterada', 'moto_arquivada', 'moto_desarquivada',
  'moto_removida', 'entrega_alterada', 'vendedor_venda_trocado',
  'loja_motochefe_alterada', 'autorizacao_conta_alterada',
  'api_chave_gerada', 'api_chave_trocada', 'api_chave_revogada',
  'liberacao_alterada'
));

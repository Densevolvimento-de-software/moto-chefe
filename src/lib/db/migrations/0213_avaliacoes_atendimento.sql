-- Avaliação de atendimento por venda (spec docs/superpowers/specs/2026-11-30-avaliacao-atendimento-design.md).
-- Tabela própria: nenhuma guarda a mesma coisa. documentos_assinatura também tem token e venda, mas é
-- documento assinado (snapshot, hash e destino obrigatórios) com outro ciclo; avaliacoes_google_* são
-- dados lidos do Google. Aqui é a resposta do cliente ao link que o aux_adm manda, uma por venda.
-- Sem GRANT para anon/authenticated (0187): só o servidor lê e grava.

alter table grupos add column avaliacao_atendimento_ativa boolean not null default false;

create table avaliacoes_atendimento (
  id            uuid primary key default gen_random_uuid(),
  grupo_id      uuid not null references grupos(id),
  loja_id       uuid not null references lojas(id),
  -- Sem cascade: "Cancelar venda" (apagarVendaTx) apaga a avaliação explicitamente.
  venda_id      uuid not null unique references vendas(id),
  codigo        text not null unique,
  gerado_por    uuid not null references usuarios(id),
  gerado_em     timestamptz not null default now(),
  respondida_em timestamptz,
  nota_1  smallint check (nota_1  between 1 and 5),
  nota_2  smallint check (nota_2  between 1 and 5),
  nota_3  smallint check (nota_3  between 1 and 5),
  nota_4  smallint check (nota_4  between 1 and 5),
  nota_5  smallint check (nota_5  between 1 and 5),
  nota_6  smallint check (nota_6  between 1 and 5),
  nota_7  smallint check (nota_7  between 1 and 5),
  nota_8  smallint check (nota_8  between 1 and 5),
  nota_9  smallint check (nota_9  between 1 and 5),
  nota_10 smallint check (nota_10 between 1 and 5),
  comentario text check (char_length(comentario) <= 1000),
  constraint avaliacoes_atendimento_respondida_completa check (
    respondida_em is null or (
      nota_1 is not null and nota_2 is not null and nota_3 is not null and nota_4 is not null and
      nota_5 is not null and nota_6 is not null and nota_7 is not null and nota_8 is not null and
      nota_9 is not null and nota_10 is not null
    )
  )
);

create index avaliacoes_atendimento_grupo_respondida_idx on avaliacoes_atendimento (grupo_id, respondida_em);

-- Tipos do log: gerar link e ligar/desligar a avaliação no grupo. A lista inteira é repetida (ver 0212).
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
  'avaliacao_link_gerado', 'avaliacao_atendimento_ligada'
));

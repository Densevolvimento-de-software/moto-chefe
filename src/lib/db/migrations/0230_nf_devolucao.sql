-- NF de devolução: nota de entrada que devolve ao cliente uma NF de saída já autorizada.
-- Tabela própria, e não uma linha de notas_fiscais_saida, porque reusar aquela tabela afrouxaria a nota
-- única por venda (notas_fiscais_saida_uma_viva_idx) e o histórico de número/série da saída, e porque a
-- devolução tem a sua própria regra: uma viva por nota original e ambiente.
-- A devolução sobrevive à venda: venda_id vira nulo (on delete set null) e venda_numero, cliente_nome e
-- chassi guardam o que a identifica. Não se apagam linhas desta tabela (o histórico de números sai dela).
-- Como as demais tabelas fiscais, o banco não abre nada ao login comum (0187): RLS ligado, sem GRANT
-- a authenticated/anon e sem policy; o app fala com o banco pelo servidor.
create table notas_fiscais_devolucao (
  id               uuid primary key default gen_random_uuid(),
  nota_original_id uuid not null references notas_fiscais_saida(id),
  grupo_id         uuid not null references grupos(id),
  venda_id         uuid references vendas(id) on delete set null,
  venda_numero     integer not null,
  cliente_nome     text not null,
  chassi           text,
  id_externo       text not null unique,
  ambiente         text not null check (ambiente in ('Homologacao', 'Producao')),
  status           text not null default 'Enviando',
  motivo_status    text,
  numero           text,
  serie            text,
  chave            text,
  protocolo        text,
  link_danfe       text,
  link_xml         text,
  data_autorizacao timestamptz,
  motivo           text not null,
  payload          jsonb not null,
  emitida_por      uuid references usuarios(id),
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now()
);
create unique index notas_fiscais_devolucao_uma_viva_idx
  on notas_fiscais_devolucao (nota_original_id, ambiente)
  where status not in ('Negada', 'Denegada', 'Cancelada', 'Descartada');
create index notas_fiscais_devolucao_grupo_idx on notas_fiscais_devolucao (grupo_id, criado_em);
alter table notas_fiscais_devolucao enable row level security;

-- Tipo novo do log para a emissão da NF de devolução. A lista inteira é repetida: recriar o check sem um
-- tipo proíbe gravar esse tipo (ver 0215). O teste "a lista do check é a mesma de TIPOS_LOG" pega a omissão.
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
  'opcao_grupo_alterada', 'nf_devolucao'
));

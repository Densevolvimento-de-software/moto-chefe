-- Fábrica pela API (PR 1): chave da API por loja e cópia local dos pedidos e garantias da fábrica.
--
-- lojas.fabrica_api_chave guarda o pacote de cifrar() (src/lib/cripto.ts), nunca a chave em claro;
-- fabrica_api_chave_em diz quando foi trocada.
--
-- Por que fabrica_api_sync_loja não reusa fabrica_sync_loja: a antiga é a leitura do site pelo robô e
-- alimenta o card do dashboard. As duas leituras convivem até o PR 4, que tira o robô e apaga a tabela
-- antiga; misturar o resultado das duas faria a API apagar ou mascarar o estado do robô (e o contrário).
-- A nova leva grupo_id e a marca da linha de base (o que já existia quando a integração ligou).
--
-- fabrica_documentos guarda compras e garantias da fábrica por loja (unique loja, tipo, número);
-- criado_na_fabrica é o horário de Brasília sem fuso, como a API devolve.
-- Sem GRANT e sem policy: o app lê e grava pelo Drizzle (a 0187 confere).

alter table lojas add column fabrica_api_chave text;
alter table lojas add column fabrica_api_chave_em timestamptz;

create table fabrica_api_sync_loja (
  loja_id           uuid primary key references lojas(id) on delete cascade,
  grupo_id          uuid not null references grupos(id),
  status            text not null check (status in ('ok', 'erro')),
  erro              text,
  documentos        integer not null default 0,
  linha_de_base_em  timestamptz,
  executado_em      timestamptz not null default now()
);

create table fabrica_documentos (
  id                     uuid primary key default gen_random_uuid(),
  grupo_id               uuid not null references grupos(id),
  loja_id                uuid not null references lojas(id),
  tipo                   text not null check (tipo in ('compra', 'garantia')),
  numero                 integer not null,
  status                 text not null,
  status_pagamento       text,
  tipo_entrega           text,
  codigo_rastreio        text,
  valor_total            numeric(12,2),
  criado_na_fabrica      timestamp,
  anterior_a_integracao  boolean not null default false,
  detalhe_lido_em        timestamptz,
  visto_em               timestamptz not null default now(),
  atualizado_em          timestamptz not null default now(),
  constraint fabrica_documentos_loja_tipo_numero_key unique (loja_id, tipo, numero)
);

create index fabrica_documentos_grupo_loja_idx on fabrica_documentos (grupo_id, loja_id);

-- Sem grupo_id de propósito: tabela filha (FK em cascata); sempre alcançá-la por fabrica_documentos
-- filtrada por grupo/loja, nunca direto.
create table fabrica_documento_itens (
  id              uuid primary key default gen_random_uuid(),
  documento_id    uuid not null references fabrica_documentos(id) on delete cascade,
  posicao         integer not null,
  produto_id      integer not null,
  produto_nome    text not null,
  quantidade      integer not null,
  preco_unitario  numeric(12,2),
  status          text,
  chassi          text,
  nota_fiscal     text,
  descricao       text,
  constraint fabrica_documento_itens_documento_posicao_key unique (documento_id, posicao)
);

alter table fabrica_api_sync_loja enable row level security;
alter table fabrica_documentos enable row level security;
alter table fabrica_documento_itens enable row level security;

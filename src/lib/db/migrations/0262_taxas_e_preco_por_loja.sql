-- Taxas e preço mínimo por loja (#882). Só expande: configuracao_taxas e precificacao ficam como estão para o código da
-- v1.64.0, que faz ON CONFLICT (grupo_id) e lista os preços do grupo. Tabela nova, e não loja_id nas antigas, por esse
-- motivo: tirar a PK por grupo quebraria o upsert da release anterior. Sem grupo_id nas novas: a linha segue a loja
-- quando ela troca de grupo (junção, #637). O custo do PIX segue em configuracao_taxas (#634). O CD não vende: não
-- recebe linha (ADR-0030). A v1.64.0 não lê nem grava estas tabelas: preço editado ou loja criada entre esta migração e o
-- deploy não chega a elas. Conferir por loja depois do deploy, antes de criar loja.
-- Limita a fila de consultas se uma transação aberta segurar uma dessas tabelas.
set local lock_timeout = '5s';

create table configuracao_taxas_loja (
  loja_id             uuid primary key references lojas(id) on delete cascade,
  taxas_cartao        jsonb not null default '{}',
  taxas_debito        jsonb not null default '{}',
  taxas_link          jsonb not null default '{}',
  taxas_financiamento jsonb not null default '{}',
  frete_valor_km      numeric(6,2) not null default 3.00,
  frete_km_gratis     integer not null default 40,
  frete_valor_fixo    numeric(6,2) not null default 0.00,
  imposto             numeric(6,4) not null default 0.06,
  padrao_simulador    text not null default 'taxas' check (padrao_simulador in ('taxas', 'avista_12x')),
  atualizado_em       timestamptz not null default now()
);

create table precificacao_loja (
  id           uuid primary key default gen_random_uuid(),
  loja_id      uuid not null references lojas(id) on delete cascade,
  nome         text not null,
  valor_minimo numeric(12,2) not null,
  custo        numeric(12,2),
  valor_12x    numeric(12,2) check (valor_12x is null or valor_12x > 0),
  imagem_url   text,
  ativo        boolean not null default true,
  criado_em    timestamptz not null default now()
);
-- A subconsulta do custo da moto roda por venda.
create index precificacao_loja_loja_nome_idx on precificacao_loja (loja_id, nome);

-- Cada loja (tipo 'loja') recebe a cópia do que o grupo dela tem hoje. Loja desativada também: o custo das vendas antigas
-- dela sai daqui. O CD fica sem linha. Grupo sem loja não copia nada, e grupo sem configuração ou sem preço deixa a loja sem
-- linha (como hoje, quando a venda sem preço não confere o mínimo).
insert into configuracao_taxas_loja (loja_id, taxas_cartao, taxas_debito, taxas_link, taxas_financiamento,
  frete_valor_km, frete_km_gratis, frete_valor_fixo, imposto, padrao_simulador, atualizado_em)
select l.id, c.taxas_cartao, c.taxas_debito, c.taxas_link, c.taxas_financiamento,
  c.frete_valor_km, c.frete_km_gratis, c.frete_valor_fixo, c.imposto, c.padrao_simulador, c.atualizado_em
from lojas l join configuracao_taxas c on c.grupo_id = l.grupo_id
where l.tipo = 'loja';

insert into precificacao_loja (loja_id, nome, valor_minimo, custo, valor_12x, imagem_url, ativo, criado_em)
select l.id, p.nome, p.valor_minimo, p.custo, p.valor_12x, p.imagem_url, p.ativo, p.criado_em
from lojas l join precificacao p on p.grupo_id = l.grupo_id
where l.tipo = 'loja';

-- Sem GRANT nem policy: o app lê e grava pelo Drizzle.
alter table configuracao_taxas_loja enable row level security;
alter table precificacao_loja enable row level security;

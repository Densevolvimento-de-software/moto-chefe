-- #813: a linha inteira comprova a cobertura; modelos vazios registram saldo zero.
create table fechamentos_estoque_mensal (
  loja_id uuid not null references lojas(id),
  grupo_id uuid not null references grupos(id),
  competencia date not null,
  corte_em timestamptz not null,
  modelos jsonb not null,
  primary key (loja_id, grupo_id, competencia),
  constraint fechamentos_estoque_competencia_check check (extract(day from competencia) = 1),
  constraint fechamentos_estoque_corte_check
    check (corte_em = ((competencia + interval '1 month') at time zone 'America/Sao_Paulo')),
  constraint fechamentos_estoque_modelos_check check (jsonb_typeof(modelos) = 'array')
);

alter table fechamentos_estoque_mensal enable row level security;

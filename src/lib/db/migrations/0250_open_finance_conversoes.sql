-- Marcador da conversão do Open Finance por grupo (#634, ADR-0028). Tabela própria: grupos é lido por select() sem
-- lista de colunas (src/lib/grupo.ts), e uma coluna nova ali quebra telas antes da migração chegar a todo ambiente.
-- Só expande: nenhum código lê ou grava esta tabela ainda.
create table open_finance_conversoes (
  grupo_id       uuid primary key references grupos(id) on delete cascade,
  convertido_em  timestamptz not null default now(),
  -- Só contagens (quantas contas, quantas por estado): nunca nome, id nem URL do mcp.ai.
  conferencia    jsonb not null,
  conferido_por  uuid references usuarios(id) on delete set null
);

-- Sem GRANT nem policy: o app lê e grava pelo Drizzle.
alter table open_finance_conversoes enable row level security;

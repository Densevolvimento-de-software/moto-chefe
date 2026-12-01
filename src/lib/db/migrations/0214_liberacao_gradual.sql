-- #361 (Liberação gradual, ADR-0022): estado de cada liberação e os grupos escolhidos.
-- Dado da plataforma, sem grupo_id (ADR-0017). Não reusa grupos_liberados (#517): lá o dado é
-- usuário x grupo, com outra regra de acesso. Sem linha = desligada; esta migração não liga nada.
-- Sem GRANT nem policy: o app lê pelo Drizzle, como nas tabelas da API (0211).

create table liberacoes_gradual (
  chave        text primary key,
  estado       text not null check (estado in ('desligada', 'escolhidos', 'todos')),
  desde        timestamptz not null default now(),
  alterado_por uuid references usuarios(id) on delete set null
);

create table liberacoes_gradual_grupos (
  chave    text not null references liberacoes_gradual(chave) on delete cascade,
  grupo_id uuid not null references grupos(id) on delete cascade,
  primary key (chave, grupo_id)
);

alter table liberacoes_gradual enable row level security;
alter table liberacoes_gradual_grupos enable row level security;

-- #442: metas individuais de vendedor, uma linha por pessoa, grupo e mês, em reais.
--
-- O grupo é obrigatório e vem do usuário no banco (o servidor grava; o formulário não manda grupo). A chave
-- inclui o grupo: a mesma pessoa pode ter meta em grupos diferentes (inclusive de Contas diferentes, quando o
-- grupo muda de Conta), e a gravação de um grupo nunca toca a linha de outro. Por isso não é metas_loja:
-- metas_loja tem loja_id obrigatório e chave por loja, e afrouxar isso mudaria a meta da loja.
--
-- Zero ou vazio não grava: a ação apaga a linha do mês. Por isso valor_meta > 0.
-- Sem GRANT e sem policy: o app lê e grava pelo Drizzle (a 0187 confere).

create table metas_individuais (
  id             uuid primary key default gen_random_uuid(),
  grupo_id       uuid not null references grupos(id),
  usuario_id     uuid not null references usuarios(id),
  ano            integer not null check (ano between 2020 and 2100),
  mes            integer not null check (mes between 1 and 12),
  valor_meta     numeric(12,2) not null check (valor_meta > 0),
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid not null references usuarios(id),
  constraint metas_individuais_usuario_grupo_ano_mes_key unique (usuario_id, grupo_id, ano, mes)
);

create index metas_individuais_grupo_mes_idx on metas_individuais (grupo_id, ano, mes);

alter table metas_individuais enable row level security;

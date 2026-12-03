-- #511 (ADR-0025): forma da comissão por grupo e simulador ligado por grupo.
--
-- A forma vale a partir de um mês ('YYYY-MM' em text, comparado como string, como folha_regras_comissao). Uma linha
-- por grupo e mês; a forma de um mês é a última linha que começou até ele. Sem linha = sem forma (grupo novo).
-- Pelo app (Drizzle), só o admin_geral grava. Sem GRANT e sem policy: a 0187 confere.

create table forma_comissao_grupo (
  id             uuid primary key default gen_random_uuid(),
  grupo_id       uuid not null references grupos(id),
  vigencia_inicio text not null check (vigencia_inicio ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  forma          text not null check (forma in ('sem_forma', 'forma_1', 'forma_2')),
  criado_em      timestamptz not null default now(),
  criado_por     uuid not null references usuarios(id),
  constraint forma_comissao_grupo_grupo_vigencia_key unique (grupo_id, vigencia_inicio)
);

alter table forma_comissao_grupo enable row level security;

-- Simulador de ganhos: opção booleana do grupo, ligada por padrão (grupos atuais seguem como hoje).
alter table grupos add column simulador_comissao_ligado boolean not null default true;

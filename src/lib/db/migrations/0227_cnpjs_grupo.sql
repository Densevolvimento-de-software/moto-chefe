-- CNPJs do grupo (#626, ADR-0026): um grupo pode ter mais de um CNPJ. Esta migração só expande:
-- as colunas de `grupos` continuam e ninguém deixa de lê-las.
-- Tabela própria, e não reuso: `grupos` tem 1 linha por grupo; `certificados_digitais` tem 1 A1 por
-- grupo (trava fiscal); `favorecidos_nao_operacionais` tem outro ciclo de vida (AGENTS, "Tabela também").
-- O trigger de motos se chama `motos_grupo_entrada_cnpj` de propósito: o Postgres dispara triggers do
-- mesmo evento na ordem alfabética do nome, e este tem que rodar depois de `motos_grupo_entrada` (0168),
-- que preenche o grupo de entrada que ele lê.

-- Cadastro com CNPJ fora de 14 números não entra: o CHECK e o espelho recusariam no meio do preenchimento.
do $$
declare ruins int;
begin
  select count(*) into ruins from grupos where length(regexp_replace(cnpj, '\D', '', 'g')) <> 14;
  if ruins > 0 then
    raise exception '0227: % grupo(s) com CNPJ fora de 14 números; corrija o cadastro antes de aplicar', ruins;
  end if;
end $$;

create table cnpjs_grupo (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references grupos(id) on delete cascade,
  cnpj text not null,
  razao_social text,
  endereco_sede text,
  cidade_sede text,
  comarca_foro text,
  email_contador text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  constraint cnpjs_grupo_cnpj_14_digitos check (cnpj ~ '^[0-9]{14}$'),
  constraint cnpjs_grupo_grupo_cnpj_key unique (grupo_id, cnpj),
  -- Alvo das chaves compostas de lojas e motos: o CNPJ só serve ao próprio grupo.
  constraint cnpjs_grupo_id_grupo_key unique (id, grupo_id)
);

-- Sem GRANT nem policy: o app lê e grava pelo Drizzle. Quem confere que anon e authenticated não acessam o public
-- é src/lib/acesso-direto-banco.db.test.ts, que varre todas as tabelas; a 0187 só cobre as que existiam antes dela.
alter table cnpjs_grupo enable row level security;

-- Grupo existente: 1 linha com o CNPJ de hoje (só dígitos) e os dados do cadastro. Insert direto, antes
-- dos triggers de grupos: nada dispara à toa.
insert into cnpjs_grupo (grupo_id, cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador, ativo)
select g.id, regexp_replace(g.cnpj, '\D', '', 'g'), g.razao_social, g.endereco_sede, g.cidade_sede,
  g.comarca_foro, g.email_contador, g.ativo
from grupos g;

-- Loja ganha o CNPJ do grupo; o CD (tipo 'cd') não tem CNPJ. `tipo` existe já para o CD entrar depois.
alter table lojas add column cnpj_grupo_id uuid;
alter table lojas add column tipo text not null default 'loja';
update lojas l set cnpj_grupo_id = c.id
from cnpjs_grupo c
where c.grupo_id = l.grupo_id and l.tipo = 'loja' and l.cnpj_grupo_id is null;
alter table lojas add constraint lojas_tipo_check check (tipo in ('loja', 'cd'));
alter table lojas add constraint lojas_cnpj_por_tipo_check check ((tipo = 'cd') = (cnpj_grupo_id is null));
alter table lojas add constraint lojas_cnpj_grupo_fkey foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);

-- Moto ganha o CNPJ de entrada: o do grupo que comprou (NF de entrada, #552).
alter table motos add column cnpj_entrada_id uuid;
update motos m set cnpj_entrada_id = c.id
from cnpjs_grupo c
where c.grupo_id = m.grupo_entrada_id and m.cnpj_entrada_id is null;

-- Conferência antes de travar: se algo ficou sem CNPJ, para aqui e nada fica gravado.
do $$
declare grupos_sem int; grupos_varios int; lojas_sem int; motos_sem int; motos_fora int;
begin
  select count(*) into grupos_sem from grupos g where not exists (select 1 from cnpjs_grupo c where c.grupo_id = g.id);
  select count(*) into grupos_varios from (select grupo_id from cnpjs_grupo group by grupo_id having count(*) > 1) v;
  select count(*) into lojas_sem from lojas where tipo = 'loja' and cnpj_grupo_id is null;
  select count(*) into motos_sem from motos where cnpj_entrada_id is null;
  select count(*) into motos_fora from motos m join cnpjs_grupo c on c.id = m.cnpj_entrada_id where c.grupo_id <> m.grupo_entrada_id;
  if grupos_sem + grupos_varios + lojas_sem + motos_sem + motos_fora > 0 then
    raise exception '0227: preenchimento do CNPJ do grupo não confere (grupos sem CNPJ %, com mais de 1 %, lojas sem CNPJ %, motos sem CNPJ de entrada %, motos com CNPJ de outro grupo %)',
      grupos_sem, grupos_varios, lojas_sem, motos_sem, motos_fora;
  end if;
end $$;

alter table motos alter column cnpj_entrada_id set not null;
alter table motos add constraint motos_cnpj_entrada_fkey foreign key (cnpj_entrada_id, grupo_entrada_id) references cnpjs_grupo (id, grupo_id);

-- Grupo novo (criarGrupo, seed e insert cru dos testes) ganha a linha do CNPJ do grupo.
create or replace function grupos_cria_cnpj_do_grupo() returns trigger language plpgsql as $$
begin
  insert into cnpjs_grupo (grupo_id, cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador, ativo)
  values (new.id, regexp_replace(new.cnpj, '\D', '', 'g'), new.razao_social, new.endereco_sede, new.cidade_sede,
    new.comarca_foro, new.email_contador, new.ativo);
  return null;
end $$;

drop trigger if exists grupos_cria_cnpj_do_grupo on grupos;
create trigger grupos_cria_cnpj_do_grupo after insert on grupos
  for each row execute function grupos_cria_cnpj_do_grupo();

-- Edição do cadastro espelha na linha do CNPJ enquanto o grupo tem 1 CNPJ. Quando entrar o 2º CNPJ,
-- este espelho sai: a tela passa a gravar em cnpjs_grupo (ADR-0026).
create or replace function grupos_espelha_cnpj_do_grupo() returns trigger language plpgsql as $$
begin
  update cnpjs_grupo set cnpj = regexp_replace(new.cnpj, '\D', '', 'g'), razao_social = new.razao_social,
    endereco_sede = new.endereco_sede, cidade_sede = new.cidade_sede, comarca_foro = new.comarca_foro,
    email_contador = new.email_contador, ativo = new.ativo
  where grupo_id = new.id;
  return null;
end $$;

drop trigger if exists grupos_espelha_cnpj_do_grupo on grupos;
create trigger grupos_espelha_cnpj_do_grupo after update of cnpj, razao_social, endereco_sede, cidade_sede,
  comarca_foro, email_contador, ativo on grupos
  for each row execute function grupos_espelha_cnpj_do_grupo();

-- Loja nova do grupo de 1 CNPJ ganha esse CNPJ. Com 0 ou 2+, fica nulo e o CHECK recusa (falha fechada).
create or replace function lojas_cnpj_do_grupo() returns trigger language plpgsql as $$
begin
  if new.tipo = 'loja' and new.cnpj_grupo_id is null then
    select case when count(*) = 1 then min(id::text)::uuid end into new.cnpj_grupo_id
    from cnpjs_grupo where grupo_id = new.grupo_id;
  end if;
  return new;
end $$;

drop trigger if exists lojas_cnpj_do_grupo on lojas;
create trigger lojas_cnpj_do_grupo before insert on lojas
  for each row execute function lojas_cnpj_do_grupo();

-- Moto nova sem CNPJ de entrada informado: o do grupo de entrada (0168 já preencheu o grupo).
-- Com 0 ou 2+ CNPJs no grupo, fica nulo e o NOT NULL recusa (falha fechada).
create or replace function motos_cnpj_de_entrada() returns trigger language plpgsql as $$
begin
  if new.cnpj_entrada_id is null then
    select case when count(*) = 1 then min(id::text)::uuid end into new.cnpj_entrada_id
    from cnpjs_grupo where grupo_id = new.grupo_entrada_id;
  end if;
  return new;
end $$;

drop trigger if exists motos_grupo_entrada_cnpj on motos;
create trigger motos_grupo_entrada_cnpj before insert on motos
  for each row execute function motos_cnpj_de_entrada();

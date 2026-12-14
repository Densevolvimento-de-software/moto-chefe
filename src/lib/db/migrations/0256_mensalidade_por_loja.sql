-- Mensalidade por loja (ADR-0028, #704). Só expande: o código anterior segue gravando cobrança e ficha sem loja. O gatilho
-- da cobrança preenche a loja onde o grupo tem uma só; a ficha nova fica sem loja, e o gatilho dela só confere (e leva a
-- ficha para a loja única do grupo novo quando ela troca de grupo). As três uniques por grupo ficam até a contração (0257).
-- Limita a fila de consultas se uma transação aberta segurar uma dessas tabelas.
set local lock_timeout = '5s';

-- A loja pagante (tipo 'loja') do grupo quando há uma só; com mais de uma, a única ativa; senão nula. O banco não
-- escolhe entre duas: cobrança na loja errada bloqueia quem não deve.
create or replace function loja_unica_do_grupo(p_grupo uuid) returns uuid language sql stable as $$
  select coalesce(
    (select case when count(*) = 1 then min(id::text)::uuid end from lojas where grupo_id = p_grupo and tipo = 'loja'),
    (select case when count(*) = 1 then min(id::text)::uuid end from lojas where grupo_id = p_grupo and tipo = 'loja' and ativa))
$$;

-- Conferência antes: cobrança de grupo sem uma loja única, ou ficha de grupo com lojas pagantes e nenhuma única, não
-- tem para onde ir. Grupo com várias lojas e sem cobrança nem ficha não entra na conta.
do $$
declare cob int; fic int;
begin
  select count(*) into cob from (select distinct grupo_id from mensalidades) m where loja_unica_do_grupo(m.grupo_id) is null;
  select count(*) into fic from adesoes_mova a
    where a.grupo_id is not null and loja_unica_do_grupo(a.grupo_id) is null
      and exists (select 1 from lojas l where l.grupo_id = a.grupo_id and l.tipo = 'loja');
  if cob + fic > 0 then
    raise exception '0256: grupos sem uma loja pagante única (com cobrança %, fichas %)', cob, fic;
  end if;
end $$;

alter table mensalidades add column loja_id uuid;
alter table adesoes_mova add column loja_id uuid, add column loja_ligada_em timestamptz;

update mensalidades set loja_id = loja_unica_do_grupo(grupo_id) where loja_id is null;
-- Ficha de grupo sem loja pagante (vinculada e ainda não ativada) fica sem loja até ser ligada a uma.
update adesoes_mova set loja_id = loja_unica_do_grupo(grupo_id) where grupo_id is not null and loja_id is null;

-- Conferência depois: se sobrou cobrança sem loja, para aqui.
do $$
declare n int;
begin
  select count(*) into n from mensalidades where loja_id is null;
  if n > 0 then
    raise exception '0256: % cobranças sem loja depois do preenchimento', n;
  end if;
end $$;

alter table mensalidades alter column loja_id set not null;
alter table mensalidades add constraint mensalidades_loja_id_fkey foreign key (loja_id) references lojas (id);
alter table adesoes_mova add constraint adesoes_mova_loja_id_fkey foreign key (loja_id) references lojas (id);
alter table adesoes_mova add constraint adesoes_mova_loja_com_grupo check (loja_id is null or grupo_id is not null);

-- Ao lado das uniques por grupo (0128, 0179, 0127), que o código anterior e o rollback ainda usam.
alter table mensalidades add constraint mensalidades_loja_competencia unique (loja_id, competencia);
create unique index mensalidades_uma_adesao_por_loja on mensalidades (loja_id) where tipo = 'adesao';
create unique index adesoes_mova_loja_id_unico on adesoes_mova (loja_id) where loja_id is not null;

-- A FK simples não confere o grupo nem o tipo da loja. Loja que não existe passa daqui: a FK a recusa.
create or replace function confere_loja_da_cobranca(p_loja uuid, p_grupo uuid) returns void language plpgsql as $$
begin
  if exists (select 1 from lojas where id = p_loja and tipo = 'cd') then
    raise exception 'O CD não paga mensalidade' using errcode = '23514';
  end if;
  if exists (select 1 from lojas where id = p_loja and grupo_id <> p_grupo) then
    raise exception 'A loja é de outro grupo' using errcode = '23514';
  end if;
end $$;

-- O código anterior grava a cobrança sem loja: preenche a loja única do grupo. Com 0 ou 2+, fica nula e o NOT NULL
-- recusa, em vez de gravar na loja errada (falha fechada, como o CNPJ do grupo na 0227).
create or replace function mensalidades_loja_padrao() returns trigger language plpgsql as $$
begin
  new.loja_id := coalesce(new.loja_id, loja_unica_do_grupo(new.grupo_id));
  perform confere_loja_da_cobranca(new.loja_id, new.grupo_id);
  return new;
end $$;

create trigger mensalidades_loja_padrao before insert or update of loja_id, grupo_id on mensalidades
  for each row execute function mensalidades_loja_padrao();

-- A ficha nova só confere: grupo sem loja pagante tem ficha sem loja. Mas /admin/adesoes liga, troca e desliga o grupo da
-- ficha mexendo só em grupo_id (vincularGrupoAction): com a loja do backfill presa nela, o check e o confere recusariam.
-- Então, no update que muda o grupo e não a loja, a ficha acompanha o grupo: leva a loja única dele, como no backfill
-- (nula se não há grupo ou loja única), e perde a data de ligação. Loja informada no update segue só conferida.
-- IFs aninhados: o SQL não garante a ordem do AND, e `old` não existe no insert.
create or replace function adesoes_mova_loja_confere() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.grupo_id is distinct from old.grupo_id and new.loja_id is not distinct from old.loja_id then
      new.loja_id := case when new.grupo_id is null then null else loja_unica_do_grupo(new.grupo_id) end;
      new.loja_ligada_em := null;
    end if;
  end if;
  perform confere_loja_da_cobranca(new.loja_id, new.grupo_id);
  return new;
end $$;

create trigger adesoes_mova_loja_confere before insert or update of loja_id, grupo_id on adesoes_mova
  for each row execute function adesoes_mova_loja_confere();

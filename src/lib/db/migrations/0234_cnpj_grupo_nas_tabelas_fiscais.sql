-- CNPJ do grupo nas 7 tabelas fiscais (ADR-0026, #628). Só expande: nenhum código lê ou grava a coluna ainda.
-- Anulável até a contração (#628), que só vem quando todo código que grava a tabela já grava o CNPJ.

-- Conferência antes: grupo com linha nessas tabelas e 0 ou 2+ CNPJs não tem como receber o CNPJ.
-- Conta a partir das linhas de cada tabela (left join): grupo com linha fiscal e sem nenhuma linha em
-- cnpjs_grupo entra como 0 CNPJs. Com inner join ele sumiria da conferência e ficaria sem CNPJ calado.
do $$
declare cfg int; regra int; a1 int; nf int; dev int; carta int; inut int;
begin
  select count(distinct t.grupo_id) into cfg from notagateway_config t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  select count(distinct t.grupo_id) into regra from regras_fiscais_saida t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  select count(distinct t.grupo_id) into a1 from certificados_digitais t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  select count(distinct t.grupo_id) into nf from notas_fiscais_saida t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  select count(distinct t.grupo_id) into dev from notas_fiscais_devolucao t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  select count(distinct t.grupo_id) into carta from notas_fiscais_saida_cartas t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  select count(distinct t.grupo_id) into inut from notas_fiscais_saida_inutilizacoes t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  if cfg + regra + a1 + nf + dev + carta + inut > 0 then
    raise exception '0234: grupos com linha fiscal e sem exatamente 1 CNPJ (config %, regras %, A1 %, NF %, devolução %, cartas %, inutilizações %)',
      cfg, regra, a1, nf, dev, carta, inut;
  end if;
end $$;

alter table notagateway_config add column cnpj_grupo_id uuid;
alter table regras_fiscais_saida add column cnpj_grupo_id uuid;
alter table certificados_digitais add column cnpj_grupo_id uuid;
alter table notas_fiscais_saida add column cnpj_grupo_id uuid;
alter table notas_fiscais_devolucao add column cnpj_grupo_id uuid;
alter table notas_fiscais_saida_cartas add column cnpj_grupo_id uuid;
alter table notas_fiscais_saida_inutilizacoes add column cnpj_grupo_id uuid;

update notagateway_config t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;
update regras_fiscais_saida t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;
update certificados_digitais t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;
update notas_fiscais_saida t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;
update notas_fiscais_devolucao t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;
update notas_fiscais_saida_cartas t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;
update notas_fiscais_saida_inutilizacoes t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;

-- Conferência depois: se sobrou linha sem CNPJ, para aqui.
do $$
declare cfg int; regra int; a1 int; nf int; dev int; carta int; inut int;
begin
  select count(*) into cfg from notagateway_config where cnpj_grupo_id is null;
  select count(*) into regra from regras_fiscais_saida where cnpj_grupo_id is null;
  select count(*) into a1 from certificados_digitais where cnpj_grupo_id is null;
  select count(*) into nf from notas_fiscais_saida where cnpj_grupo_id is null;
  select count(*) into dev from notas_fiscais_devolucao where cnpj_grupo_id is null;
  select count(*) into carta from notas_fiscais_saida_cartas where cnpj_grupo_id is null;
  select count(*) into inut from notas_fiscais_saida_inutilizacoes where cnpj_grupo_id is null;
  if cfg + regra + a1 + nf + dev + carta + inut > 0 then
    raise exception '0234: linhas sem CNPJ depois do preenchimento (config %, regras %, A1 %, NF %, devolução %, cartas %, inutilizações %)',
      cfg, regra, a1, nf, dev, carta, inut;
  end if;
end $$;

-- Sem `on delete`, como lojas e motos (0227): apagar a linha de cnpjs_grupo com NF ligada é recusado, e a NF não some.
alter table notagateway_config add constraint notagateway_config_cnpj_grupo_fkey foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);
alter table regras_fiscais_saida add constraint regras_fiscais_saida_cnpj_grupo_fkey foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);
alter table certificados_digitais add constraint certificados_digitais_cnpj_grupo_fkey foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);
alter table notas_fiscais_saida add constraint notas_fiscais_saida_cnpj_grupo_fkey foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);
alter table notas_fiscais_devolucao add constraint notas_fiscais_devolucao_cnpj_grupo_fkey foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);
alter table notas_fiscais_saida_cartas add constraint notas_fiscais_saida_cartas_cnpj_grupo_fkey foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);
alter table notas_fiscais_saida_inutilizacoes add constraint notas_fiscais_saida_inutilizacoes_cnpj_grupo_fkey foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);

-- Preenche o CNPJ no insert, como lojas e motos (0227). Com 0 ou 2+ CNPJs no grupo, deixa nulo: o banco não
-- escolhe, porque NF que sai pelo CNPJ errado não se corrige depois.
create or replace function cnpj_grupo_padrao() returns trigger language plpgsql as $$
begin
  if new.cnpj_grupo_id is null then
    select case when count(*) = 1 then min(id::text)::uuid end into new.cnpj_grupo_id
    from cnpjs_grupo where grupo_id = new.grupo_id;
  end if;
  return new;
end $$;

drop trigger if exists notagateway_config_cnpj_grupo_padrao on notagateway_config;
create trigger notagateway_config_cnpj_grupo_padrao before insert on notagateway_config
  for each row execute function cnpj_grupo_padrao();

drop trigger if exists regras_fiscais_saida_cnpj_grupo_padrao on regras_fiscais_saida;
create trigger regras_fiscais_saida_cnpj_grupo_padrao before insert on regras_fiscais_saida
  for each row execute function cnpj_grupo_padrao();

drop trigger if exists certificados_digitais_cnpj_grupo_padrao on certificados_digitais;
create trigger certificados_digitais_cnpj_grupo_padrao before insert on certificados_digitais
  for each row execute function cnpj_grupo_padrao();

drop trigger if exists notas_fiscais_saida_cnpj_grupo_padrao on notas_fiscais_saida;
create trigger notas_fiscais_saida_cnpj_grupo_padrao before insert on notas_fiscais_saida
  for each row execute function cnpj_grupo_padrao();

drop trigger if exists notas_fiscais_devolucao_cnpj_grupo_padrao on notas_fiscais_devolucao;
create trigger notas_fiscais_devolucao_cnpj_grupo_padrao before insert on notas_fiscais_devolucao
  for each row execute function cnpj_grupo_padrao();

drop trigger if exists notas_fiscais_saida_cartas_cnpj_grupo_padrao on notas_fiscais_saida_cartas;
create trigger notas_fiscais_saida_cartas_cnpj_grupo_padrao before insert on notas_fiscais_saida_cartas
  for each row execute function cnpj_grupo_padrao();

drop trigger if exists notas_fiscais_saida_inutilizacoes_cnpj_grupo_padrao on notas_fiscais_saida_inutilizacoes;
create trigger notas_fiscais_saida_inutilizacoes_cnpj_grupo_padrao before insert on notas_fiscais_saida_inutilizacoes
  for each row execute function cnpj_grupo_padrao();

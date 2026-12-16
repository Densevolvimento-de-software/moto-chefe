-- #629 (etapa A): CNPJ nas notas recebidas e no estado de leitura da SEFAZ (ADR-0026: notas recebidas por CNPJ).
-- O código anterior insere sem CNPJ: o gatilho da 0234 preenche nos grupos de 1 CNPJ e ele segue funcionando. A PK de
-- nfe_dfe_sync continua em grupo_id, porque o código anterior faz ON CONFLICT (grupo_id); quem a troca é a 0259 (etapa B,
-- release posterior). O unique (grupo_id, chave) de nfe_recebidas fica: a nota aparece uma vez no grupo.
-- Limita a fila de consultas se uma transação aberta segurar uma das tabelas.
set local lock_timeout = '5s';

-- Conferência antes: grupo com linha nessas tabelas e 0 ou 2+ CNPJs não tem como receber o CNPJ. Conta a partir das linhas
-- de cada tabela (left join): grupo com nota e sem nenhuma linha em cnpjs_grupo entra como 0 CNPJs.
do $$
declare notas int; estado int;
begin
  select count(distinct t.grupo_id) into notas from nfe_recebidas t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  select count(distinct t.grupo_id) into estado from nfe_dfe_sync t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  if notas + estado > 0 then
    raise exception '0258: grupos com nota recebida ou leitura da SEFAZ e sem exatamente 1 CNPJ (notas %, leitura %)', notas, estado;
  end if;
end $$;

alter table nfe_recebidas add column cnpj_grupo_id uuid;
alter table nfe_dfe_sync add column cnpj_grupo_id uuid;

update nfe_recebidas t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;
update nfe_dfe_sync t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;

-- Conferência depois: se sobrou linha sem CNPJ, para aqui.
do $$
declare notas int; estado int;
begin
  select count(*) into notas from nfe_recebidas where cnpj_grupo_id is null;
  select count(*) into estado from nfe_dfe_sync where cnpj_grupo_id is null;
  if notas + estado > 0 then
    raise exception '0258: linhas sem CNPJ depois do preenchimento (notas %, leitura %)', notas, estado;
  end if;
end $$;

alter table nfe_recebidas alter column cnpj_grupo_id set not null;
alter table nfe_dfe_sync alter column cnpj_grupo_id set not null;

-- Sem `on delete`, como na 0234: apagar a linha de cnpjs_grupo que tem nota recebida ou estado de leitura é recusado.
-- Apagar o grupo segue em cascata (grupo_id → grupos on delete cascade nas duas tabelas).
alter table nfe_recebidas add constraint nfe_recebidas_cnpj_grupo_fkey
  foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);
alter table nfe_dfe_sync add constraint nfe_dfe_sync_cnpj_grupo_fkey
  foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);

-- Reusa cnpj_grupo_padrao() da 0234: com 0 ou 2+ CNPJs no grupo deixa nulo e o NOT NULL recusa (falha fechada).
drop trigger if exists nfe_recebidas_cnpj_grupo_padrao on nfe_recebidas;
create trigger nfe_recebidas_cnpj_grupo_padrao before insert on nfe_recebidas
  for each row execute function cnpj_grupo_padrao();
drop trigger if exists nfe_dfe_sync_cnpj_grupo_padrao on nfe_dfe_sync;
create trigger nfe_dfe_sync_cnpj_grupo_padrao before insert on nfe_dfe_sync
  for each row execute function cnpj_grupo_padrao();

-- O filtro por CNPJ da tela de Notas Recebidas.
create index nfe_recebidas_cnpj_grupo_data_idx on nfe_recebidas (cnpj_grupo_id, data_emissao desc);

-- Mantém o gatilho da 0234 para os inserts sem CNPJ até o deploy da aplicação nova.
do $$
begin
  if exists (select 1 from notagateway_config where cnpj_grupo_id is null) then
    raise exception 'Há configurações da Nota Gateway sem CNPJ. Revise os vínculos antes de aplicar a migração.';
  end if;
end;
$$;

alter table notagateway_config alter column cnpj_grupo_id set not null;
alter table notagateway_config drop constraint notagateway_config_pkey;
alter table notagateway_config add primary key (cnpj_grupo_id);
create index notagateway_config_grupo_id_idx on notagateway_config (grupo_id);

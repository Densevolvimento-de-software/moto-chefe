-- #628 PR17 (etapa A): CNPJ obrigatório na regra fiscal e no A1. Só aperta o que o gatilho da 0234 já preenche: o código
-- anterior insere sem CNPJ nos grupos de 1 CNPJ e segue funcionando. A PK da regra e o unique do A1 continuam em
-- grupo_id, porque o upsert anterior (ON CONFLICT (grupo_id)) depende deles; quem os troca é a etapa B (PR18 do #628).
-- Limita a fila de consultas se uma transação aberta segurar uma das tabelas.
set local lock_timeout = '5s';

-- Conferência antes: linha sem CNPJ não recebe NOT NULL (a 0234 só preencheu grupo de 1 CNPJ).
do $$
declare regras int; a1 int;
begin
  select count(*) into regras from regras_fiscais_saida where cnpj_grupo_id is null;
  select count(*) into a1 from certificados_digitais where cnpj_grupo_id is null;

  if regras + a1 > 0 then
    raise exception '0238: linhas sem CNPJ (regras %, A1 %)', regras, a1;
  end if;
end $$;

alter table regras_fiscais_saida alter column cnpj_grupo_id set not null;
alter table certificados_digitais alter column cnpj_grupo_id set not null;

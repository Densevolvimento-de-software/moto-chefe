-- #632 (etapa A): o grupo pode nascer sem CNPJ, que passa a ser o da loja (cnpjs_grupo). Só afrouxa e torna inócuo: o código
-- anterior (a janela do deploy e um rollback) manda sempre grupos.cnpj e depende dos gatilhos da 0227, que ficam até a etapa B.
-- Limita a fila de consultas se uma transação aberta segurar `grupos`.
set local lock_timeout = '5s';

-- A 0227 deu uma linha de CNPJ a cada grupo. Grupo sem ela é cadastro fora do esperado: para aqui, sem gravar nada.
do $$
declare grupos_sem int;
begin
  select count(*) into grupos_sem from grupos g where not exists (select 1 from cnpjs_grupo c where c.grupo_id = g.id);
  if grupos_sem > 0 then
    raise exception '0253: cadastro fora do esperado (grupos sem CNPJ %)', grupos_sem;
  end if;
end $$;

alter table grupos alter column cnpj drop not null;

-- Grupo sem CNPJ não ganha linha em cnpjs_grupo: o CNPJ entra junto com a loja.
create or replace function grupos_cria_cnpj_do_grupo() returns trigger language plpgsql as $$
begin
  if new.cnpj is null then return null; end if;
  insert into cnpjs_grupo (grupo_id, cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador, ativo)
  values (new.id, regexp_replace(new.cnpj, '\D', '', 'g'), new.razao_social, new.endereco_sede, new.cidade_sede,
    new.comarca_foro, new.email_contador, new.ativo);
  return null;
end $$;

-- O espelho só vale no grupo de 1 CNPJ: com 2 ou mais, regravar todas as linhas com o mesmo CNPJ colide em
-- cnpjs_grupo_grupo_cnpj_key. O gatilho sai na etapa B.
create or replace function grupos_espelha_cnpj_do_grupo() returns trigger language plpgsql as $$
begin
  if new.cnpj is null or (select count(*) from cnpjs_grupo where grupo_id = new.id) <> 1 then return null; end if;
  update cnpjs_grupo set cnpj = regexp_replace(new.cnpj, '\D', '', 'g'), razao_social = new.razao_social,
    endereco_sede = new.endereco_sede, cidade_sede = new.cidade_sede, comarca_foro = new.comarca_foro,
    email_contador = new.email_contador, ativo = new.ativo
  where grupo_id = new.id;
  return null;
end $$;

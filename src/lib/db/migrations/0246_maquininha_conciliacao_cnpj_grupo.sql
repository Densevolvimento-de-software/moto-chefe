-- CNPJ da loja em maquininhas e conciliacoes_cartao (ADR-0026, #633). Só expande: nenhum código lê ou grava a coluna ainda.
-- Anulável até a contração do #633, que põe o not null e troca o índice antigo (grupo, operadora) pelo de CNPJ. Até lá
-- os índices antigos ficam, junto com os novos: o de maquininhas (grupo, operadora) e o de conciliacoes_cartao
-- (grupo, operadora, nsu), da 0182. O código velho ainda confere a operadora por grupo.

-- Conferência antes: grupo com maquininha ou linha de cartão e 0 ou 2+ CNPJs não tem como receber o CNPJ.
-- Left join, como a 0234: grupo sem nenhuma linha em cnpjs_grupo entra como 0 CNPJs.
do $$
declare mq int; cc int;
begin
  select count(distinct t.grupo_id) into mq from maquininhas t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  select count(distinct t.grupo_id) into cc from conciliacoes_cartao t
    left join (select grupo_id, count(*) n from cnpjs_grupo group by grupo_id) c on c.grupo_id = t.grupo_id
    where coalesce(c.n, 0) <> 1;
  if mq + cc > 0 then
    raise exception '0246: grupos com maquininha ou linha de cartão e sem exatamente 1 CNPJ (maquininhas %, conciliações %)',
      mq, cc;
  end if;
end $$;

alter table maquininhas add column cnpj_grupo_id uuid;
alter table conciliacoes_cartao add column cnpj_grupo_id uuid;

update maquininhas t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;
update conciliacoes_cartao t set cnpj_grupo_id = c.id from cnpjs_grupo c where c.grupo_id = t.grupo_id and t.cnpj_grupo_id is null;

-- Conferência depois: se sobrou linha sem CNPJ, para aqui.
do $$
declare mq int; cc int;
begin
  select count(*) into mq from maquininhas where cnpj_grupo_id is null;
  select count(*) into cc from conciliacoes_cartao where cnpj_grupo_id is null;
  if mq + cc > 0 then
    raise exception '0246: linhas sem CNPJ depois do preenchimento (maquininhas %, conciliações %)', mq, cc;
  end if;
end $$;

-- Sem `on delete`, como a 0234: apagar o CNPJ com maquininha ou linha de cartão ligada é recusado.
alter table maquininhas add constraint maquininhas_cnpj_grupo_fkey foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);
alter table conciliacoes_cartao add constraint conciliacoes_cartao_cnpj_grupo_fkey foreign key (cnpj_grupo_id, grupo_id) references cnpjs_grupo (id, grupo_id);

-- Unicidade nova por CNPJ, ao lado da antiga por grupo. Não mexe no índice da 0182 (idx_conciliacoes_cartao_nsu):
-- o ON CONFLICT do Mercado Pago aponta para ele.
create unique index maquininhas_cnpj_grupo_operadora_key on maquininhas (cnpj_grupo_id, operadora);
create unique index idx_conciliacoes_cartao_cnpj_nsu on conciliacoes_cartao (cnpj_grupo_id, operadora, nsu) where nsu is not null;

-- Preenche o CNPJ no insert, para o código velho da janela entre a 0246 e a 0247. Grupo de 2+ CNPJs fica nulo (o banco não escolhe).
drop trigger if exists maquininhas_cnpj_grupo_padrao on maquininhas;
create trigger maquininhas_cnpj_grupo_padrao before insert on maquininhas
  for each row execute function cnpj_grupo_padrao();

drop trigger if exists conciliacoes_cartao_cnpj_grupo_padrao on conciliacoes_cartao;
create trigger conciliacoes_cartao_cnpj_grupo_padrao before insert on conciliacoes_cartao
  for each row execute function cnpj_grupo_padrao();

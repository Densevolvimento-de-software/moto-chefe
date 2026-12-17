-- #633 (contração da 0246): o CNPJ passa a ser obrigatório em maquininhas e conciliacoes_cartao, e a unicidade por grupo
-- (0154 em maquininhas, 0182 em conciliacoes_cartao) sai: ficam só os índices por CNPJ da 0246.
-- O gatilho cnpj_grupo_padrao() fica: o código anterior, num grupo de 1 CNPJ, segue recebendo o CNPJ; com 0 ou 2+ o NOT NULL recusa.
-- Limita a fila de consultas se uma transação aberta segurar uma das duas tabelas.
set local lock_timeout = '5s';

do $$
declare mq int; cc int;
begin
  select count(*) into mq from maquininhas where cnpj_grupo_id is null;
  select count(*) into cc from conciliacoes_cartao where cnpj_grupo_id is null;
  if mq + cc > 0 then
    raise exception '0247: linhas sem CNPJ (maquininhas %, conciliações %)', mq, cc;
  end if;
end $$;

alter table maquininhas alter column cnpj_grupo_id set not null;
alter table conciliacoes_cartao alter column cnpj_grupo_id set not null;

-- Sem IF EXISTS: com o nome errado o drop não faria nada e não avisaria (AGENTS.md, "Banco e migrações").
alter table maquininhas drop constraint maquininhas_grupo_id_operadora_key;
drop index idx_conciliacoes_cartao_nsu;

-- Os gatilhos da 0234 ainda atendem o código anterior nos grupos com um único CNPJ.
-- Limita a fila de consultas se uma transação aberta segurar uma tabela fiscal.
set local lock_timeout = '5s';

do $$
declare saida int; devolucao int; cartas int; inutilizacoes int;
begin
  select count(*) into saida from notas_fiscais_saida where cnpj_grupo_id is null;
  select count(*) into devolucao from notas_fiscais_devolucao where cnpj_grupo_id is null;
  select count(*) into cartas from notas_fiscais_saida_cartas where cnpj_grupo_id is null;
  select count(*) into inutilizacoes from notas_fiscais_saida_inutilizacoes where cnpj_grupo_id is null;

  if saida + devolucao + cartas + inutilizacoes > 0 then
    raise exception '0237: linhas sem CNPJ (saída %, devolução %, cartas %, inutilizações %)',
      saida, devolucao, cartas, inutilizacoes;
  end if;
end $$;

alter table notas_fiscais_saida alter column cnpj_grupo_id set not null;
alter table notas_fiscais_devolucao alter column cnpj_grupo_id set not null;
alter table notas_fiscais_saida_cartas alter column cnpj_grupo_id set not null;
alter table notas_fiscais_saida_inutilizacoes alter column cnpj_grupo_id set not null;

-- Dois emissores do mesmo grupo podem inutilizar o mesmo número na mesma série.
drop index notas_fiscais_saida_inutilizacoes_numero_idx;
create unique index notas_fiscais_saida_inutilizacoes_numero_idx
  on notas_fiscais_saida_inutilizacoes (cnpj_grupo_id, ambiente, serie, numero_inicial)
  where situacao <> 'negada' and nota_id is not null;

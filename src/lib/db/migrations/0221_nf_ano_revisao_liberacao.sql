-- #497 (pai #490): copia a opção da coluna regras_fiscais_saida.nf_ano_revisao (#439) para a Liberação gradual
-- nf_ano_revisao (ADR-0022). Só liga grupo que tem a coluna ligada: sem nenhum, não cria linha (desligada).
-- Os grupos só entram quando esta migração cria a linha: rodar de novo, ou com a linha já criada pela tela, não
-- marca grupo nem muda o que a tela decidiu. A coluna fica no banco até a #499; o app deixa de lê-la na #498.

with criada as (
  insert into liberacoes_gradual (chave, estado)
  select 'nf_ano_revisao', 'escolhidos'
  where exists (select 1 from regras_fiscais_saida where nf_ano_revisao)
  on conflict (chave) do nothing
  returning chave
)
insert into liberacoes_gradual_grupos (chave, grupo_id)
select 'nf_ano_revisao', grupo_id
from regras_fiscais_saida
where nf_ano_revisao
  and exists (select 1 from criada)
on conflict (chave, grupo_id) do nothing;

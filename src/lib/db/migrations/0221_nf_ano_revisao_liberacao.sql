-- #497 (pai #490): copia a opção da coluna regras_fiscais_saida.nf_ano_revisao (#439) para a Liberação gradual
-- nf_ano_revisao (ADR-0022). Só liga grupo que tem a coluna ligada: sem nenhum, não cria linha (desligada).
-- Idempotente: rodar de novo não duplica grupo e não muda o estado que a tela já mexeu. A coluna fica no banco
-- até a #499; o app deixa de ler a coluna na #498.

insert into liberacoes_gradual (chave, estado)
select 'nf_ano_revisao', 'escolhidos'
where exists (select 1 from regras_fiscais_saida where nf_ano_revisao)
on conflict (chave) do nothing;

insert into liberacoes_gradual_grupos (chave, grupo_id)
select 'nf_ano_revisao', grupo_id
from regras_fiscais_saida
where nf_ano_revisao
on conflict (chave, grupo_id) do nothing;

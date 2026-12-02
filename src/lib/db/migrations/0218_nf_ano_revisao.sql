-- #439: a NF de saída da moto traz, nas informações adicionais, a revisão "o que acontecer
-- primeiro" e o ano de fabricação/modelo. Opção do grupo, desligada para todos; liga-se por SQL
-- com o where do grupo que pediu. Fica em regras_fiscais_saida porque é o que a NOSSA nota leva.
alter table regras_fiscais_saida add column nf_ano_revisao boolean not null default false;

-- #684: a previsão da OS foi gravada com o texto digitado (horário de Brasília) lido como UTC, e ficou 3h
-- antes do certo. Esta migração soma as 3h nas linhas já gravadas; Brasília é UTC−3 sem horário de verão.
-- Não é idempotente sozinha: quem garante que roda uma vez só é o schema_migrations (migrate.ts).
-- Aplicar à mão de novo, ou fora do migrate.ts, soma mais 3h.

update ordens_servico
set data_previsao = data_previsao + interval '3 hours'
where data_previsao is not null;

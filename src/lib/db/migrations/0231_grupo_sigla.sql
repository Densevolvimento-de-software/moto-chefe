-- #691: sigla do grupo, mostrada no seletor de empresa. Nula e sem backfill: grupo sem sigla segue com o texto
-- de hoje, e quem preenche é o admin em /admin/grupos depois do deploy.
alter table grupos add column if not exists sigla text;

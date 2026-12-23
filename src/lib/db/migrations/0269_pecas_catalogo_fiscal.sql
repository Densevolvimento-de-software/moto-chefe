-- #992: NCM, CEST e origem da mercadoria na peça do catálogo. Vêm da última nota de entrada (XML) e se corrigem no cadastro; a emissão da NF de
-- peça (#989) lê daqui. Peça antiga fica sem os três (nulos) até a próxima entrada por XML ou a correção no cadastro.
-- Só expande: colunas nulas, sem default nem índice. O check só aceita o formato da NF-e (NCM 8 dígitos, CEST 7, origem 0 a 8); o servidor já só grava
-- nesse formato, o check é a última rede. Vai à produção ANTES do deploy: o insert e o select() sem lista do Drizzle pedem todas as colunas do schema.
-- Rollback: o código anterior roda com as colunas a mais.
-- Limita a fila de consultas se uma transação aberta segurar a tabela.
set local lock_timeout = '5s';

alter table pecas_catalogo
  add column ncm text,
  add column cest text,
  add column origem text,
  add constraint pecas_catalogo_ncm_check check (ncm ~ '^[0-9]{8}$'),
  add constraint pecas_catalogo_cest_check check (cest ~ '^[0-9]{7}$'),
  add constraint pecas_catalogo_origem_check check (origem ~ '^[0-8]$');

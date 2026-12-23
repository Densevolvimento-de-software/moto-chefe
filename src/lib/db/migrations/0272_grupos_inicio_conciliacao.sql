-- #1086: cada grupo pode adiar o início de PIX e Conciliação. Nula mantém a data geral do código.
-- A data de cada grupo é gravada por SQL fora do repo, depois desta migração.
-- Só expande. Vai ao banco ANTES do código: o select() sem lista em grupos pede todas as colunas do schema.
-- Rollback: o código anterior roda com a coluna a mais.
-- Limita a fila de consultas se uma transação aberta segurar a tabela.
set local lock_timeout = '5s';

alter table grupos add column if not exists inicio_conciliacao date;

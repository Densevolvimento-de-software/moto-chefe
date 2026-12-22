-- #846: o que quem emite editou na tributação da nota (só os campos que diferem do padrão do envio, como a lista `alteracoes` do log #845), para a recusa
-- reabrir com a edição em vez de vazia. Só expande: coluna nula, sem default, sem backfill nem índice; nota de antes da migração fica nula e reabre como hoje.
-- Vai à produção ANTES do deploy: o select() sem lista do Drizzle (lista de NFs da venda, nota viva, tentativas descartadas) pede todas as colunas do schema.
-- Rollback: o código anterior roda com a coluna a mais.
-- Limita a fila de consultas se uma transação aberta segurar a tabela.
set local lock_timeout = '5s';

alter table notas_fiscais_saida add column tributacao_editada jsonb;

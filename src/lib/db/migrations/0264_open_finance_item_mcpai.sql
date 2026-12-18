-- #634 (PR 4d): id da conexão do mcp.ai (item_id) de cada conta guardada em open_finance_contas. A trava contra grupo ainda não convertido
-- precisa dele: o PIX de hoje libera todas as contas correntes de uma conexão pelo id dela (Editar grupo), e a linha guardada só
-- tinha o id da conta. Só expande: coluna nula, sem default nem índice. A linha guardada antes fica nula até a próxima leitura, e
-- nulo não casa com nenhum id. Vai à produção ANTES do deploy: o insert e o select() sem lista do Drizzle pedem todas as colunas do
-- schema. Rollback: o código anterior roda com a coluna a mais.
-- Limita a fila de consultas se uma transação aberta segurar a tabela.
set local lock_timeout = '5s';

alter table open_finance_contas add column item_mcpai text;

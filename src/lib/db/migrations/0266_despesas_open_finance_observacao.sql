-- #761: observação do operador na saída do banco (Despesas, aba Importar do Banco). Só expande: coluna nula, sem default nem índice;
-- a saída já lançada fica sem observação. Vai à produção ANTES do deploy: o select() sem lista do Drizzle (lançar, editar, cancelar e a
-- lista da aba) pede todas as colunas do schema. Rollback: o código anterior roda com a coluna a mais.
-- Limita a fila de consultas se uma transação aberta segurar a tabela.
set local lock_timeout = '5s';

alter table despesas_open_finance add column observacao text;

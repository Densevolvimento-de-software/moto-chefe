-- #634 (PR 5a): até quando o PIX já leu cada conta de open_finance_contas. Com o PIX lendo as respostas por conta, a janela da
-- sincronização é a da conta: uma conta que passa a "Sim" tem de ler o histórico dela, e uma que já estava lida só a margem de 30 dias.
-- A marca guarda o começo da última sincronização que leu a conta inteira, sem pulo. Nula = nunca lida pelo PIX do grupo (lê desde 01/01/2025).
-- Só expande: coluna nula, sem default nem índice. Vai à produção ANTES do deploy: o insert e o select() sem lista do Drizzle pedem todas as
-- colunas do schema. Rollback: o código anterior roda com a coluna a mais.
-- Limita a fila de consultas se uma transação aberta segurar a tabela.
set local lock_timeout = '5s';

alter table open_finance_contas add column pix_lido_em timestamptz;

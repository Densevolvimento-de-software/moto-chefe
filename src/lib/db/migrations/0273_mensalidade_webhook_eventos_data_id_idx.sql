-- #1104: Admin > Mensalidades junta o log do webhook com a cobrança por data_id para mostrar o pagamento recusado (#1103).
-- Índice completo, não parcial: em 02/01/2027 a tabela tinha 129 linhas na produção, e o parcial amarraria o índice ao texto da recusa.
-- Sem CONCURRENTLY: o migrate.ts aplica em transação, e com esse tamanho a trava de escrita é breve.
-- Só expande. Rollback: o código anterior roda com o índice a mais.
-- Limita a fila de consultas se uma transação aberta segurar a tabela.
set local lock_timeout = '5s';

create index if not exists mensalidade_webhook_eventos_data_id_idx on mensalidade_webhook_eventos (data_id);

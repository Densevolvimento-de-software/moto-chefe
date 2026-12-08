-- Comprovante do sinal da demanda (spec 2026-12-08-comprovante-sinal-demanda): marcar o sinal passa a exigir de 1 a 5
-- arquivos de comprovante, um por forma de pagamento. Ficam no bucket privado `comprovantes`; aqui só guardamos os
-- caminhos (montados no servidor a partir do grupo da loja da demanda). Nulo em demanda antiga: sem upload retroativo.
alter table demandas add column comprovantes_sinal text[];

-- O comprovante só vale enquanto a demanda está aberta. Quando a demanda é atendida por uma reserva (sem venda), ele
-- fica até a venda converter a reserva; hoje nada liga a demanda à reserva (a reserva só muda o status da demanda).
-- reserva_id é essa ligação, gravada no mesmo update que marca a demanda como atendida. Nulo em demanda antiga:
-- não tem comprovante, nada a apagar. O cron de limpeza usa a coluna para saber se a reserva foi convertida ou cancelada.
alter table demandas add column reserva_id uuid references reservas(id);

create index demandas_reserva_id_idx on demandas(reserva_id) where reserva_id is not null;

-- #400: Despesas libera também UMA conta específica (conta de outro CNPJ do mesmo dono, ADR-0023), sem
-- liberar as outras contas do mesmo banco. Estende a tabela da 0202: linha com conta_id vale só para aquela
-- conta; linha sem conta_id segue valendo para o banco inteiro. Sem linha por conta, nada muda.
alter table open_finance_contas_despesa add column conta_id text;

-- A unicidade por (grupo, banco) passa a valer só para a linha por banco. Índice parcial, não
-- NULLS NOT DISTINCT, para não depender da versão do Postgres.
alter table open_finance_contas_despesa drop constraint open_finance_contas_despesa_grupo_banco_key;
create unique index open_finance_contas_despesa_grupo_banco_key
  on open_finance_contas_despesa (grupo_id, banco) where conta_id is null;
create unique index open_finance_contas_despesa_grupo_banco_conta_key
  on open_finance_contas_despesa (grupo_id, banco, conta_id) where conta_id is not null;

-- Uma conta só pode estar liberada em um grupo: a mesma saída nunca fica com dois grupos. O erro do
-- banco (23505) não diz qual grupo já tem a conta.
create unique index open_finance_contas_despesa_conta_id_key
  on open_finance_contas_despesa (conta_id) where conta_id is not null;

-- Conta liberada sem data de início importaria o histórico inteiro sem querer.
alter table open_finance_contas_despesa add constraint open_finance_contas_despesa_conta_com_inicio
  check (conta_id is null or (btrim(conta_id) <> '' and inicio_em is not null));

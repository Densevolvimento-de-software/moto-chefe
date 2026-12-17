-- #628 PR18 (etapa B): a regra fiscal e o A1 passam a ser um por CNPJ, não um por grupo. SÓ vai para a produção depois que a
-- v1.64.0 (etapa A, 0238) estiver no ar: o gravador dela não depende de qual chave única a tabela tem, o anterior sim
-- (ON CONFLICT (grupo_id) dá 42P10 ao salvar a regra, enviar o A1 e ativar cliente). Antes de aplicar, conferir que nenhum
-- deploy elegível para rollback ainda grava com ON CONFLICT (grupo_id) nestas tabelas.
-- Limita a fila de consultas se uma transação aberta segurar uma das tabelas.
set local lock_timeout = '5s';

-- Sem `if exists`: com nome errado, o drop não faz nada e não avisa (AGENTS, "Banco e migrações").
alter table regras_fiscais_saida drop constraint regras_fiscais_saida_pkey;
alter table regras_fiscais_saida add primary key (cnpj_grupo_id);
alter table certificados_digitais drop constraint certificados_digitais_grupo_id_key;
alter table certificados_digitais add constraint certificados_digitais_cnpj_grupo_id_key unique (cnpj_grupo_id);

-- Leitura por grupo e cascade de `grupos`, como na 0236.
create index regras_fiscais_saida_grupo_id_idx on regras_fiscais_saida (grupo_id);
create index certificados_digitais_grupo_id_idx on certificados_digitais (grupo_id);

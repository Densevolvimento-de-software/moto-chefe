-- #629 (etapa B): o estado de leitura da SEFAZ passa a ser um por CNPJ, não um por grupo: cada CNPJ lê com o próprio NSU e a
-- própria janela de 1 hora. SÓ vai para a produção depois que a v1.64.0 (etapa A, 0258) estiver no ar: o gravador dela não depende
-- de qual chave única a tabela tem, o anterior sim (ON CONFLICT (grupo_id) dá 42P10 ao reivindicar a janela). Antes de aplicar,
-- conferir que nenhum deploy elegível para rollback ainda grava com ON CONFLICT (grupo_id) nesta tabela.
-- Limita a fila de consultas se uma transação aberta segurar a tabela.
set local lock_timeout = '5s';

-- Sem `if exists`: com nome errado, o drop não faz nada e não avisa (AGENTS, "Banco e migrações").
alter table nfe_dfe_sync drop constraint nfe_dfe_sync_pkey;
alter table nfe_dfe_sync add constraint nfe_dfe_sync_pkey primary key (cnpj_grupo_id);

-- Leitura por grupo e cascade de `grupos`, como na 0239.
create index nfe_dfe_sync_grupo_id_idx on nfe_dfe_sync (grupo_id);

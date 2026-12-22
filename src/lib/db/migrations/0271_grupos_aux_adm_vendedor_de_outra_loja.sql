-- #1046: o aux_adm escolhe como vendedor só quem vende na loja dele. Ligada, ele escolhe também das outras lojas do grupo.
-- Desligada por padrão. Quem já lança para outra loja é ligado por SQL fora do repo, depois desta migração e ANTES do deploy.
-- Só expande. Vai ao banco ANTES do código: o select() sem lista em grupos pede todas as colunas do schema.
-- Rollback: o código anterior roda com a coluna a mais.
-- Limita a fila de consultas se uma transação aberta segurar a tabela.
set local lock_timeout = '5s';

alter table grupos add column aux_adm_vendedor_de_outra_loja boolean not null default false;

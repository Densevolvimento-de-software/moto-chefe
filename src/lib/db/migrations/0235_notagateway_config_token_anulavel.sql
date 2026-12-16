-- Token da Nota Gateway sai do banco (#628, PR3): o código lê a variável NOTAGATEWAY_TOKEN e não grava mais a coluna,
-- então linha nova nasce sem token. Só solta a restrição (expand): o token gravado fica até o drop do PR19.
alter table notagateway_config alter column token drop not null;

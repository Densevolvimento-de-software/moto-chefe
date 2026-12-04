-- #533 (ADR-0024): permissão de NF de saída por vendedor, pessoa por pessoa. Padrão negado: ninguém a tem até o
-- sócio ou o admin_geral conceder. Só a ação de concessão grava a coluna; a edição do cadastro não mexe nela.
alter table usuarios add column emite_nf_saida boolean not null default false;

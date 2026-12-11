-- Paliativo até o #627 (contrato e documentos da venda pelo CNPJ da loja) e a junção de empresas: a loja aponta para a empresa
-- que assina o contrato, e o grupo guarda a logo do topo desse contrato. Só colunas, sem dado: a marca
-- das lojas VOE e a logo são gravadas por SQL de operação depois da release.
alter table lojas add column if not exists grupo_contrato_id uuid references grupos(id);
alter table grupos add column if not exists logo_contrato text;

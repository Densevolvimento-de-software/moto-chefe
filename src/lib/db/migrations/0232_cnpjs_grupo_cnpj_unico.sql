-- #626 (ADR-0026, parte 2): um CNPJ só pode estar em um grupo. Índice global, sem WHERE: grupo inativo também
-- segura o CNPJ, de nenhuma Rede (decisão do Maestro, D2).
-- A conferência vem antes: com CNPJ repetido o índice não sobe. A mensagem traz só a quantidade, nunca o CNPJ.
do $$
declare repetidos int;
begin
  select count(*) into repetidos from (select cnpj from cnpjs_grupo group by cnpj having count(distinct grupo_id) > 1) d;
  if repetidos > 0 then
    raise exception '0232: % CNPJ(s) em mais de um grupo; corrija o cadastro antes de aplicar', repetidos;
  end if;
end $$;

create unique index cnpjs_grupo_cnpj_unico on cnpjs_grupo (cnpj);

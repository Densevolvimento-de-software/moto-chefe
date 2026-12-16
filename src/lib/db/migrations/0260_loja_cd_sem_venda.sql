-- O CD só recebe, monta e transfere motos (ADR-0030, #631): venda, pedido de venda e reserva nunca ficam numa loja do
-- tipo cd, que não tem CNPJ (contrato, NF e DRE ficariam sem empresa). Segunda rede: o servidor já recusa antes
-- (podeVenderMotoDaLoja e aprovarVenda); o gatilho cobre o que grava fora do app, como script e SQL à mão.
-- Hoje nenhuma loja é CD: nada muda. Nenhum fluxo do app troca loja_id nestas tabelas, então `update of loja_id` só
-- dispara para SQL à mão; reserva ou venda que já esteja numa loja que virou CD segue editável e cancelável.
-- Os lançamentos (caixa, OS, despesa, peças) ficam só no servidor. Sem GRANT, sem policy, sem current_setting.
-- `constraint` leva o nome do gatilho, para o log e o teste dizerem qual tabela recusou.
create or replace function recusa_loja_cd() returns trigger language plpgsql as $$
begin
  if exists (select 1 from lojas where id = new.loja_id and tipo = 'cd') then
    raise exception 'O CD só recebe, monta e transfere motos. Use uma loja.'
      using errcode = 'check_violation', constraint = tg_name;
  end if;
  return new;
end $$;

drop trigger if exists vendas_loja_cd on vendas;
create trigger vendas_loja_cd before insert or update of loja_id on vendas
  for each row execute function recusa_loja_cd();

drop trigger if exists pedidos_venda_loja_cd on pedidos_venda;
create trigger pedidos_venda_loja_cd before insert or update of loja_id on pedidos_venda
  for each row execute function recusa_loja_cd();

drop trigger if exists reservas_loja_cd on reservas;
create trigger reservas_loja_cd before insert or update of loja_id on reservas
  for each row execute function recusa_loja_cd();

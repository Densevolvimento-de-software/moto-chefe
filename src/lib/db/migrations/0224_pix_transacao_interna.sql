-- PIX recebido marcado à mão como transação interna (transferência entre contas do próprio grupo, liquidação
-- da maquininha): não é recebimento de cliente e não entra como venda. Antes só o Sul de Minas e o BH tinham
-- isso, pelo nome do pagador (src/lib/pix-internos.ts); os outros grupos não tinham como marcar.
-- O vínculo 'interna' não aponta para nenhum alvo: venda_id, os_id, pedido_id e peca_venda_id ficam nulos,
-- e por isso nenhuma soma de PIX conciliado (que lê pelo id do alvo) o conta.
-- Só o add value: `ALTER TYPE ... ADD VALUE` não pode usar o valor novo na mesma transação.
alter type tipo_correspondencia_pix add value if not exists 'interna';

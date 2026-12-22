-- #634 (PR 6a): até quando as Despesas já leram cada conta de open_finance_contas. Com as Despesas lendo as respostas por conta, a janela da
-- sincronização é a da conta: uma conta que passa a "Sim" tem de ler o histórico dela desde o "Desde", e uma que já estava lida só a margem de 30 dias.
-- A marca guarda o começo da última sincronização de Despesas que leu a conta inteira, sem pulo. Nula = nunca lida por Despesas (lê desde o "Desde" da conta,
-- ou desde 01/01/2025 sem ele).
-- Só expande: coluna nula, sem default nem índice. Vai à produção ANTES do deploy: o insert e o select() sem lista do Drizzle pedem todas as colunas do
-- schema. Rollback: o código anterior roda com a coluna a mais.
-- Limita a fila de consultas se uma transação aberta segurar a tabela.
set local lock_timeout = '5s';

alter table open_finance_contas add column despesa_lida_em timestamptz;

-- O grupo já convertido começa de onde as Despesas de hoje pararam, sem buraco nem saída repetida: as contas com "Sim" herdam a marca do grupo. Só as
-- respondidas até a conversão (a conversão grava resposta e marcador no mesmo now()): a respondida depois pode ter virado "Sim" depois, e fica nula, lendo
-- desde o "Desde". O sync de hoje segue andando a marca do grupo até o deploy, então a cópia é mais velha que ela e a janela, maior: lê a mais, nunca a menos.
-- Grupo ainda não convertido fica como está: a conversão copia a marca quando acontecer.
update open_finance_contas c
   set despesa_lida_em = s.ultima_sincronizacao
  from open_finance_conversoes v, despesas_of_sync_status s
 where v.grupo_id = c.grupo_id
   and s.grupo_id = c.grupo_id
   and c.despesa
   and c.respondido_em <= v.convertido_em;

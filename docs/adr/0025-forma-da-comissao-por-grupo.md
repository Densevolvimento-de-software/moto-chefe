# 0025. Forma da comissão por grupo: painel e Folha podem diferir até a conciliação

- **Status:** Aceita
- **Data da decisão:** 2026-12-03
- **Fontes:** issue #493 (comentários de 03/12/2026: decisões do Luis e respostas do solicitante);
  grilling da #493 (fechado em 03/12/2026, sem commit); [0007](0007-multi-tenant-por-cnpj.md)

## Contexto

A Folha paga a comissão sobre o líquido conciliado, igual em todos os grupos. O card "Comissão" do
painel do vendedor usa 0,5% fixo, e o simulador usa um percentual antigo que nenhuma tela edita.
Nenhum dos dois é a conta que a Folha paga.

Dois grupos pedem regras diferentes. No grupo de forma 1, a comissão é sobre o valor cheio, no
painel e na Folha. No grupo de forma 2, a comissão é sobre o líquido, o painel mostra a estimativa
antes da conciliação, e a Folha continua como hoje. Os grupos são separados ([0007](0007-multi-tenant-por-cnpj.md)).

## Decisão

- **Forma por grupo, guardada no banco.** Forma 1: valor cheio. Forma 2: líquido da comissão. Grupo
  sem forma segue como hoje.
- **Forma 1:** o valor cheio entra na Folha e no painel, nas bases de moto (motos próprias, motos da
  loja e a parte de moto do total da loja). Peças e OS não mudam.
- **Forma 2, painel:** a comissão sai do líquido da comissão. Venda ainda não conciliada entra pela
  comissão estimada (taxa de cartão da Precificação), rotulada "estimada".
- **Forma 2, Folha:** segue como hoje. Venda conciliada desconta a conciliação; venda não conciliada
  entra pelo cheio.
- **Percentual:** o da regra de comissão de moto do vendedor, vigente no mês. Sem essa regra, o
  painel mostra "Sem regra", e não zero.
- **Quem escolhe** a forma e liga ou desliga o simulador: só o admin_geral, com registro no log.
- **Vigência:** a troca vale a partir do mês seguinte. Mês fechado não muda.
- **Simulador:** é opção separada da forma, ligada por padrão.
- **Fora desta decisão:** a meta individual conta sempre o valor cheio, em todos os grupos.

## Por quê

- A forma é do grupo, porque os grupos pedem regras diferentes.
- Na forma 1, painel e Folha usam a mesma base, então o vendedor não vê um valor e recebe outro.
- Na forma 2, o vendedor vê a comissão antes da conciliação, mas a Folha não paga um valor que a
  conciliação ainda pode mudar. A diferença aparece no painel, rotulada como estimada.

## Alternativas descartadas

- **Estimar também na Folha:** pagaria um valor que a conciliação ainda pode mudar, e uma Folha
  fechada não se corrige sem acerto.
- **Uma forma só para todos os grupos:** os grupos pediram regras diferentes.
- **Forma por loja:** só faria sentido se os dois grupos fossem um só. Conferido na produção: são
  grupos separados.
- **Guardar só a forma atual:** a Folha de meses passados mudaria ao trocar a forma.

## Situação em 2026-12-03

- Nada implementado.
- Desenho escolhido pelo Luis: forma 1, opção B2 (cards iguais e faixa com a conta). Forma 2: o mesmo desenho.
- Spec publicado na #504, com seis tickets (#511 a #516).
- O teste de banco prova que um grupo não lê nem altera a forma de outro grupo.

## Quando revisar

- Um grupo pedir a forma por loja.
- A conciliação passar a acontecer antes do fechamento da Folha. Nesse caso, a diferença some.
- Pedirem a Folha com valor estimado.

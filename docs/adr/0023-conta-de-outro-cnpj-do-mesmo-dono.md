# 0023. Conta de outro CNPJ do mesmo dono: leitura do extrato liberada conta a conta

- **Status:** Revisada por [0026](0026-grupo-com-varios-cnpjs-e-cd.md) (CNPJ do mesmo grupo não é
  "outro CNPJ") e [0028](0028-open-finance-conta-a-conta-e-mensalidade-por-loja.md) (toda conta
  da URL do grupo é respondida, qualquer que seja o titular, menos a de loja de outra Rede)
- **Data da decisão:** 2026-12-01
- **Fontes:** issue #236 (decisões do Luis de 24/11/2026; saiu na v1.42.0, PR #238); issue #357
  (spec e decisões do Luis de 01/12/2026); issue #399; ADRs
  [0010](0010-credencial-de-integracao-no-banco-cifrada.md),
  [0018](0018-conta-acima-do-grupo.md), [0021](0021-leitura-entre-contas-api-motochefe.md) e
  [0022](0022-liberacao-gradual-por-grupo.md)

## Contexto

O Open Finance do MOVA lê, por grupo, só as contas bancárias cujo titular é o CNPJ do próprio grupo.
Uma loja pode pagar suas contas por uma conta em nome de outro CNPJ, de uma empresa do mesmo dono.
Sem exceção, essa conta fica fora do sistema e a loja volta ao lançamento à mão.

Este ADR complementa o [0018](0018-conta-acima-do-grupo.md), que isola cada Conta: o isolamento
por Conta não muda (ver a condição do titular, na Decisão).

O PIX (#236, v1.42.0) já abriu essa exceção, conta a conta, só para a tela de PIX. Ela nunca teve
ADR: a regra existe só em comentário de issue e de código. Despesas (#357) é o segundo uso.
A liberação de Despesas que existe hoje é por nome de banco e não separa duas contas do mesmo banco
na mesma conexão.

## Decisão

Um grupo pode ler o extrato de uma **Conta de outro CNPJ** (termo no `CONTEXT.md`) se ela for
liberada para ele. A exceção é de leitura de extrato bancário, por grupo.

- **Conta a conta, nunca por banco.** Cada liberação nomeia uma conta. Liberar o banco inteiro não
  vale para este caso.
- **Do mesmo dono.** A conta é de outra empresa do mesmo dono do grupo, e o dono autorizou a leitura
  do extrato antes de a liberação ser ligada em produção. Conta de terceiro está fora.
- **Titular fora do MOVA.** Condição: o titular da conta não é CNPJ de grupo de outra Conta do MOVA,
  e quem libera confere isso ao liberar. Se for, a leitura passa a ser entre Contas e o
  ADR-0018 precisa ser revisado.
- **Só com chave própria do mcp.ai do grupo.** Com a chave global, a conta de outro CNPJ não entra.
  É a mesma trava do PIX e a mesma regra do ADR-0018 para a chave de integração.
- **Uma conta vale em um grupo por vez.** Liberar uma conta já liberada em outro grupo é recusado,
  com mensagem genérica, sem dizer de qual grupo ela é. Esta trava vem com Despesas (#357); o PIX
  ainda não a tem.
- **Em Despesas, a liberação tem data de início obrigatória.** Nada anterior a essa data entra.
- **Quem libera:** no PIX, o `admin_geral` digita os ids no Editar Grupo (#236). Em Despesas, o
  responsável técnico, por SQL (#357). Nos dois casos não há tela para a loja escolher contas.
- **Tirar a liberação só para de importar.** O que já entrou, e as despesas lançadas a partir disso,
  fica. É o que já vale no PIX.
- **Despesas sai pela Liberação gradual** (ADR-0022): a primeira funcionalidade que usa a exceção em
  Despesas nasce desligada e é ligada só para o grupo da loja que pediu. "Ligar para todos" não faz
  parte dessa entrega.
- **O que não muda:** saldos, cartões, conciliação de PIX (só ganha este registro) e fiscal. A NF de
  saída continua saindo pelo CNPJ que comprou a moto.

## Por quê

- **Por conta, e não por banco:** a mesma conexão pode enxergar duas contas do mesmo banco, uma
  delas de outra Conta do MOVA. Liberar o nome do banco traria as duas e dobraria despesa em um grupo
  que não é o dono dela.
- **Chave própria:** a chave global não é do grupo. Só a chave que o grupo cadastrou (ADR-0010) deixa
  claro de quem é a conexão e quais contas ela pode trazer. É a regra do PIX.
- **Um grupo por vez:** hoje a saída tem identificador único no banco inteiro e quem sincroniza
  primeiro fica com ela, sem aviso. Duas liberações da mesma conta fariam a despesa cair em um grupo
  ao acaso. Recusar ao liberar torna o resultado previsível.
- **Início obrigatório:** para nunca importar histórico sem querer (#357, história 14). Início
  anterior a 30 dias pede um sincronismo completo depois de liberar, porque o normal relê só cerca
  de 30 dias (#357, história 15).
- **Histórico fica:** a saída importada já é registro do grupo. Apagar quando a liberação sai
  destruiria lançamento já usado. Foi a escolha do PIX (#236).
- **Responsável técnico, e não tela:** é um grupo, uma conta. Tela para escolher conta pede protótipo
  e só se paga quando a segunda loja pedir.
- **Liberação gradual:** o Luis quer testar com uma loja antes de qualquer outra (#357).

## Alternativas descartadas

- **Liberar por nome de banco:** não separa duas contas do mesmo banco; ver "Por quê".
- **Reusar a lista de contas do PIX em Despesas:** a spec (#357) escolheu estender a tabela de
  contas liberadas de Despesas, com o id da conta como campo opcional, e não ligar Despesas à lista
  do PIX.
- **Avisar, em vez de recusar, quando a conta já é de outro grupo:** deixaria a despesa cair em um
  grupo ao acaso.
- **Lista de contas no código:** conta é dado do cliente e mora no banco, por grupo (ADR-0018 e
  `AGENTS.md`, "Multi-grupo e permissões").
- **Tela para a loja escolher as contas:** fora do pedido; ver "Quando revisar".

## Situação em 2026-12-01

- **PIX:** em produção desde a v1.42.0. Nasceu sem ADR; este é o registro. A trava de um grupo por
  vez ainda não existe no PIX: a #236 aceitou o risco de a mesma chave estar em dois grupos.
- **Despesas:** nada implementado. Os tickets são #400 (regra por conta), #401 (chave e uso no
  sincronismo) e #402 (corte da liberação de teste).

## Quando revisar

- Uma segunda loja pedir a exceção, ou o responsável técnico não der conta de liberar à mão.
- Aparecer conta de quem não é o mesmo dono do grupo.
- Saldos, cartões ou outro módulo precisarem ler a conta liberada.
- O mcp.ai mudar o formato do identificador da conta.
- Surgir caso em que o titular da conta seja de outra Conta do MOVA: aí o ADR-0018 volta à mesa.

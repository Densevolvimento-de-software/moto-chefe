# 0028. Open Finance do grupo respondido conta a conta, despesas sem CNPJ e mensalidade por loja

- **Status:** Aceita
- **Data da decisão:** 2026-12-11
- **Fontes:** reunião com a primeira Rede a juntar, em 2026-12-08, e teste com a URL real do Open
  Finance dela, em 2026-12-10 (fora do repo, porque trazem dados do cliente); decisões do Luis de
  2026-12-09 a 2026-12-11, registradas na spec #624 (comentários de registro) e nos tickets #634
  (seção "Decidido com o Luis"), #704 e #705; ADRs [0018](0018-conta-acima-do-grupo.md),
  [0022](0022-liberacao-gradual-por-grupo.md), [0023](0023-conta-de-outro-cnpj-do-mesmo-dono.md),
  [0026](0026-grupo-com-varios-cnpjs-e-cd.md) e [0027](0027-rede-grupo-loja-e-cnpj.md)
- **Revisa:** [0026](0026-grupo-com-varios-cnpjs-e-cd.md) (banco e Open Finance, despesas e caixa,
  mensalidade e Liberação gradual) e [0023](0023-conta-de-outro-cnpj-do-mesmo-dono.md) (a liberação
  da Conta de outro CNPJ vira a resposta de cada conta da URL do grupo)

## Contexto

O ADR-0026 decidiu, para o grupo com vários CNPJs: credencial do Open Finance por CNPJ, com as
contas de todos os CNPJs juntas e filtro por CNPJ; despesas e caixa por grupo ou por CNPJ, à escolha
do `admin_geral` ao criar o grupo; e uma mensalidade por grupo, com o atraso bloqueando o grupo
inteiro. Depois, o ADR-0027 tirou o CNPJ do grupo: o CNPJ é da loja, e o grupo nasce só com o nome.

A reunião com a primeira Rede a juntar e o teste com a URL real do Open Finance dela mostraram que:

- uma URL do mcp.ai traz as contas de todas as empresas da Rede numa conexão só;
- o banco nem sempre informa o titular: 3 das 5 contas do teste vieram sem titular identificado;
- cada conta atende várias lojas, e só uma das contas cobra pelo PIX recebido;
- uma conta já estava no PIX de dois grupos da Rede, e os PIX dela se dividiam entre eles.

Hoje a URL é do grupo, cifrada (`grupos.mcpai_endpoint_url`). A conta de outro CNPJ entra no PIX
pelos ids digitados no Editar grupo e em Despesas por SQL (ADR-0023); em Despesas e em Bancos, ela
depende ainda de uma chave da Liberação gradual. O custo do PIX é um por grupo, na Precificação. A
mensalidade é uma cobrança por grupo e competência (`src/lib/mensalidade/gerar.ts`), e com mais de
5 dias de atraso todo usuário do grupo cai na tela da mensalidade
(`src/app/(dashboard)/layout.tsx`).

## Decisão

**Open Finance: a URL é do grupo, e cada conta responde.**

- O grupo tem uma URL do mcp.ai, que traz as contas de todas as empresas dele. Não há credencial
  por CNPJ.
- Numa página do grupo, o `admin_geral` vê as contas que a URL traz e responde, para cada uma: se
  entra em Despesas e desde quando (a data é obrigatória ao ligar), se entra no PIX e o custo do PIX
  recebido nela (de 0 a 10%).
- O CNPJ do titular não escolhe conta: PIX e Despesas leem as contas pelas respostas, e Bancos e
  Cartões mostram as contas e os cartões que a URL do grupo traz. A exceção é o titular que é CNPJ
  da loja de outra Rede: a conta não entra no PIX nem em Despesas, e Bancos e Cartões não a mostram.
  Na página, que só o `admin_geral` vê, a linha aparece travada, com a Rede do titular. A conta sem
  titular informado segue pela resposta.
- A conta não se liga a loja. O PIX aparece na tela PIX do grupo e ganha a loja quando é ligado a
  uma venda, OS, pedido ou peça, como hoje.
- **A mesma conta não entra em Despesas nem no PIX de dois grupos**, de qualquer Rede: o servidor
  recusa. A conta que já está em dois grupos fica assim até a junção (#637).
- Conta nova na URL fica fora do PIX e de Despesas até alguém responder, e a loja vê um aviso. Conta
  que some da URL guarda as respostas, que voltam a valer se ela voltar com o mesmo id.
- As respostas substituem a liberação conta a conta da Conta de outro CNPJ (ADR-0023), a lista fixa
  de bancos fora do PIX no código e o custo do PIX do grupo. O Simulador usa o custo da conta onde o
  PIX vai cair.
- Do ADR-0023 continua: responder "Não" só para de importar, e o que já entrou fica.

**Despesas, caixa e DRE: do grupo, abertos por loja, sem CNPJ.**

- Continuam do grupo, abertos por loja e "Geral" (despesa sem loja), como hoje. Não há opção "por
  grupo ou por CNPJ", e nenhum deles filtra por CNPJ: o CNPJ só vale na nota fiscal.
- A DRE ganha filtro de loja, também na Evolução de 12 meses e na impressão (#705).
- O CD não tem despesa própria e fica fora da DRE.

**Mensalidade: uma por loja.**

- Uma cobrança por loja e competência, em todos os grupos. O CD não paga.
- O atraso bloqueia só a loja: quem é lotado nela cai na tela da mensalidade em toda página, como
  hoje acontece com o grupo, e as outras lojas do grupo seguem funcionando. Quem enxerga o grupo
  todo (sócio e `admin_rede`) não para por causa de uma loja; o sócio vê a loja atrasada no topo da
  tela, com o link para pagar.
- O contrato de adesão passa de "por CNPJ" para "por loja".

**Liberação gradual.**

- O fluxo novo do Open Finance vai atrás de uma chave própria, por grupo, e não da
  `grupo_varios_cnpjs`. O grupo passa a ele quando a conversão dele dá certo: as respostas saem da
  configuração de hoje, lendo as contas da URL dele. Se a conversão falha, o grupo segue como hoje,
  e desligar a chave volta ao jeito de hoje.
- A chave sai (ADR-0022) quando a conferência mostrar 0 grupo sem conversão. As chaves
  `despesas_conta_outro_cnpj` e `bancos_conta_outro_cnpj` saem junto.
- A mensalidade por loja e a conferência do destinatário na Entrada (#674) valem para todos os
  grupos, sem chave.
- A `grupo_varios_cnpjs` fica só com a loja de outro CNPJ no grupo e o CD (exceção fiscal do
  ADR-0022, decidida no ADR-0026).

## Por quê

- **URL do grupo:** a conexão com o banco já traz as contas de todas as empresas da Rede. Uma
  credencial por CNPJ repetiria a mesma URL e ainda dependeria do titular de cada conta.
- **Resposta por conta, e não filtro pelo titular:** com o filtro, as 3 contas sem titular do teste
  ficariam de fora, com os PIX delas. Quem sabe para que serve cada conta é a Rede, e a resposta
  guarda isso.
- **Titular de outra Rede:** o ADR-0023 trata a leitura dessa conta como leitura entre Contas, que
  o ADR-0018 não permite, e deixava a conferência com quem libera. Com o CNPJ único entre grupos
  (ADR-0027), o servidor confere sozinho.
- **Sem conta por loja:** a conta atende várias lojas, e a loja do PIX vem do que ele paga, como
  hoje.
- **Custo por conta:** só uma das contas cobra. Um custo por grupo erra o PIX das outras e a busca
  da conciliação, que aceita R$ 5 de diferença.
- **Uma conta, um grupo:** o PIX é de um grupo só (`transacao_id` único no sistema). A conta em dois
  grupos divide os PIX entre eles, conforme quem sincroniza primeiro. É a trava que o ADR-0023 já
  tinha em Despesas, agora também no PIX.
- **Despesas sem CNPJ:** a Rede gerencia o grupo loja por loja; o CNPJ é do fisco (ADR-0027). O
  filtro de loja na DRE mantém, no grupo junto, a visão que cada loja tem hoje como grupo próprio.
- **Mensalidade por loja:** é o preço combinado com o cliente (confirmado com o Cesar em
  2026-12-10). A cobrança por grupo ou por CNPJ não acompanha esse preço num grupo de várias lojas.
  Vale sem chave porque o resultado de hoje não muda: cada grupo que paga tem uma loja só.
- **Atraso bloqueia só a loja:** o ADR-0026 dizia que bloquear um CNPJ e deixar outro do
  mesmo estoque funcionando não tem efeito prático. O bloqueio pega quem trabalha na loja que
  atrasou, e a rotina dela para mesmo com o estoque junto; parar as lojas em dia puniria quem pagou.
- **Chave própria do Open Finance:** a conversão de cada grupo lê a URL dele no mcp.ai, não é
  migração, e pode falhar num grupo e não em outro. Atrás da `grupo_varios_cnpjs`, só o grupo junto
  teria o fluxo novo, e ligá-lo num grupo ligaria também a loja de outro CNPJ e o CD.

## Alternativas descartadas

- **Credencial por CNPJ, com filtro por CNPJ** (ADR-0026): ver "Por quê".
- **Filtrar as contas pelo CNPJ do titular:** deixa de fora as contas sem titular.
- **Ligar cada conta às lojas que ela atende:** a conta atende várias lojas, e a loja do PIX já vem
  do que ele paga.
- **Despesas e caixa por CNPJ, à escolha ao criar o grupo** (ADR-0026): o grupo nasce sem CNPJ
  (ADR-0027), e a Rede não gerencia por CNPJ.
- **Mensalidade por grupo, com valor combinado** (ADR-0026), **ou por CNPJ:** ver "Por quê".
- **Atraso que bloqueia o grupo inteiro** (ADR-0026): pararia as lojas em dia.
- **Recusar venda, OS e caixa da loja bloqueada, para qualquer usuário:** fecharia o caminho de
  lançar pela loja bloqueada a partir de outra, mas mexe em toda ação de venda, OS e caixa; fica
  para quando isso acontecer.
- **Titular de outra Rede travado só no PIX e em Despesas, ou só na conferência de quem responde**
  (como no ADR-0023): Bancos e Cartões mostrariam a conta antes de qualquer resposta, e a
  conferência depende de alguém lembrar.
- **Open Finance atrás da `grupo_varios_cnpjs`:** ver "Por quê".
- **No Simulador, o maior custo do PIX entre as contas do grupo:** o custo certo é o da conta onde o
  PIX cai.

## Situação em 2026-12-11

- Nada implementado. Open Finance no #634 (a Fase 0 decide, entre outros, o nome da chave e como
  roda a conversão), mensalidade e bloqueio no #704, DRE no #705, junção no #637.
- Antes de ligar a chave do Open Finance para todos: contagem na produção das contas que estão
  no PIX ou em Despesas de dois grupos.
- Depois de a chave sair: contração (ids liberados no PIX do grupo, linha por banco de Despesas e
  custo do PIX do grupo), e o ADR-0023 passa a "Substituída por 0028".

## Situação em 2026-12-15

- Mensalidade e bloqueio por loja (#704), no código: a cobrança por loja (migração 0256; geração,
  adesão, 1º acesso, link do Mercado Pago e e-mails) e o bloqueio por loja. A regra de quem cai na
  tela é uma função só (`deveCairNaTela`, `src/lib/mensalidade/regras.ts`), usada pelo layout, pela
  `/mensalidade` e pelo acesso liberado do `admin_rede`; a faixa do topo mostra uma linha por loja
  com cobrança em aberto (também a que ainda vai vencer), cada uma com o link para pagar.
- Admin > Mensalidades e Admin > Adesões por loja (#704), no código: a lista mostra as lojas de
  cada grupo, com o valor da ficha ligada a cada uma, e o `admin_geral` liga a ficha à loja
  (grava `loja_ligada_em`; ficha ligada não troca de loja).
- Migração 0257 (#704), no código: tira as três uniques por grupo (uma cobrança por mês, uma adesão
  e uma ficha por grupo). Um grupo com várias lojas que pagam tem uma ficha e uma cobrança por
  mês para cada loja, que é o estado em que a junção (#637) deixa o grupo. O código anterior à v1.64.0 só cobra grupo de uma loja:
  voltar a ele com um grupo de várias lojas deixa as outras sem cobrança (o NOT NULL recusa).
- A junção leva a data de início de cada ficha; o cron não muda. A 1ª mensalidade de uma loja conta da maior entre o 1º acesso do
  grupo e `adesoes_mova.loja_ligada_em` (no contrato novo com a adesão paga, do pagamento dela). Depois de mover as lojas, o
  script da junção grava `loja_ligada_em` em toda ficha do grupo junto, a da casa também (a maior entre o 1º acesso do grupo de
  onde a ficha veio e a data que ela já tinha), e o 1º acesso do grupo que recebe passa a ser o mais antigo entre os grupos
  juntos. Sem isso, a loja trazida conta do 1º acesso do grupo que recebe: vence em outro dia e, se esse grupo é mais antigo,
  ganha mensalidades de antes dela (no contrato antigo, com a taxa de novo); se é mais novo, fica sem uma competência.
- Venda, OS e caixa não recusam a loja bloqueada: a decisão do #704 é só a tela.

## Adendo de 2026-12-14: quando o sócio cai, a faixa e o acesso liberado (#704)

Decidido com o Luis ao detalhar o bloqueio por loja:

- **D1:** o sócio e o `admin_rede` caem na tela da mensalidade quando há loja bloqueada e nenhuma
  loja que paga está em dia. Loja que paga é ativa, com a ficha de adesão ligada a ela e o valor
  mensal: a loja sem ficha não conta como em dia, e a desativada com cobrança vencida conta como
  bloqueada (desativar a loja não libera o sócio). No grupo de uma loja só, que é todo grupo que
  paga hoje, o resultado é o de antes: cai no 6º dia, e a adesão aberta bloqueia na hora. Quem não
  é sócio cai quando a própria loja está bloqueada; o lotado no CD ou numa loja em dia não cai. O
  `admin_geral` nunca cai.
- **D3:** a 1ª cobrança de uma loja ligada depois do 1º acesso do grupo conta da data em que a
  ficha foi ligada a ela (`loja_ligada_em`), sem cobrança retroativa.
- **D4:** o `admin_rede` não vê a faixa do topo (decide o papel gravado, `papelReal`) e paga pela
  tela da mensalidade quando cai nela. O acesso liberado a um grupo de outra Rede cai só quando o
  sócio cairia nele, contando só a mensalidade: a adesão aberta não derruba, como antes.

## Quando revisar

- O mcp.ai trocar o id da conta ao reconectar o banco ou em outra URL: as respostas se guardam pelo
  id.
- Uma Rede precisar da mesma conta no PIX ou em Despesas de dois grupos.
- Um cliente pedir mensalidade por grupo ou por CNPJ.
- Uma Rede precisar ler a conta de uma empresa que é loja de outra Rede (dono com várias Redes que
  não vão se juntar).

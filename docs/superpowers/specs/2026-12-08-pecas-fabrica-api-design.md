# Fábrica pelo MOVA, etapa 1: controle de chegadas (compras e garantias) pela API da Motochefe

Data: 08/12/2026. Pedido do Cesar. As decisões foram tomadas na conversa com ele em 08/12/2026.

## Por que

> "Hoje não consigo controlar as chegadas de compras de peças e nem de garantias." (Cesar)

Hoje a loja pede peça e abre garantia no site da Motochefe, e depois perde o rastro. Ninguém
sabe, num lugar só, o que foi pedido, o que já chegou, o que está atrasado e o que chegou
faltando. O MOVA lê pedaços disso com um robô que entra no site com login e senha de cada loja
(`src/lib/fabrica-scraper.ts`), mas o robô é frágil e não fecha a conta da chegada.

Em 04/11/2026 a Motochefe publicou a **API v1** (`https://motochefebrasil.store/api/v1`; guia em
`D:\ECOMOV\api motochefe 2.pdf`, fora do repo). Cada loja gera a própria chave e só vê os
próprios pedidos e garantias.

**O objetivo maior do Cesar** é a loja fazer tudo com a fábrica de dentro do MOVA (pedir peça,
pagar, abrir garantia, acompanhar) e não usar mais o site. A ordem combinada é:

1. **Esta etapa: conexão + controle de chegadas.** Tudo o que a loja pediu à fábrica aparece no
   MOVA. A loja confere o que chegou, e só o que foi conferido entra no estoque.
2. Depois: pedido de peças pelo MOVA (`POST /pedidos` + Pix).
3. Depois: garantia aberta na fábrica pelo MOVA (`POST /garantias`, com fotos, nota e chassi).

As etapas 2 e 3 terão desenho próprio. Esta etapa já é útil sozinha, para pedidos feitos no site
ou pelo MOVA.

## O que foi confirmado com a chave de Itajubá (08/12, só leituras)

- **Pedidos.** `GET /pedidos` traz os pedidos mais recentes da loja (30 em Itajubá, desde
  05/08). Não há filtro de data; o guia diz "até 100".
  - `GET /pedidos/{id}` traz os itens: `produto_id`, `produto_nome`, `quantidade`,
    `preco_unitario` (já com o desconto da loja) e `status` do item (`Separado`, `Pendente`,
    `Aguardando Reposicao`).
  - Status do pedido vistos: `Aguardando Pagamento`, `Aguardando Reposicao`, `Retirado`,
    `Entregue`, `Cancelado`.
  - O pedido traz também `tipo_entrega` (`retirada`/`correios`), `codigo_rastreio` e `criado_em`.
- **Garantias.** `GET /garantias` lista as garantias (45 em Itajubá).
  - Status vistos: `EM SEPARAÇÃO`, `Aguardando Reposição`, `Aguardando coleta`, `Entregue`,
    `Retirado`, `CANCELADA`, `Cancelado`.
  - `GET /garantias/{id}` traz os itens com `produto_id`, `produto_nome`, `quantidade`,
    `nota_fiscal` (da compra original), **`chassi`**, `descricao` e `status`.
- **Códigos de peça.** O `cProd` da NF da Torque Prime (que fatura para a fábrica) é o
  `produto_id` da API. A nota não traz o número do pedido.
- **Catálogo.** `GET /produtos/{id}` dá nome, categoria (o modelo da moto), preço de lista e foto.

## Objetivos

1. **Conexão por loja.**
   - A chave da API de cada loja fica no MOVA, cifrada, cadastrada junto do acesso à fábrica.
   - O MOVA lê pedidos e garantias da loja uma vez por dia e pelo botão "Atualizar".
2. **Tela "Chegadas da fábrica"**, por loja, com compras e garantias juntas. Três partes:
   - **A caminho:** pedido/garantia aberto. Mostra status da fábrica, peças, rastreio e dias desde
     o pedido. O atrasado fica destacado.
   - **Chegou, falta conferir:** a fábrica marcou `Retirado`/`Entregue`, e a loja ainda não
     conferiu.
   - **Pendências:** peça conferida a menos (faltou ou veio errada), item em reposição há muito
     tempo, e pedido que mudou na fábrica depois de conferido.
3. **Conferência na loja.** A pessoa abre o pedido ou garantia que chegou e informa, peça por
   peça, quantas chegaram.
   - **Só o que ela confere entra no estoque.**
   - O que faltar fica como pendência daquele pedido até chegar (nova conferência) ou alguém
     dar como resolvido, com motivo.
4. **Compra conferida** entra no **estoque de peças** da loja (`pecas_estoque_loja`), com o
   `preco_unitario` pago como custo.
5. **Garantia conferida** entra num **estoque de garantia** separado, por loja e sem custo.
   - Cada peça fica ligada ao chassi e, se houver, à garantia da moto no MOVA (`garantias`).
   - A baixa é o botão **"Peça colocada"** no cartão da garantia (tela Garantias).

## Fora desta etapa

- Fazer pedido e pagar pelo MOVA (etapa 2). Abrir garantia na fábrica pelo MOVA (etapa 3).
- Reclamar na fábrica a peça que faltou. A pendência fica no MOVA; a reclamação segue como hoje.
- Lançar pela NF da Torque Prime. A Entrada por XML continua para os outros fornecedores.
- Importar o catálogo inteiro da fábrica (6.020 peças).

**Fica para PRs seguintes desta mesma etapa**, depois da tela de Chegadas: trocar o robô do site
pela API nas telas que já leem a fábrica. São elas:

- Retirada de Peças (`pecas-fabrica`);
- peças pedidas que não chegaram (`pecas/pedidos-fabrica-action.ts`);
- alerta de pagamento por WhatsApp (`whatsapp/pedidos-fabrica.ts`);
- status da garantia (`garantias/actions.ts`).

Com as Chegadas pela API, essas telas leem a mesma fonte, e o login e a senha do site deixam de
ser necessários quando todas estiverem trocadas.

## O que não pode acontecer

- **Peça no estoque sem ninguém ter conferido.** O status da fábrica sozinho não lança nada.
- **Contar a mesma peça duas vezes**:
  - a mesma conferência gravada de novo;
  - a mesma compra entrando pela API e pela nota.
- **Pedido antigo aparecendo para conferir** quando a chave é cadastrada. Vocês já trataram
  esses pedidos à mão.
- **Peça de garantia** mexendo no custo, no financeiro ou na precificação, ou aparecendo em
  Venda de peças.
- **Chave em texto puro** no banco, no log, na tela ou no repo.
- **Uma Conta ou loja vendo pedido, garantia, peça ou chave de outra.**

## Restrições do repositório

- **Isolamento entre Contas** (CLAUDE.md; AGENTS.md "Multi-grupo e permissões"):
  - toda leitura e gravação leva a Conta;
  - a chave é dado da loja no banco, nunca env var global;
  - testes de banco com pedido forjado (Conta B tentando ler e gravar dado da Conta A).
- **Nada de CNPJ, nome ou e-mail de cliente escrito no código** (ver "Vínculo de peças").
- **O servidor não confia no navegador** (#891): toda action checa login e papel e grava campo a
  campo. A quantidade conferida vem da tela; loja, pedido, peça e autor saem do servidor.
- **Spec antes do código.** Toca estoque e migração e vira vários PRs: issue-mãe com `/to-spec`,
  depois `/to-tickets`. Responsável: Luis.
- **Tela nova só com protótipo aprovado pelo Luis**, no desktop e no celular. Vale para
  Chegadas, conferência, estoque de garantia e o botão no cartão.
- **Teste de banco** (`npm run test:db`) para todo fluxo que grava estoque.
- **Sem cor hardcoded.**
- **Erro da API não vai cru para a tela nem para o log.** A mensagem da API é feita para o
  operador, mas antes confira que ela não ecoa a chave.

## Abordagens consideradas

| | Como | Prós | Contras |
|---|---|---|---|
| **A. API da fábrica + conferência na loja (escolhida)** | A API diz o que foi pedido e o que a fábrica entregou; a loja confere e só o conferido entra | Controle real da chegada; loja certa pela chave; separa compra de garantia; custo com desconto; traz o chassi | Um passo a mais para a loja; não traz a NF |
| B. API da fábrica, lançando direto no "Entregue" | Igual, sem conferência | Menos trabalho | O controle continua sendo da fábrica. Recusada pelo Cesar ("Loja confere") |
| C. XML da Torque Prime | Lê as NF-e e lança | Documento fiscal | A loja não vem certa na nota; garantia vem com valor; notas faltando; sem chassi; não mostra o que está a caminho |

## Como funciona

### Chave por loja
- Coluna nova em `lojas` para a chave, cifrada como `fabrica_senha` (`src/lib/fabrica-senha.ts`,
  `src/lib/cripto.ts`). Ela é cadastrada onde hoje ficam o login e a senha da fábrica por loja
  (`docs/superpowers/specs/2026-08-05-fabrica-credenciais-por-loja-design.md`).
- A tela nunca mostra a chave de volta. Mostra só "cadastrada em DD/MM" e os 4 últimos caracteres.

### Leitura da fábrica (diária + botão)
- Mesmo laço por loja de `src/lib/fabrica-por-loja.ts`: uma loja por vez, e o erro de uma não
  derruba as outras. O cron pode ser o `/api/cron/pedidos-fabrica` (`vercel.json`) ou um novo.
- Para cada loja com chave:
  - pega `GET /pedidos` e `GET /garantias`;
  - pega o detalhe dos que estão abertos ou mudaram de status;
  - guarda no MOVA o pedido/garantia, os itens, o status e o rastreio.

  As telas leem desta cópia, não da API a cada acesso. O limite é de 300 chamadas por minuto;
  um 429 traz `Retry-After`.
- **Primeira leitura = linha de base** *(decisão do Claude)*. Na primeira leitura depois que a
  chave é cadastrada, o que já está `Retirado`/`Entregue`/`Cancelado` é gravado como "anterior
  à integração". Isso não aparece para conferir nem entra no estoque. O que ainda está aberto
  aparece em "A caminho" normalmente.
- **Mudança depois de conferido** *(decisão do Claude)*: pedido já conferido que aparece
  `Cancelado` ou com quantidade diferente vai para Pendências, como "mudou na fábrica depois de
  conferido". O MOVA não estorna sozinho.

### Conferência
- Botão **Conferir** em cada pedido/garantia de "Chegou, falta conferir". A pessoa vê as peças
  do pedido e preenche a quantidade que chegou em cada uma. Já vem preenchida com a quantidade
  pedida.
- **Item em reposição** *(decisão do Claude)*: item `Aguardando Reposicao`/`Pendente` num
  pedido entregue aparece para conferir com zero e fica como "a caminho". Quando virar
  `Separado` numa leitura seguinte, volta para "Chegou, falta conferir".
- Gravar a conferência faz tudo junto, numa transação:
  - entra no estoque (de peças ou de garantia) o que foi conferido;
  - registra quem conferiu e quando;
  - a diferença vira pendência.

  A mesma quantidade não entra duas vezes: o banco tem restrição por pedido + item + conferência.
- **Pendência:** some quando uma nova conferência completa o que faltou, ou quando alguém a dá
  como resolvida, com motivo (ex.: "fábrica estornou").
- **Atraso** *(decisão do Claude)*: destacar o que está aberto há mais de 7 dias, contados do
  `criado_em`. Se o prazo precisar variar por Conta, ele vira configuração do grupo.

### Vínculo de peças (código da fábrica → peça do catálogo)
- Reusa `pecas_vinculo_fornecedor` (`src/lib/entrada-pecas.ts`). O `produto_id` da API é o
  código, e é o mesmo `cProd` da nota, então o vínculo vale também na Entrada por XML.
- A chave do vínculo hoje é o CNPJ do fornecedor, e o da Torque Prime não pode ficar escrito no
  código. Quem constrói escolhe:
  - um identificador da fonte "fábrica pela API" que não seja CNPJ, afrouxando a coluna se
    preciso; ou
  - o CNPJ do faturador gravado como dado da Conta.
- **Na conferência de compra**, peça sem vínculo se liga ali mesmo: escolhe do catálogo ou cria
  uma nova, como na conferência da Entrada (`src/lib/conferencia-pecas.ts`). A tela mostra
  nome, categoria e foto da API para ajudar. Sem vínculo, a compra não grava.
- **Na conferência de garantia**, o vínculo é opcional, porque a peça não vai para venda.

### Estoque de peças (compra)
- Entra por `moverSaldo` (`src/lib/estoque-pecas-loja.ts`) na loja da chave, com o custo do
  `preco_unitario`, como a Entrada faz hoje.
- O histórico da peça mostra a origem: "Compra fábrica #34059, conferida por X". Reusar
  `notas_entrada` ou criar tabela própria é decisão de quem constrói, com o porquê no comentário
  da migração (regra "tabela também" do AGENTS.md).

### Estoque de garantia
- Separado do estoque de peças:
  - não soma em `pecas_estoque_loja`;
  - não aparece em Venda de peças nem no valor do estoque;
  - não tem custo.
- Cada unidade é uma linha. Guarda:
  - loja e Conta;
  - peça (vínculo, se houver) e o nome da API;
  - número da garantia na fábrica e chassi;
  - a garantia do MOVA ligada;
  - quando foi conferida e quando foi colocada, e por quem.
- **Fica na loja que conferiu**, onde a peça está fisicamente, mesmo que a garantia da moto
  esteja em outra loja da Conta. *(Proposta do Claude, a confirmar com o Cesar.)*
- **Ligação com a garantia do MOVA:** pelo chassi, com a garantia ativa daquela moto
  (`garantias.moto_id` → `motos.chassi`) na mesma Conta. O `numero_pedido_fabrica` igual ao
  número da garantia da fábrica confirma a ligação. Sem garantia ligada, a peça entra como "sem
  garantia ligada", e alguém liga depois.
- **Baixa:** botão **"Peça colocada"** no cartão da garantia
  (`src/app/(dashboard)/garantias/components/garantia-card.tsx`), uma vez por peça. Grava data e
  usuário, não apaga a linha e tem desfazer.
- **Tela do estoque de garantia** (por loja): peça, moto/chassi, cliente, garantia da fábrica e
  dias parada. Tem filtro para "sem garantia ligada".

### Contra a contagem dupla com a NF
*(Decisão do Claude)* Quando uma nota do faturador da fábrica é subida na Entrada e a loja já tem
a integração ligada, a conferência **avisa** que essas peças entram pelas Chegadas e sugere
"ignorar" nas linhas. Ela não bloqueia ("avise, não bloqueie"). O faturador é reconhecido por
dado da Conta, nunca por CNPJ escrito no código.

## Papéis *(proposta do Claude, a confirmar com o Cesar)*
- **Ver Chegadas e conferir:** `aux_adm`, `admin_geral` e `admin_socio`.
- **"Peça colocada":** `aux_adm` e `mecanico`.
- **Cadastrar a chave:** só quem hoje cadastra o login da fábrica.

## O que fica a critério de quem constrói
- Cron novo ou o mesmo `pedidos-fabrica`, e o horário.
- Nomes e formato das tabelas (cópia dos pedidos, conferências, pendências, estoque de garantia),
  depois de procurar reuso em `schema.ts`.
- Como a fonte "fábrica pela API" se identifica no vínculo sem CNPJ no código.
- Onde a tela fica no menu (`src/lib/navegacao.ts`, provavelmente em "Estoque & Fábrica").
- A quebra em PRs. Sugestão:
  1. chave por loja + cliente da API + leitura e cópia local;
  2. tela Chegadas + conferência de compra no estoque de peças;
  3. conferência de garantia + estoque de garantia + "Peça colocada";
  4. trocar o robô do site pela API nas telas antigas.

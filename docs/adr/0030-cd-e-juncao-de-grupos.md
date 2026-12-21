# 0030. CD que só recebe, monta e transfere motos, e junção no grupo que a Rede indicar

- **Status:** Aceita
- **Data da decisão:** 2026-12-11
- **Fontes:** decisões do Luis em 2026-12-11, registradas na spec #624 (perguntas 3 e 5,
  comentários de registro) e nos tickets #631 e #637; ADRs
  [0026](0026-grupo-com-varios-cnpjs-e-cd.md), [0027](0027-rede-grupo-loja-e-cnpj.md) e
  [0028](0028-open-finance-conta-a-conta-e-mensalidade-por-loja.md)
- **Revisa:** [0026](0026-grupo-com-varios-cnpjs-e-cd.md) (CD e junção de grupos)

## Contexto

O ADR-0026 decidiu que o CD é um espaço do grupo, sem CNPJ, em que o vendedor não reserva, não vende
e não pode ter o CD como loja no cadastro; mecânico e `aux_adm` podem. Para a junção, decidiu o
script, as conferências e o ensaio, mas não se o grupo junto é um grupo novo ou um dos grupos de
origem, nem o que acontece com os outros.

No código de hoje:

- a venda e o pedido de venda gravam a loja da moto (`src/app/(dashboard)/vendas/actions.ts`). A
  venda de uma moto do CD ficaria no CD, sem CNPJ para o contrato e fora da DRE, qualquer que fosse
  o papel de quem vendeu. A regra de vender na loja, com a exceção do Galpão Matriz, fica numa
  função só (`podeVenderMotoDaLoja`, `src/lib/acesso-registro.ts`);
- caixa, OS, peças e o cadastro da moto da garantia gravam a loja de quem lança, ou a que o sócio
  escolhe. No CD, a moto da garantia ficaria sem CNPJ de entrada: com 2 ou mais CNPJs no grupo, o
  banco recusa; com 1, um gatilho da 0227 dá a ela o CNPJ do grupo, sem avisar;
- só o módulo de grupos lê o tipo da loja (`lojas.tipo`): filtros, menus e lançamentos não
  distinguem o CD de uma loja;
- 60 chaves estrangeiras do schema apontam para o grupo, 13 delas com cascata. O log de ações aponta
  para o grupo sem cascata e mostra o nome atual dele. O grupo desativado sai do seletor
  (`src/lib/grupo.ts`), o grupo ativo guardado no cookie cai no grupo da loja do usuário, e as
  rotinas (cobrança e aviso de vencimento da mensalidade, Mercado Pago, avaliações, pedidos da
  fábrica) pulam o grupo desativado.

## Decisão

**CD: só moto, e a trava é do lugar, não do papel.**

- Ninguém reserva, vende nem pede venda de moto do CD, em nenhum papel, `admin_geral` incluído. Para
  vender, a moto vai antes para uma loja. A tela esconde Reservar e Vender, e o servidor recusa, na
  mesma função da regra do Galpão Matriz.
- No CD só se lança moto: entrada, montagem e transferência, das lojas e para as lojas. O CD também
  pode ser a loja de um usuário, e entra na folha e no calendário. O servidor recusa no CD, num
  ponto só, garantia (inclusive o cadastro da moto que chega para a garantia), OS, agendamento,
  cupom, caixa, despesa, conta a pagar e orçamento e venda de peças, com uma frase que manda usar
  uma loja. Vale para quem tem o CD como loja no cadastro e para o sócio que escolhe o CD.
- Qualquer papel pode ter o CD como loja no cadastro, a critério do `admin_socio` ou do
  `admin_rede`.
- O CD aparece, marcado como CD, só nas telas de estoque e de pessoas (a lista está no #631), e quem
  tem o CD como loja no cadastro vê no menu só essas telas. Os totais e as permissões do grupo
  continuam contando o CD.
- Continua do ADR-0026: o CD não tem CNPJ, quem cria é o `admin_geral`, e o `admin_rede` responde
  pelo grupo sem precisar de loja.

**Junção: um dos grupos de origem recebe os outros.**

- O grupo junto é um dos grupos de origem, o que a Rede indicar. Ele ganha nome novo e recebe as
  lojas, o CD, as motos e os lançamentos dos outros. As categorias de despesa e de caixa e os
  valores únicos (comissão vigente, metas) são os dele; as outras listas se somam, sem nome
  repetido.
- Os outros grupos de origem ficam desativados, sem apagar (*depois da junção validada, são
  apagados: ver o adendo de 2026-12-21*). O que neles é uma linha por grupo deixa
  de valer: a junção leva antes ao grupo junto o que precisa continuar.
- Continua do ADR-0026: script em transação, com conferências antes e depois, ensaiado na cópia
  local da produção, e sem volta.
- O mesmo roteiro vale para juntar um grupo que hoje está em outra Rede: ele passa antes para a Rede
  do grupo que recebe (#554).

## Por quê

- **Trava do lugar:** a venda grava a loja da moto. Com a trava só no vendedor, o sócio e o
  `admin_geral` venderiam moto do CD, e a venda ficaria sem CNPJ para o contrato e fora da DRE.
- **CD só com moto:** o CD não tem despesa nem entra na DRE (ADR-0028), e a moto que chega para a
  garantia precisa de um CNPJ de entrada, que o CD não tem. Dinheiro, garantia, OS e peças ficam nas
  lojas, que têm CNPJ e entram na DRE. Custo aceito: quem tem o CD como loja no cadastro não faz
  caixa nem garantia.
- **Qualquer papel no CD:** quem trabalha no CD é escolha da Rede. Com a venda e os lançamentos
  travados pelo lugar, o papel de quem está lá não abre caminho para vender.
- **O CD só nas telas de estoque e de pessoas:** nas de venda, cliente, oficina e dinheiro, ele
  nunca teria dado.
- **Um grupo de origem recebe:** as categorias e os valores únicos que a Rede escolheu já estão
  nele, e os dados dele não mudam de grupo. É o mesmo roteiro da junção com um grupo de outra Rede,
  em que um grupo que já existe recebe o outro. Custo aceito: o histórico antigo do grupo que recebe
  aparece com o nome novo, porque o log mostra o nome atual do grupo.
- **Desativar, e não apagar:** apagar o grupo esbarra no log de ações, que aponta para ele sem
  cascata, e levaria junto o que está nas tabelas com cascata. Desativado, o grupo sai do seletor e
  das rotinas, e o log continua com o nome dele. (*Vale até a junção ser validada: ver o adendo de
  2026-12-21.*)

## Alternativas descartadas

- **Só o vendedor fora do CD** (ADR-0026): o sócio e o `admin_geral` venderiam moto do CD.
- **Recusar no CD, além da venda, quem vende** (vendedor, cargo de base vendedor, papel extra): a
  trava do lugar já impede a venda, e quem trabalha no CD é escolha da Rede.
- **Garantia, OS, caixa ou peças no CD:** ver "Por quê".
- **Grupo novo para a junção:** todos os grupos viram origem, as categorias e os valores únicos
  teriam de ser refeitos nele, e mais dados mudam de grupo.
- **Apagar os grupos de origem:** ver "Por quê".

## Situação em 2026-12-16

- No #631, o servidor já recusa no CD a reserva, a venda, o pedido de venda e o pedido de aprovação
  da moto (com um gatilho da 0260 na venda, no pedido de venda e na reserva), e garantia (e o
  cadastro da moto que chega para ela), OS, agendamento, cupom, caixa, despesa, conta a pagar,
  demanda e o sinal dela, orçamento e venda de peças, a entrada de peças e o cadastro e a edição de
  peça, com `exigirLojaQueLanca`, depois de conferir a Conta (exceções: a entrada de peças recusa em
  `conferirLinhasPecas`, que devolve a frase na lista de erros da nota; a abertura da garantia, na
  trava da moto, `travarMotoNaLoja`). Dar baixa na demanda e desmarcar o sinal seguem possíveis no
  CD: é como se limpa o que a loja deixou antes de virar CD. O agendamento público do CD responde
  como loja que não existe, e a importação das garantias da fábrica pula a moto do CD e mostra o
  chassi dela.
- No #631, quem tem o CD como loja no cadastro e não é `admin_geral` nem `admin_socio` (o
  `admin_rede` chega como sócio) vê e abre só as telas da lista do CD (`ITENS_DO_CD`, em
  `src/lib/navegacao.ts`): Dashboard, Meus Documentos, Showroom, Entrada, Transferências, Compras,
  Montagens, Usuários, Folha, Calendário, Ações e Lojas, cada uma ainda pelo papel. A lista só tira:
  nem a liberação por pessoa nem o papel extra abrem tela de fora dela. A regra olha `lojas.tipo`,
  que `getUsuarioLogado` traz como `lojaTipo` na mesma consulta do usuário, sem ler a chave
  `grupo_varios_cnpjs`. O Novo lançamento do Caixa e as impressões do Relatório Fábrica, das
  Garantias e do recibo de venda de Peças seguem a mesma regra.
- No #631, a lista de lojas de filtro e seletor (`listarLojasDoGrupoAtivo`) deixa o CD de fora por
  padrão e devolve o `tipo` de cada loja; as telas em que ele aparece (Showroom, detalhe da moto,
  Entrada, Transferências, Compras, Dashboard, Montagens, Calendário, Usuários e Ações) pedem
  `comCd`. Total e permissão nunca saem dessa lista sem `comCd`: `listarLojaIdsDoGrupoAtivo` conta o CD
  sempre, o DRE pede a lista com `comCd`, e o DRE e o Financeiro seguem somando a despesa antiga de
  loja que virou CD. Metas, a entrada mínima da
  Precificação e o painel das Avaliações do Google não o listam. No portal da fábrica, o CD sem login
  não entra nos avisos de "sem login" e "sem leitura"; com login, segue lido. Quem escolhe a loja e
  tem o CD no cadastro não recebe o CD como loja inicial de Caixa, OS e Agenda. Na Entrada, o destino CD com peça a
  lançar mostra um aviso (o servidor já recusa).
- No #632, o `admin_geral` cria o CD na tela de Lojas, no grupo com a chave `grupo_varios_cnpjs`.
- Falta: o Showroom e o selo, no #631. A junção está no #637.
- Antes da junção, a contagem confere se o grupo do CD tem venda, reserva, caixa, despesa, OS,
  garantia ou peça, que o CD não aceita; o que houver é decidido com o Luis antes do ensaio.
- Fase 0 do #637: o que é uma linha por grupo e precisa continuar. O Mercado Pago, por exemplo, é um
  por grupo, e a conta dele só fica num grupo.

## Quando revisar

- Um CD precisar vender, atender cliente (garantia, OS) ou lançar dinheiro, ou ter CNPJ.
- Quem tem o CD como loja no cadastro precisar fazer caixa ou garantia.
- Uma Rede pedir para desfazer uma junção: os dados dos grupos de origem já estão no grupo junto, e,
  depois do adendo de 2026-12-21, os grupos de origem não existem mais; desfazer parte do backup.

## Adendo de 2026-12-21: grupos de origem apagados depois da junção validada

Decisão do Luis em 2026-12-21, depois de duas junções na produção (uma de 8 grupos, em 2026-12-17, e
uma de 4 grupos em duas Redes, em 2026-12-19). Com a junção validada pela Rede, os grupos de origem
desativados são apagados, por script em transação, com backup completo do banco antes e conferências
que desfazem tudo se uma contagem divergir:

- **Log de ações:** passa para o grupo junto. O "acesso do dia" que repetiria pessoa, grupo e dia no
  índice único sai: o que a pessoa já tem no grupo junto naquele dia e o repetido entre dois grupos
  de origem (fica o mais antigo). Custo aceito: o histórico do grupo de origem aparece com o nome do
  grupo junto, como já acontecia com o histórico antigo do grupo que recebe.
- **Contrato assinado:** o documento guarda o próprio texto (`html_snapshot`); `contrato_grupo_id`
  passa ao contrato da mesma categoria e versão no grupo junto, só se o texto for idêntico. Sem par
  idêntico, o script para.
- **Linha por grupo que deixou de valer** (preços e taxas do grupo, origens de venda sem venda,
  contratos sem documento, estado da sincronização do Open Finance, liberações revogadas): apagada.
  Categorias de despesa e de caixa e o CNPJ sem uso do grupo de origem caem em cascata.
- **Qualquer outra linha apontando para o grupo** (venda, documento sem par, usuário com o grupo no
  acesso, liberação viva): o script para, e o caso é decidido com o Luis.
- A Conta de origem que ficou vazia é apagada do mesmo jeito; o log dela passa para a Rede que
  recebeu.

Antes de validar a junção, segue valendo "Desativar, e não apagar". Desfazer uma junção depois disso
parte do backup.

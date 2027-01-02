# 0021. API de leitura entre Contas: só lojas MotoChefe marcadas pelo admin_geral

- **Status:** Aceita
- **Data da decisão:** 2026-11-27
- **Fontes:** issue #315 (spec e decisões do Luis de 27/11/2026); issue #316; issue #1106 (comprador nas
  vendas e na OS, decisões do Luis de 29/12/2026 e 02/01/2027); #892 (Painel Fábrica,
  `src/lib/painel-fabrica.ts`); ADRs [0017](0017-documento-da-plataforma-fora-das-tabelas-por-grupo.md),
  [0018](0018-conta-acima-do-grupo.md) e [0019](0019-admin-rede-acesso-entre-contas.md)
- **Revisa:** [0018](0018-conta-acima-do-grupo.md)

## Contexto

A MotoChefe Brasil acompanha a rede por um dashboard próprio. Do MOVA ela só enxerga o Painel
Fábrica (#892): estoque e vendas de moto, tela a tela, com a loja identificada pelo login do portal
da fábrica e uma lista de campos fixada para a fábrica. Vendas de peça, ordens de serviço, metas,
despesas e cadastro de vendedores e técnicos não saem. Para ter isso no dashboard, alguém exportava
à mão.

O ADR-0018 isola cada Conta: toda leitura filtra pela Conta de quem pede. A API lê várias Contas de
propósito, sem sessão e sem grupo ativo. Essa exceção precisa ficar escrita antes do código.

## Decisão

A API de leitura é uma exceção ao isolamento por Conta. Ela lê várias Contas sem sessão e sem grupo
ativo, e só devolve o que está listado abaixo.

- **Loja MotoChefe é marcação da loja.** É uma coluna própria da loja, desligada por padrão. Só o
  `admin_geral` liga e desliga, pela tela de marcação. O servidor confere o papel na gravação, e o
  cadastro comum de loja não grava o campo. Não se deriva do login do portal da fábrica, de nome,
  marca ou CNPJ. Nenhuma loja sai enquanto não for marcada. Desmarcar tira a loja de todas as
  respostas na hora, inclusive do histórico. Loja marcada e desativada continua no histórico,
  indicada como inativa.
- **A marcação vale pela loja de cada registro.** Venda, OS, meta, despesa e pessoa saem só quando a
  loja de cada um está marcada. Parâmetro de loja, grupo ou Conta no pedido não amplia o que sai.
  Contagem e paginação não contam registro de loja de fora.
- **Autorização por Conta.** Custo de compra, despesas e metas só saem de Conta autorizada pelo
  `admin_geral`. Loja marcada de Conta não autorizada sai com o custo nulo e sem linhas de despesa ou
  de meta; o resto da loja sai normal. A lista de Contas autorizadas mora no banco, nunca no código.
  A autorização nasce desligada para todas as Contas, inclusive pela migração, que não autoriza ninguém.
  O `admin_geral` liga pela tela de autorização (#321).
- **Lista fechada por conjunto.** Só estes campos saem. Campo novo no banco não sai sozinho.
  - **Lojas:** id, nome, cidade, endereço, CEP e ativa.
  - **Pessoas** (vendedores, auxiliares, mecânicos e sócios das lojas marcadas): id, nome, função,
    loja e ativo. Sem e-mail, documento, telefone ou dado de folha. A plataforma (`admin_geral`) fica de
    fora. Decidido pelo Luis em 28/11 (#324): o sócio (`admin_socio`) entra, e o `admin_geral` fica fora.
    Desenho do plano, sem decisão do Luis: o sócio entra pela Conta que tem loja marcada, e a loja dele sai nula.
  - **Entradas no estoque (#815):** `chassi`, loja atual (`id` e `nome`) e `dataEntrada`, em dia de Brasília
    ou `null` quando a permanência atual não puder ser comprovada. Só motos MotoChefe na caixa ou montadas,
    inclusive reservadas e aguardando aprovação. A chegada ou o aceite da transferência data a entrada na revisão
    atual da loja. Toda troca de loja cria uma revisão. A migração mantém os eventos antigos sem revisão, então
    o estoque existente pode retornar `null` até uma nova chegada ou um aceite comprovado.
  - **Vendas de moto:** só motos da marca MotoChefe (mesma regra de marca do Painel Fábrica). Data,
    número, loja, vendedor, modelo, cor, chassi, valor da moto, custo de compra (só Conta
    autorizada), CEP do cliente, número da NF de saída e `cliente`, o comprador da venda (#1106, ver
    "Revisão de 2027-01-02"). Sem forma de pagamento. Venda cancelada não
    sai: o MOVA apaga a venda ao cancelar, e a API não traz campo de cancelamento (decisão do Luis de
    27/11, #323).
  - **Vendas de peça:** uma linha por item, com data, número da venda, loja, vendedor, peça,
    quantidade, `valorUnitario` e valor (decisão do Luis de 30/11, #315). Também `totalCobrado` (o total
    cobrado da venda) e `temBonificacao` (se a venda teve bonificação): o Luis decidiu em 30/11 (#324) que a
    venda leva esses dois campos. Nos itens, os dois se repetem: desenho do plano. O `cliente` (#1106) é da venda e
    também se repete em cada item. Sem custo. Sem filtro de marca.
  - **Ordens de serviço:** só de moto MotoChefe (decisão do Cesar, 30/11/2026, issues #325 e #377): moto do estoque pela marca do modelo, moto de fora pela marca informada na OS, ambas pela regra de marca do Painel Fábrica; marca em branco não sai. Com id, número, total, status, datas de abertura e conclusão, loja,
    técnico, chassi (ou marca e modelo, quando a moto é de fora), itens (tipo peça ou mão de obra,
    descrição, quantidade, `valorUnitario` e valor) e `cliente`. Sem descrição, diagnóstico ou observações da OS,
    sem custo. O id, o número, o total e o `valorUnitario` do item entram por decisão do Luis de 30/11 (#315); o
    cliente e a descrição do item, pela "Revisão de 2027-01-02" (#1106).
  - **Metas:** loja, ano, mês e valor (só Conta autorizada). Um pedido cobre no máximo 12 meses
    (decisão do Luis de 30/11, #326).
  - **Saldo de fim de mês (#813).** Um fechamento por loja e mês encerrado em Brasília, com saldo
    total e saldos positivos por modelo quando o corte é comprovável. Um modelo ausente em
    fechamento comprovado tem saldo zero. Loja com fechamento comprovado e sem unidades tem saldo
    zero e lista vazia. Mês sem atestado fica indisponível, com saldo e modelos nulos. A captura
    dos fechamentos fica na #814. A marcação atual da loja vale também para os fechamentos antigos.
  - **Despesas:** soma por mês, loja, categoria, grupo do DRE e `cnpj` (na linha de loja, o CNPJ da loja, nulo no CD;
    na linha da empresa geral, o CNPJ do grupo quando ele tem um só, nulo com dois ou mais; sempre com pontuação;
    revisto pelo Luis em 14/12/2026, #635, ver "Revisão de 2026-12-14"; só Conta autorizada). Sem lançamento
    individual, descrição ou beneficiário. O nome da categoria sai como a Conta cadastrou. Um pedido
    cobre no máximo 12 meses (decisão do Luis de 30/11, #326).
  - Em todos, o id que sai é o identificador do MOVA de loja, de pessoa e de ordem de serviço (decisão do
    Luis de 30/11, #315, para a OS), só para ligar um conjunto ao outro. Fora da lista: forma de pagamento, custo de peça e
    qualquer outro campo.
- **Vendedor e técnico fora de Pessoas.** Nas vendas de moto e de peça, o `vendedor` sai nulo quando o
  vendedor não é pessoa que sai; na OS, o `tecnico` sai nulo pela mesma regra. A venda ou a OS continua
  na resposta. Decisão do Luis de 30/11 (#324 e #325).
- **Despesa "empresa geral"** (sem loja). Sai uma linha por grupo, com o CNPJ do grupo quando ele tem um só (nulo com
  dois ou mais), somada, e só de Conta autorizada, quando o grupo tem ao menos uma loja marcada (decisão do Luis
  de 30/11, #315; confirma o que foi feito na #326; o CNPJ foi revisto em 14/12/2026, #635). Efeito: a despesa geral
  do grupo aparece quando ele tem uma loja marcada.
- **Listas de valores de contrato (v1).** O `status` da OS (`aberta`, `oficina`, `em_andamento`,
  `finalizada`, `pendente_pagamento`, `concluida`, `cancelada`) e a `funcao` da pessoa (`vendedor`,
  `aux_adm`, `mecanico`, `admin_socio`) saem com os valores atuais. Essas listas são contrato da v1 e só
  mudam com aviso ao consumidor (decisão do Luis de 30/11, #315).
- **Chave de acesso é dado da plataforma**, sem grupo, em tabela própria, como no ADR-0017. Não fica
  a chave em claro: fica só o resumo dela, quem gerou, quando, quando foi revogada e até quando a
  anterior vale. A chave aparece uma única vez, na geração. O `admin_geral` gera, troca e revoga pela
  tela. Na troca, a chave antiga segue válida por um prazo curto (24 horas). Revogação vale na hora.
  Uma chave ativa por vez em produção. O ambiente de teste tem a sua, com dado sintético. Não há
  variável de ambiente nova para a chave.
- **Limite e registro de acesso.** Há limite de chamadas por minuto por chave, contado no banco. Cada
  chamada fica registrada em tabela própria da plataforma, inclusive a recusada. O registro é guardado
  por 12 meses. A rotina que hoje apaga só o `log_acoes` (`src/app/api/cron/log-acoes/route.ts`) será
  estendida no ticket #320 para apagar também o registro de acesso e as janelas antigas do contador
  do limite. Nesta fatia não tem tela. Falha ao registrar não derruba a resposta.
- **Erro sem vazamento.** Qualquer falha de chave recebe a mesma resposta de acesso negado, sem dado.
  Nenhuma mensagem diz se loja, venda ou Conta existe.
- **Fronteira num lugar só.** Um módulo puro decide quais lojas saem, quais Contas liberam custo,
  despesa e meta, e quais colunas cada conjunto devolve. Toda consulta passa por ele, com o filtro
  dentro da própria consulta. As rotas só conferem a chave, o limite e os parâmetros.
- **Ações sensíveis no log de ações:** marcar loja, autorizar Conta e gerar, trocar ou revogar chave.

## Por quê

- O dashboard da MotoChefe Brasil precisa de dado que a fábrica não vê hoje. Exportar à mão não escala
  e erra.
- A marcação é própria da loja, e não o `fabrica_email`. Esse campo é preenchido pelo formulário de
  loja, que qualquer admin com acesso à tela edita (`src/app/(dashboard)/admin/lojas/actions.ts`).
  Preenchê-lo numa loja que não é da fábrica passaria a exportar custo, despesa e CEP dela.
- Custo, margem, despesas e metas são dado de negócio de cada Conta. O acordo para sair é da Conta.
- Chave em tabela, e não em variável de ambiente: troca e revogação acontecem sem deploy, e cada
  chave tem dono e registro.
- Lista de campos num ponto só: um endpoint novo não esquece o filtro.

## Alternativas descartadas

- **Derivar a loja MotoChefe do `fabrica_email`:** ver "Por quê".
- **Chave em variável de ambiente:** troca pede deploy e não revoga uma chave só.
- **Chave cifrada, como a credencial do ADR-0010:** a chave não precisa voltar em claro. Guardar só o
  resumo basta e não cria uma segunda chave-mestra a proteger.
- **Registro na `log_acoes`:** o `usuario_id` é obrigatório e o tipo de ação tem check no banco. Acesso
  de chave não é usuário. Tabela própria, como no ADR-0017.
- **Limite pelo firewall da Vercel:** fica fora do banco e não conta por chave. Decidido: contador no
  banco, junto da chave.
- **Uma chave por loja ou por pessoa; escopo por endpoint:** vira sistema de permissão sem pedido.
  Fica para depois.
- **Aviso a cada venda (webhook), arquivo CSV ou planilha:** fora do escopo. A API é consulta sob
  demanda.
- **Autorização de Conta por aceite do admin da Conta (ADR-0018 original):** já substituída pelo 0019.
  Aqui quem libera é o `admin_geral`.

## Situação em 2026-11-30

Implementada na feature `feature/api-motochefe-315`: migração, chave, marcação, endpoints e telas dos
tickets #317 a #326. O PR #358 (feature para o `dev`) está aberto.

### Decisões do Luis de 30/11 (comentário na #315)

- `valorUnitario` (peça e itens da OS) e `id`, `numero` e `total` da OS entram na lista do que sai.
- Despesa da empresa geral: uma linha por grupo, com o CNPJ do grupo quando ele tem um só (revisto em 14/12/2026, #635).
- `status` da OS e `funcao` da pessoa saem com os valores atuais, que são contrato da v1.
- `/lojas` traz `proximaPagina: null`; os nomes das listas (`vendas`, `itens`, `ordens`) ficam como estão.
- O cursor de `/despesas` mantém o identificador que carrega hoje (decisão do Luis, comentário de 30/11 na #315,
  que substitui o item 5 do comentário anterior). A troca por outro valor foi avaliada e descartada: nenhuma
  alternativa mantinha a paginação sem repetir nem pular linha. Por desenho, o cursor só é devolvido a quem já
  tem a chave (esse ponto é do desenho, não é a razão citada pelo Luis).
- O campo de página do registro de acesso sai (já feito).

## Revisão de 2026-12-14: o `cnpj` da despesa (#635)

O grupo deixa de ter CNPJ e a loja passa a ter ([0027](0027-rede-grupo-loja-e-cnpj.md)). O `cnpj` de `/despesas` passa
a vir de `cnpjs_grupo`, não de `grupos.cnpj`. Decisão do Luis de 14/12/2026:

- **Linha de loja:** o CNPJ da loja. O CD, que não tem CNPJ, sai nulo.
- **Linha da empresa geral:** o CNPJ do grupo quando ele tem um só; nulo quando tem dois ou mais, porque a linha é do
  grupo todo e escolher um CNPJ diria que a despesa é dele.
- **Formato:** sempre com pontuação (`00.000.000/0000-00`).
- Antes (decisão do Luis de 28/11, #326): só a linha da empresa geral levava `cnpj`, como o cadastro do grupo tinha
  digitado, e a linha de loja saía nula.
- Mesmas colunas e mesmo tipo (`string | null`). Um campo de grupo na linha da empresa geral, para distinguir dois
  grupos de 2 CNPJs, fica fora por enquanto (assunto da junção de grupos, #637).

## Revisão de 2027-01-02: comprador nas vendas e na OS (#1106)

A MotoChefe Brasil pediu os dados do comprador nas vendas de moto, nas vendas de peça e nas ordens de serviço. O Luis
decidiu em 29/12/2026 que eles saem, sem outra aprovação: o MOVA é sistema homologado pela MotoChefe, e a franqueadora
exige esses dados. A origem e o formato são decisões de 02/01/2027.

`/vendas-moto`, `/vendas-peca` e `/ordens-servico` ganham o objeto `cliente`. É só acréscimo: nenhum campo que já saía
muda, e o `cepCliente` continua como era.

- **Campos:** `nome`, `tipoPessoa` (`fisica` ou `juridica`), `documento`, `email`, `telefone` e `endereco`
  (`logradouro`, `numero`, `complemento`, `bairro`, `cep`, `cidade` e `uf`). O que falta sai nulo, e `endereco` é
  sempre um objeto. O `cliente` é nulo quando não há nome, documento nem telefone.
- **Formato:** documento com pontuação, como o CNPJ da despesa (#635); com outro tamanho que 11 ou 14 dígitos, sai como
  gravado. Telefone e CEP só com dígitos. O tipo de pessoa é o gravado; sem ele, sai do tamanho do documento.
- **Venda de moto:** o comprador gravado na própria venda (`vendas.cliente_*`), não o cadastro. O cadastro é
  sobrescrito na venda seguinte do mesmo documento; a venda guarda o que saiu na NF.
- **Venda de peça e OS:** o cadastro ligado (`clientes`) vale inteiro. Sem ele, valem os campos soltos do registro
  (peça: nome, tipo e documento; OS: nome, telefone, documento e tipo do cliente de fora). Os dois não se misturam
  campo a campo. O cadastro só sai quando é da Conta da loja do registro, condição da própria consulta.
- **Item da OS:** ganha `descricao`, a gravada na OS (`os_itens.descricao`), não o nome do catálogo.
- **Continua fora:** representante da empresa, inscrição estadual e indicador de ICMS, sexo, id do cliente, placa,
  descrição, diagnóstico, observações e motivo de cancelamento da OS, forma de pagamento e custo de peça.
- **Fronteira de loja:** a mesma de antes. O comprador sai só com o registro de uma loja que sai.
- **Texto livre:** a descrição do item e os campos soltos são digitados na loja, e o que estiver escrito neles sai.

## O que muda em relação ao #892 e ao ADR-0018

- **#892 (Painel Fábrica):** a fábrica vê só data, número, loja, modelo, cor, chassi e valor da moto,
  e a loja é a do login do portal. O Painel Fábrica não muda nesta entrega: segue com essa regra. A
  API sai com outra lista de campos e outra marcação de loja. O comentário do topo de
  `src/lib/painel-fabrica.ts` descreve só o Painel e não vale para a API.
- **ADR-0018:** a regra "toda leitura filtra pela Conta" ganha esta exceção, limitada às lojas marcadas
  e às colunas listadas aqui. A regra de acesso entre Contas do ADR-0019 não muda.
- **ADR-0017:** chave e registro de acesso moram em tabelas da plataforma, sem `grupo_id`, como o
  contrato de adesão.

## Quando revisar

- O Painel Fábrica passar a usar a marcação de loja: a regra "loja MotoChefe" vira uma só.
- Pedido de chave por pessoa, por loja ou de escopo por endpoint.
- A segunda fatia (estoque de fim de mês e taxas de cartão) entrar.
- Uma Conta pedir para sair da API: a autorização é desligada e a decisão volta para revisão.

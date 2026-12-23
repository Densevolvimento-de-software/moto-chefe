# 0022. Liberação gradual por grupo, guardada no banco do MOVA

- **Status:** Aceita
- **Data da decisão:** 2026-11-30
- **Fontes:** issue #243 (decisões do Luis de 30/11/2026); plano de staging e CI, D14
  (`docs/seguranca/2026-10-01-plano-staging-ci.md`); ADRs
  [0012](0012-versionamento-semver-e-releases.md),
  [0017](0017-documento-da-plataforma-fora-das-tabelas-por-grupo.md) e
  [0018](0018-conta-acima-do-grupo.md); doc da Vercel lida em 30/11/2026
  ([Vercel Flags, preço](https://vercel.com/docs/flags/vercel-flags/limits-and-pricing),
  [Rolling Releases](https://vercel.com/docs/rolling-releases)); Martin Fowler,
  [Feature Toggles](https://martinfowler.com/articles/feature-toggles.html)
- **Revisa:** [0012](0012-versionamento-semver-e-releases.md) (quando a issue fecha e quando entram
  as Novidades da versão)

## Contexto

Toda release vale para todas as Contas de uma vez: o push na `main` publica 100%. Não há como mostrar
uma funcionalidade nova a poucos grupos antes dos outros. O plano de staging e CI deixou isso adiado
(D14), e o `CONTRIBUTING.md` recomenda integrar feature grande em partes, por um mecanismo que não
existia.

O que existe hoje são opções liga/desliga do cliente, cada uma numa coluna (quem pode forçar
conciliação, transferência entre grupos, marcação de loja MotoChefe). Elas são permanentes e de cada
grupo, Conta ou loja. Não são lançamento.

## Decisão

O MOVA ganha a **Liberação gradual** (termo no `CONTEXT.md`): funcionalidade nova que o `admin_geral`
liga primeiro para alguns grupos e depois para todos.

- **Por grupo, com três estados:** desligada, ligada para os grupos escolhidos, ligada para todos. Em
  "todos", grupo novo já nasce com ela. Loja, usuário e porcentagem ficam de fora.
- **O nome nasce no código, o estado mora no banco.** Cada liberação é uma chave numa lista fixa do
  código. Uma tabela da plataforma guarda o estado e os grupos escolhidos. Sem linha no banco, vale
  desligada. Chave no banco que não existe mais no código é ignorada.
- **Uma função só decide.** Menu, página e Server Action perguntam à mesma função. Desligada: o menu
  some, a rota responde "não encontrado" e a action recusa.
- **Memória curta.** O servidor guarda a lista por 30 segundos antes de reler o banco. Ligar e
  desligar valem em até esse tempo. Quem está com a tela aberta segue até a próxima ação, e aí o
  servidor recusa com uma frase clara.
- **Qual grupo vale.** Ação sobre um registro (venda, OS, peça) usa o grupo da loja do registro. Menu
  e tela sem registro usam o grupo ativo da sessão.
- **Só o `admin_geral` liga e desliga**, numa tela do `/admin`. "Ligada para todos" pede confirmação.
  Toda mudança vai para o log de ações.
- **Cada ambiente tem o seu estado.** A liberação nasce desligada em todo banco. Ligar no staging não
  liga na produção.
- **Ligar e desligar não pede release.** Criar uma liberação pede, porque ela vem com o código.
- **Fim de vida.** Ao ligar para todos, a funcionalidade entra nas Novidades da versão e abre-se uma
  issue de remoção, com prazo de duas releases. O PR de remoção tira a chave e as checagens. A linha
  que sobra no banco se apaga por botão na tela do admin, que só mostra chave que já saiu do código.
- **Fiscal fica de fora.** Emissão, CNPJ emissor, cancelamento e inutilização não vão atrás de
  Liberação gradual. Exceção só com decisão do Luis, caso a caso.
  Exceção decidida pelo Luis em 03/12/2026: `nf_ano_revisao` (texto da observação da NF de moto, #488, #490,
  #497). Para ela, o grupo que decide é o que emite a NF (`grupoEmissorDaVenda`, #552): o grupo de entrada da moto, quando a transferência entre grupos da Conta está ligada e esse grupo é da mesma Conta; senão, o da loja.
  Exceção decidida pelo Luis em 08/12/2026: grupo com vários CNPJs (ADR-0026), que muda de onde sai
  o CNPJ emissor sem mudar o CNPJ que emite cada moto.
  Exceção decidida pelo Luis em 15/12/2026: `nf_tributacao_editavel` (editar natureza, CFOP, NCM, CEST e origem só na NF de moto,
  #842, ADR-0031). O grupo que decide é o mesmo de `nf_ano_revisao`: o que emite a NF.
- **As opções permanentes do cliente ficam como estão.** Não migram para este mecanismo.

## Por quê

- **Por grupo, e não por sorteio:** o pedido é escolher quem vê primeiro. O Rolling Releases da Vercel
  sorteia por aparelho ("Vercel assigns this user to a random bucket that is stored in a cookie on the
  client") e não escolhe Conta, grupo nem loja. Duas pessoas da mesma loja veriam versões diferentes.
- **Banco do MOVA, e não Vercel Flags:** o serviço cobra por requisição que lê flag ("$0.03 per 1,000
  requests" no Pro), e a decisão do Luis foi cortar custo. No banco, o teste de banco e a cópia local
  da produção enxergam quem está ligado, e o log de ações registra quem mudou.
- **Estado no banco, e não no código:** ligar um grupo sem release é o pedido da #243. Fowler prefere
  configuração no código "if the nature of the feature flag allows it"; ligar para um conjunto
  escolhido, a qualquer hora, não permite. Escrever id de grupo no código também seria dado de cliente
  num repositório público.
- **Memória curta:** evita uma consulta por requisição. Os 30 segundos são uma escolha sem medição.
- **Botão para apagar a linha, e não migração:** as migrações rodam na produção antes do deploy. Uma
  migração que apagasse a linha na mesma release do PR de remoção desligaria a funcionalidade para
  todos enquanto o código antigo ainda estivesse no ar.
- **Fiscal de fora:** a NF de saída da moto sai pelo CNPJ que a comprou, não pelo da loja que vende.
  Uma liberação ligada num grupo e desligada no outro poderia dar duas regras para a mesma moto.

## Alternativas descartadas

- **Vercel Flags (serviço):** custo por requisição; a regra ficaria no painel da Vercel, fora do banco
  e dos testes.
- **Rolling Releases:** não escolhe grupo; todo push na `main` viraria liberação em estágios.
- **Flags SDK (biblioteca grátis da Vercel):** tabela, regra, tela e log seriam escritos de qualquer
  jeito. Sobraria uma dependência a mais. Dá para colocá-la atrás da função única depois.
- **Lista de grupos no código, ligar por PR:** abre mão do "sem release" e põe id de grupo no repo.
- **Serviço próprio de flags (Unleash):** servidor e banco a mais para manter e pagar, para um app,
  um banco e duas pessoas que ligam.
- **Uma coluna por liberação, como as opções do cliente:** cada liberação pediria migração para
  nascer e outra para sumir.

## Situação em 2026-11-30

Nada implementado. A primeira entrega é o mecanismo (tabela, função, tela, log, botão de apagar),
testado com uma liberação de teste. A tela do `admin_geral` precisa de protótipo aprovado pelo Luis
antes do código. A primeira funcionalidade real a usar o mecanismo ainda não foi escolhida.

## O que muda em relação ao ADR-0012 e ao plano de staging

- **ADR-0012:** a issue de uma funcionalidade em Liberação gradual não fecha quando o código sobe. Ela
  fica aberta até a liberação ser ligada para todos. As Novidades da versão só citam a funcionalidade
  nesse momento. Para o resto, a regra "fechada como completed = no ar" não muda.
- **Plano de staging e CI, D14:** deixa de estar adiado. A resposta é este ADR.
- **ADR-0017:** o estado das liberações é dado da plataforma, em tabela própria, sem ser opção de
  nenhum grupo.

## Quando revisar

- Uma funcionalidade pedir liberação por loja, por usuário ou por porcentagem.
- Uma mudança fiscal precisar de liberação gradual.
- O número de liberações vivas ao mesmo tempo passar do que a tela e a rotina de remoção aguentam.
- A consulta ou a memória curta aparecerem como custo ou como atraso que atrapalha.

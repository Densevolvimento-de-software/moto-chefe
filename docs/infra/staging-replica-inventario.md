# Réplica anonimizada no staging: inventário e plano

Estado (revisão de 08/12/2026, 2ª): o ensaio **fechou**. Simulação e execução real na cópia local: 498/498. A cópia
local está anonimizada. O staging (`mova-staging`) e a produção **não foram tocados**. O plano de aplicação (§5)
foi ensaiado num banco descartável local, com os mesmos comandos; não foi executado no staging.

Este arquivo não traz dado real. Nomes de tabela e coluna aparecem como estão no banco; valores, não.

Arquivos: `scripts/anonimizar-replica.ts` (runner, transação única), `scripts/lib/anonimizacao.ts`
(falsos determinísticos), `scripts/lib/anonimizacao-catalogo.ts` (regra por coluna, por caminho de JSON e listas de
mantidos), `scripts/lib/anonimizacao-lista.ts` (SQL de caminho com lista, `[*]`), `scripts/lib/copia-local.ts`
(trava da cópia local), `scripts/lib/alvo-banco.ts` (trava de alvo), `scripts/conferir-alvo.ts` (trava do staging,
CLI). Testes: `scripts/lib/*.test.ts`, na lista `test` do `package.json`. Cópia de origem: `prod-local/copiar-prod.py`.

## 1. Tamanho

- 156 tabelas base (129 em `public`, 27 em `auth`), 1 view, 1.619 colunas, ~209 mil linhas (209.168 em `public`).
- Regras por coluna: 273 (trocar 95, trocar se casa regex 2, texto livre 53, nulo 53, segredo apagado 27, valor fixo 25,
  deslocar valor 8, manter 8, PIX 1, senha de teste 1; contagem de 18/12/2026, do catálogo).
- Colunas jsonb: 16, com 80 caminhos (trocar 39, remover 28, texto 7, valor fixo 6). Destes, 8 são dentro de lista
  (`porNome` e `autorizacao` em cada item de pagamento).
- Sem regra: 1.350 colunas. Destas, 124 têm nome suspeito e foram revisadas (§4). As demais são ids, datas, enums e
  valores de negócio, mantidos por padrão.

## 2. Classes e ações

| Classe | O que tem | Ação |
|---|---|---|
| (a) pessoa física | nome, CPF, e-mail, celular, endereço de cliente, usuário e contador; PIX; data de nascimento | trocar por falso determinístico: mesmo valor, mesmo falso em todas as tabelas. CPF com dígito verificador válido; e-mail em `@exemplo.invalid`; CEP mantém os 5 primeiros dígitos; número de endereço trocado. CPF, CEP, telefone e IE com e sem máscara são o mesmo número: mesmo falso, máscara de cada original. CEP digitado no lugar da cidade (`clientes.cidade`, `vendas.cliente_cidade`): troca pelo falso de CEP; o nome da cidade fica |
| (a) texto livre | observação, motivo, correção, mensagem da SEFAZ ou da Nota Gateway | trocar por `[texto anonimizado]` |
| (b) segredo | senha de certificado e de loja (`adesoes_mova`), token e chave de integração (Bling, Mercado Pago, Kommo, Nota Gateway), hash de chave de API | apagar: `NULL`, ou `''` onde a coluna é `NOT NULL`. A integração fica desligada |
| (c) documento com dado embutido | JSON: payload da NF de saída (destinatário), `dados_venda`, `raw_data` de cartão, `identity_data`, `log_acoes.detalhe`, eventos de assinatura | trocar o caminho com o mesmo falso, remover o campo ou pôr texto fixo. Em lista (`pagamentos[*]`): tira a chave de cada item. `conciliadoManual.porNome` sai sempre (nome de quem concilia); `autorizacao` sai quando tem espaço (código de autorização não tem espaço; com espaço é texto livre) |
| (d) auth | `auth.users` (e-mail, senha), `auth.identities`, sessões, tokens, MFA, WebAuthn, fluxos OAuth, log de auditoria (e-mail e IP no payload) | `auth.users` e `identities`: e-mail falso, senha única (`SEED_SENHA`), `identity_data` trocado (o e-mail da identidade é coluna gerada dele). 24 tabelas esvaziadas: todas de `auth` exceto `users`, `identities` e `schema_migrations` (lista em `tabelasAuthEsvaziadas`). Os 16 usuários `@teste.meumova.com` do seed são recriados. Os `@teste.meumova.com` que já existem na produção ficam com o e-mail, e a senha vira a única |
| (e) storage | PDF, XML, holerite, comprovante, assinatura, certificado | não entra na cópia local, nem no staging (§5). Nenhum arquivo é copiado |

**Mantido por decisão (empresa e fiscal):** CNPJ, razão social, nome e endereço de grupo, loja, adesão e
fornecedor (pessoa jurídica, inclusive MEI), e emitente de NF. Nome de loja e razão social de vendedora em
`documentos_assinatura.dados_json` (`lojaNome`, `vendedoraRazaoSocial`). Cidade e UF do cliente (DIFAL e CFOP
dependem delas; o nome da cidade fica). Chave e número de NF-e, código de autorização de operadora. Identificador de
veículo (chassi, número de motor e de série, RENAVAM). Id de carta e de inutilização na Nota Gateway. Valor de empresa
que coincide com um CNPJ ou CEP de cliente não entra na varredura (§3).

**Deslocado, não trocado:** valores de folha e de comissão. O ruído muda a soma por usuário e não se liga a uma pessoa.

## 3. Resultado do ensaio (cópia local, revisão de 08/12/2026, 2ª)

- Simulação (`--simular`, desfaz no fim): **498 de 498** conferências. Execução real: **498 de 498**, COMMIT. Tempo
  do script inteiro na cópia local: ~13 s.
- Varredura de resíduos: 0 coluna acusada. Na 1ª revisão eram 19.
- Achados desta revisão, tratados como vazamento (regra nova, não está nas decisões de §6 e entra no conferir):
  - `vendas.pagamentos[].autorizacao` (e nas outras listas): 22 linhas com espaço, 21 valores; dois casam nome de
    usuário, despesa, beneficiário e lead. Regra: sai quando tem espaço.
  - `clientes.cidade`: 1 valor de 8 dígitos é o CEP de um cliente. Regra: troca pelo falso de CEP (`mapa_se`); o
    nome do município continua.
  - `pagamentos[].tipo` = `Não informado`: código de forma de pagamento (vocabulário), e o mesmo texto está em
    `vendas.cliente_nome` em 529 vendas. Entrou como nome original e acusava a lista. Agora é vocabulário (§6, item 2).
- Fora da varredura por decisão: vocabulário e catálogo (`COLUNAS_DE_VOCABULARIO`), cidade (`COLUNAS_DE_CIDADE`),
  nome de empresa em jsonb (`CAMINHOS_DE_EMPRESA_JSON`), forma de pagamento (`CAMINHOS_DE_VOCABULARIO_JSON`). Um original
  de nome igual a um desses valores não conta como nome. `kommo_leads.nome` continua anonimizado.
- Corrigido antes (1ª revisão): `vendas.forma_pagamento` com nome de cliente (527 linhas, pelo falso do nome); CEP,
  telefone e IE com e sem máscara (mesmo falso); CPF e telefone com máscara comparados pelos dígitos; colisão de
  falsos resolvida em lote.
- Conferências que passam (498): 0 valor igual ao original, por tipo, por caminho de JSON e no PIX (a referência é
  `tmp_mapa`, que some no fim); segredos apagados; texto e nulo sem valor real; caminhos removidos (inclusive dentro
  de lista: "removido: ... (com regex)" para `autorizacao`); soma de folha alterada nas colunas deslocadas; senha
  única em `auth`; chaves estrangeiras de `public`; contagem de cada tabela igual à de antes, somada aos 16 usuários
  de teste; tabelas de `auth` esvaziadas (0 linha na cópia atual).
- Regra pendente de migração: `cnpjs_grupo.email_contador` (a tabela só existe a partir da 0227; na cópia, não).
- Testes: `scripts/lib` 159 de 159 passam (inclui `anonimizacao-lista.test.ts`, que prova o SQL gerado; o efeito no
  banco é provado pelas conferências "removido" do ensaio). `npm run type-check`: sem erro.
- Dumps para o staging, gerados na cópia local, fora do repo: `/tmp/replica-anonimizada/public.dump` (9,6 MB, schema
  e dados de `public`, sem `public._copia_local_prod`) e `/tmp/replica-anonimizada/auth.dump` (35 KB, dados de
  `auth.users` e `auth.identities`: 239 linhas cada).
- Restauração ensaiada, na ordem do §5 passo 4, num banco descartável local (`replica_ensaio`, removido): exit 0 nos
  dois; contagem de 131 tabelas igual à da cópia (0 diferença); conteúdo de todas as 129 tabelas de `public` igual
  (md5 ordem-independente). Os comandos do §5 foram conferidos contra os arquivos gerados.
- Cópia local: anonimizada. Não rodar `copiar-prod.py` para conferir: a varredura não roda de novo sobre cópia
  anonimizada (o runner recusa). Dumps brutos da produção em `prod-local/dumps/` apagados depois da execução real.

## 4. Colunas sem regra

As 124 colunas com nome suspeito foram revisadas: dado de empresa, ids, chaves, timestamps, enums, nomes de
catálogo (cargo, categoria, serviço), números de documento, códigos fiscais. Nenhuma pessoa física.

Ao revisar, viraram regra:
- `notas_fiscais_saida`, `notas_fiscais_saida_cartas` e `notas_fiscais_saida_inutilizacoes`, coluna
  `motivo_status`: mensagem livre do sistema fiscal; virou texto. O status (enum) continua.
- `log_acoes.detalhe`, chave `para`: guarda o e-mail do contador em `notas_enviadas_contador`; agora
  só casa valor com `@`. Sem o filtro, texto comum nessa chave viraria e-mail falso.
- `log_acoes.detalhe`, chaves `motivoStatus` e `motivoAnterior`: texto.
- `auth.audit_log_entries`: apagada (e-mail e IP).
- Nesta revisão: `clientes.cidade` e `vendas.cliente_cidade` (CEP no lugar da cidade); `pagamentos[].conciliadoManual.porNome`
  (sai) e `pagamentos[].autorizacao` com espaço (sai).
- `despesas_open_finance.observacao` (0266, #761): nota digitada pelo operador na saída do banco, pode ter nome de
  pessoa; texto livre, como `contas_pagar.observacao`. Sem a regra ela iria como está para a réplica. O teste
  `anonimizacao-catalogo.test.ts` falha para toda coluna `observacao*` do schema sem regra.

Revisão desta etapa: `cnpjs_grupo.email_contador` segue `grupos.email_contador` (a 0227 copia um no outro).
Até a 0227 existir na cópia, a regra fica pendente e o runner avisa.

## 5. Plano de aplicação no staging (executado em 08/12/2026)

Só depois que o Luis der OK, com janela e aviso ao time.

Os comandos abaixo rodam deste worktree. O `.env.local` (staging) fica no checkout principal; use o caminho
absoluto e não copie o arquivo:

```
export ENV=/Users/luiscarlos/Development/work/moto-chefe/moto-chefe/.env.local
```

Travas: cada passo que escreve recusa outro alvo.
- `scripts/conferir-alvo.ts`: sai com erro se `DATABASE_URL` e `NEXT_PUBLIC_SUPABASE_URL` não forem o `mova-staging`.
  Não conecta no banco. Roda antes de cada passo no staging.
- `scripts/anonimizar-replica.ts --alvo copia-local`: recusa host diferente de `127.0.0.1:54322`, recusa URL com ref de
  projeto e exige a marca `public._copia_local_prod`.
- `scripts/migrate.ts --aplicar --exigir-staging`: recusa banco que não seja o ref do staging.

Passos:
0. Pausar o que escreve no staging: `gh workflow disable "Migrações"` (arquivo `migracoes.yml`); suspender qualquer
   job que rode `seed-staging` (esvazia `public`); Previews da Vercel (Preview aponta para o staging).

1. Dump de rollback do staging, só leitura, fora do repo:
   ```
   npx dotenv-cli -e "$ENV" -- node --import tsx scripts/conferir-alvo.ts
   export ROLLBACK=/tmp/replica-anonimizada/rollback-staging.dump
   npx dotenv-cli -e "$ENV" -- sh -c 'pg_dump --format=custom --no-owner -n public -n auth -f "$ROLLBACK" "$DATABASE_URL"'
   ```

2. Cópia crua da produção (só lê a produção; grava na cópia local). Recusa parar se o Supabase local não estiver em
   `127.0.0.1:54322` (antes do drop). Ao fim, grava a marca `public._copia_local_prod`. Deixa dumps brutos da produção
   em `prod-local/dumps/`: apagar no passo 3.
   ```
   python3 -I /Users/luiscarlos/Development/work/moto-chefe/prod-local/copiar-prod.py
   ```

3. Anonimizar a cópia local. Com todas as conferências ok no `--simular`, rodar sem ele (grava, num COMMIT).
   Depois, apagar os dumps brutos da produção e gerar os dumps de staging:
   ```
   export URL_COPIA=postgresql://postgres:postgres@127.0.0.1:54322/postgres
   DATABASE_URL="$URL_COPIA" npx dotenv-cli -e "$ENV" -- node --import tsx scripts/anonimizar-replica.ts --alvo copia-local --simular
   DATABASE_URL="$URL_COPIA" npx dotenv-cli -e "$ENV" -- node --import tsx scripts/anonimizar-replica.ts --alvo copia-local
   rm -f /Users/luiscarlos/Development/work/moto-chefe/prod-local/dumps/public.dump /Users/luiscarlos/Development/work/moto-chefe/prod-local/dumps/auth.dump
   rmdir /Users/luiscarlos/Development/work/moto-chefe/prod-local/dumps
   pg_dump --format=custom --no-owner --no-privileges -n public -T public._copia_local_prod -f /tmp/replica-anonimizada/public.dump "$URL_COPIA"
   pg_dump --format=custom --no-owner --no-privileges --data-only -t auth.users -t auth.identities -f /tmp/replica-anonimizada/auth.dump "$URL_COPIA"
   ```
   (`--no-privileges` nos dumps de staging: não levar GRANT dos papéis do Supabase; o rollback do passo 1 leva.)

4. Restaurar no staging. Antes de cada passo: `conferir-alvo`. O staging costuma estar **à frente** da produção
   (migrações da `dev`), então `pg_restore --clean` não serve: ele só apaga o que está no dump, e tabela nova do
   staging (ex.: `cnpjs_grupo`) prende as FKs. Como no `copiar-prod.py`, o `public` é recriado do zero. Antes,
   confira só lendo que nada fora do `public` depende dele (trigger em `auth.users`, extensão, view).
   ```
   npx dotenv-cli -e "$ENV" -- node --import tsx scripts/conferir-alvo.ts
   npx dotenv-cli -e "$ENV" -- sh -c 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c "drop schema if exists public cascade; create schema public; grant usage on schema public to postgres, anon, authenticated, service_role;"'
   npx dotenv-cli -e "$ENV" -- sh -c 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f /tmp/replica-anonimizada/truncar-auth.sql'
   npx dotenv-cli -e "$ENV" -- sh -c 'pg_restore --data-only --no-owner --no-privileges -d "$DATABASE_URL" /tmp/replica-anonimizada/auth.dump'
   npx dotenv-cli -e "$ENV" -- sh -c 'pg_restore --no-owner --no-privileges -d "$DATABASE_URL" /tmp/replica-anonimizada/public.dump'
   npx dotenv-cli -e "$ENV" -- sh -c 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -1 -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role;" -f src/lib/db/migrations/0187_login_sem_acesso_direto.sql'
   ```
   O único erro esperado do `pg_restore` do `public` é "schema public already exists". A 0187 roda de novo porque o
   `drop schema` apaga as revogações dela; a conferência no fim dela falha se `anon` ou `authenticated` tiver acesso.

5. Conferir e aplicar o que falta, com `--status` antes. Rodar a partir de um checkout da `origin/dev`:
   ```
   npx dotenv-cli -e "$ENV" -- node --import tsx scripts/conferir-alvo.ts
   npx dotenv-cli -e "$ENV" -- node --import tsx scripts/migrate.ts --status
   npx dotenv-cli -e "$ENV" -- node --import tsx scripts/migrate.ts --aplicar --exigir-staging
   ```
   Esperado: só a 0227 (`cnpjs_grupo`) pendente, que copia `grupos.email_contador` já anonimizado. Se aparecer outra
   migração, parar: pode ser de PR não mesclado (0224 a 0226 ainda não estão na `dev`).

6. Smoke: `npm run dev:staging` (recusa fora do staging) e entrar com um usuário `@teste.meumova.com`; listar vendas e
   estoque. NF de homologação só depois da Nota Gateway (abaixo).

7. `gh workflow enable "Migrações"`. Conferir que o próximo merge na `dev` roda no staging sem erro.

8. Só depois do smoke, apagar `/tmp/replica-anonimizada/public.dump`, `auth.dump`, `truncar-auth.sql` e o de rollback
   do disco. Antes, não.

Storage: nenhum arquivo é copiado. Os registros de holerite, comprovante, assinatura e nota continuam
apontando para objetos que não existem no staging (ver abaixo).

Rollback (com `conferir-alvo` antes):
```
npx dotenv-cli -e "$ENV" -- sh -c 'pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" /tmp/replica-anonimizada/rollback-staging.dump'
```
Não testado; tempo não medido.

**O que quebra, e como evitar:**
- Nota Gateway: a chave de produção não vai para o staging (token apagado, `notagateway_config` sem
  segredo). O grupo "Grupo Teste Sul", da homologação da #66, não existe na produção: a restauração o
  apaga. Refazer os passos 2 a 5 de "Nota Gateway em homologação" (`docs/infra/staging.md`) depois da
  réplica; o token vem da variável `NOTAGATEWAY_TOKEN`, não da réplica nem da tela. Configurações de grupo de produção com ambiente `Producao` são
  recusadas no staging pela trava de `src/lib/notagateway/ambiente.ts`.
- Certificados A1 (`certificados_digitais` e `adesoes_mova.cert_arquivo`): os arquivos ficam no Storage, que
  não entra na réplica. Não testado: se a `CERT_MASTER_KEY` do staging for diferente da de produção, os
  certificados copiados não abrem e a emissão de NF-e falha. O A1 não é copiado: o Luis envia pelo painel do CNPJ, em Notas Fiscais, no staging.
- Integrações (Bling, Mercado Pago, Kommo, Vercel): credencial apagada, integração desligada. Sincronismo
  não roda, e isso é o esperado.
- Login: e-mails reais trocados. Só entram os 16 usuários `@teste.meumova.com` do seed, com a senha de `SEED_SENHA`.
  Os `@teste.meumova.com` que já existem na produção ficam com o e-mail (1 na cópia). Os usuários que os e2e
  manuais usam (`socio.novo@`, `vendedor.novo@`, `socio.cobranca@`, `vendedor.cobranca@`) não são recriados (§6).
- Storage: registros de holerite, comprovante, assinatura e nota apontam para objetos que não existem no
  staging. Links quebrados.
- PIX e cartão: chaves falsas. A conciliação não bate com extrato real, e isso é esperado.
- Vendas sem cliente (`Não informado`, 529): o nome vira um falso, como as outras vendas. Não é vazamento; só muda o texto.
- Extensões: `vector` (pgvector) existe na produção, no schema `public`. Nenhuma coluna da cópia usa o tipo,
  e o repo não o chama. A migração `0123` registra que as funções de extensão ficam de fora porque a pgvector
  está instalada no `public` da produção. Não criada na cópia.
  `supabase_vault` existe e está vazio. `pg_cron` não está ativo: o agendamento de expiração de garantias
  em `src/lib/db/rpcs.sql` está comentado. No staging, garantias não expiram sozinhas.

## 6. Decisões e pendências

Decisões do Maestro (decisão do Luis, 08/12/2026), todas aplicadas:

1. Empresa mantida (CNPJ, CEP, razão social de grupo, loja, adesão, fornecedor e emitente, inclusive MEI): **resolvido**.
   Fora da varredura (`COLUNAS_DE_EMPRESA`).
2. Vocabulário x `kommo_leads.nome`: **resolvido**. Modelo, código e nome de produto, precificação, marca e categoria
   (`COLUNAS_DE_VOCABULARIO`) não contam como nome. `kommo_leads.nome` segue anonimizado. Extensão técnica, fora da
   lista do Maestro: a forma de pagamento (`pagamentos[].tipo`, `CAMINHOS_DE_VOCABULARIO_JSON`) também é vocabulário,
   porque `Não informado` está em `vendas.cliente_nome` (529 vendas) e acusava a lista. Efeito: esses 529 nomes viram
   falso, como antes (§5, "O que quebra").
3. `pagamentos[].conciliadoManual.porNome`: **resolvido por remoção** (a opção mais simples e segura), em
   `vendas`, `vendas_pecas`, `ordens_servico` e `documentos_assinatura`. O motor aceita lista (`[*]`), só com `remover`
   (`anonimizacao-lista.ts`, com teste de unidade). `porId` (id de usuário) e `pix` (só números) ficam.
4. `lojaNome` e `vendedoraRazaoSocial` (JSON de assinatura): **resolvido**, empresa, mantidos fora da varredura.
   `clientes.cidade` e `vendas.cliente_cidade`: nome do município mantido. Achado à parte: 1 valor de
   `clientes.cidade` é CEP de cliente; trocado pelo falso de CEP (`mapa_se`).
5. Nome de uma palavra fora da varredura: **aceito**.
6. `raw_data` de cartão (serial, id, bandeira) e `contratos_grupo.texto`: **mantidos**, como no catálogo.
7. Chassi, motor, série, RENAVAM, `id_externo` de cartas e inutilizações: **mantidos**. Tokens de assinatura e de
   contrato: id falso único e não nulo, como no catálogo.
8. Usuários dos e2e manuais (`socio.novo@`, `vendedor.novo@`, `socio.cobranca@`, `vendedor.cobranca@`): **não recriados**
   (o seed cria 16: `geral@` e cinco papéis em três grupos; a CI usa `geral@` e `aux.sul@`). Os `@teste.meumova.com` da
   produção ficam com o e-mail (`EMAIL_PRESERVADO`).
9. Ordem: produção (0223) → `migrate.ts --aplicar --exigir-staging`: **confirmado**. `--status` antes (§5, passo 5).
10. Host do pooler: **resolvido sem mudança de código**. Verificado por comparação (sem imprimir valor): o host do
    `.env.prod.local` é diferente do host do `.env.local`, e a porta e o usuário também. O host do staging é o do repo.
    Hoje o host já distingue. Se algum dia coincidir, a trava real é o ref no usuário (`ehBancoDoStaging`).
11. Storage: nenhum arquivo copiado. **Resolvido**; confirmação final do Luis pendente.
12. A1: não copiado; o Luis envia pela tela no staging. **Resolvido**.

Achados desta revisão, fora da lista (tratados como vazamento; conferir):
- A. `autorizacao` com espaço em `pagamentos` (4 listas): sai (§2, §3).
- B. CEP digitado em `clientes.cidade` (1 valor): troca pelo falso de CEP (§3).
- C. `Não informado`: vocabulário de forma de pagamento (item 2).

Pendências:
- Janela e responsável pela execução do §5 (Luis).
- Buckets de Storage: a produção tem 13 buckets e ~1,8 GB em ~10.155 objetos. Pelo repo: `holerites`, `comprovantes`,
  `assinaturas`, `adesoes`, `nfe-bling` e `notas-contador` são pessoais ou fiscais (proposta: não copiar).
  `logos-danfe` e `modelos` podem ser copiados. Os outros 8 buckets não aparecem no repo: não classificados,
  levantar no painel.
- Rollback (§5): não testado.
- Smoke do §5 passo 6 e o NF de homologação: depois da Nota Gateway.

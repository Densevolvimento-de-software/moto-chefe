# Acesso por loja responsável (admin_socio) e por grupo (admin_rede)

**Data:** 2026-12-08
**Status:** aprovada pelo Luis em 08/12/2026; F0 verificada (seção no fim). F1 parte 1 mesclada na `dev` (PR #618): gate em `podeAgirNaLoja` e `podeEditarVendaDaLoja`, chave `acesso_loja_responsavel`, entrada de peça no helper único; testes em `src/lib/acesso-loja-responsavel.db.test.ts`. Issue-mãe: #619 (milestone "Acesso por loja responsável"). Pendente: gravações da decisão 9 (cada uma com teste vermelho antes), F2, F3, F4.
**Chave de liberação:** `acesso_loja_responsavel` (substitui `entrada_pecas_loja_propria`, que ainda não foi publicada)
**Relacionado:** ADR-0018 (Conta acima do grupo), ADR-0019 (admin_rede, linha 20 atualizada em 07/12/2026), ADR-0022 (liberação gradual), `docs/superpowers/specs/2026-08-28-estoque-pecas-design.md`

## Problema

Hoje a regra de loja não distingue quem responde pela loja de quem responde pelo grupo:

- **Peça (entrada):** aux_adm de Maringá lançou peça na loja de Londrina (reproduzido: 4 unidades caíram na loja B). `entrada-pecas.ts` usava `podeAbrirRegistroDaLoja`, que é regra de grupo. Já há correção atrás da liberação, mas só para peça.
- **Ação em geral:** `podeAgirNaLoja` (`src/lib/acesso-registro.ts`, linhas 41-50) dá ao admin_socio a regra de grupo. São cerca de 21 chamadores, além de `podeEditarVendaDaLoja`, que também usa regra de grupo para admin_socio.
- **Tela de estoque:** `escolheLojaDoEstoque` (`src/app/(dashboard)/pecas/papeis.ts`, linhas 32-35) deixa admin_socio escolher qualquer loja do grupo. admin_rede não escolhe.
- **Moto (entrada):** `lojaDestinoDaEntrada` (`src/lib/entrada-motos.ts`, linhas 27-32) usa regra de grupo, então aux_adm consegue dar entrada de moto em outra loja do grupo.

## Regra pretendida (decisões do Luis, 07 e 08/12/2026)

Premissa: `usuarios.loja_id` é a loja que o admin_socio responde. Não verifiquei em produção quantos admin_socio têm `loja_id` nulo; a consulta só roda com ordem explícita.

| Papel | Lança ou age em | Ver registro (abrir) |
|---|---|---|
| admin_geral | qualquer loja (sem mudança) | qualquer (sem mudança) |
| admin_rede | qualquer loja do grupo que vê (responde pelo grupo) | igual hoje |
| admin_socio | só a loja em `usuarios.loja_id` (responde pela loja) | igual hoje (grupo) |
| aux_adm, vendedor e demais | própria loja (sem mudança nos chamadores de `podeAgirNaLoja`; nas gravações da decisão 9, passa a valer a própria loja, pois hoje a regra é de grupo) | igual hoje |

"Ver" não muda: a visibilidade por grupo do ADR-0018 continua. Muda só o que grava ou age.

## Liberação e grupos do César

- Chave `acesso_loja_responsavel`, decidida pelo grupo da loja (`liberadaParaLoja`), igual à de peça.
- Desligada para um grupo, nada muda para ele. Os grupos do César ficam desligados até OK explícito do Luis.
- Liberação "todos" fica fora desta fase. Começa por "escolhidos" (Maringá e Londrina).

## Aplicação

### Ponto único: `podeAgirNaLoja`

`podeAgirNaLoja` ganha o gate: liberada para a loja, aplica a regra da tabela; senão, a regra de hoje.

A regra especial de peça (`podeLancarPecasNaLoja` em `entrada-pecas.ts`) sai: a entrada de peça passa a usar `podeAgirNaLoja`.

### Chamadores

Classificação proposta. Cada arquivo é lido na Fase 0 para confirmar leitura ou escrita.

| Área | Arquivo:linha | Proposta |
|---|---|---|
| Caixa | `caixa/actions.ts:42` | escrita: regra nova |
| Peças, venda | `pecas/actions.ts:207` | escrita: regra nova |
| Peças, orçamento | `pecas/gravar-orcamento-pecas.ts:32` | escrita: regra nova |
| Agenda | `agenda/actions.ts:43` | escrita: regra nova |
| Demandas | `demandas/actions.ts:93, 135, 155` | escrita: regra nova |
| OS | `ordens-servico/actions.ts:104` | escrita: regra nova |
| Garantias | `garantias/buscar-veiculo-action.ts:66` | confirmar (busca) |
| Impressões (5) | `(print)/vendas/[id]/checklist-entrega` :19; `demandas/[id]/imprimir` :25; `reservas/[id]/imprimir` :26; `vendas/[id]/documento/[tipo]` :39; `ordens-servico/[id]/imprimir` :29 | leitura: passa para a regra de ver (`podeAbrirRegistroDaLoja`), mantém o que existe hoje |
| Helpers por id | `os-do-usuario.ts:27`; `agendamento-do-usuario.ts:35`; `venda-do-usuario.ts:86`; `moto-do-usuario.ts:68`; `lancamento-caixa-do-usuario.ts:31`; `queries/vendas.ts:257` | depende do chamador: separar leitura de escrita |
| Moto | `acesso-registro.ts:74` (`podeVenderMotoDaLoja`) | escrita: regra nova |
| Editar venda | `acesso-registro.ts` (`podeEditarVendaDaLoja`) | escrita: admin_socio passa à loja própria |

Chamadores indiretos, que usam os helpers acima: cerca de 12 arquivos (`pedido-venda`, `renave-da-moto`, `apagar-venda`, `notagateway/correcao`, `vendas/actions`, `vendas/nfe-propria-actions`, `vendas/assinatura-actions`, `ordens-servico/[id]/page`, `grupos-liberados-admin`, `dossie-do-usuario`). Cada um herda a regra do helper. A Fase 0 confirma.

### Tela de estoque

- `lojaDoEstoque` (`pecas/papeis.ts`) passa a receber a regra do papel e o resultado da liberação do grupo ativo (`liberadaNaSessao`).
- Regra nova: admin_geral e admin_rede escolhem qualquer loja do grupo. admin_socio e aux_adm ficam na própria loja.
- Chamadores: `pecas/page.tsx:58`, `pecas/actions.ts:56-57`, `pecas/gravar-orcamento-pecas.ts:27-31`.
- admin_rede passa a ter seletor de loja (hoje não tem).

### Moto: entrada (opção b, decidida)

Regra proposta: entrada de moto segue a loja própria, exceto no Galpão Matriz.

- **Galpão Matriz:** aux_adm de qualquer loja do grupo dá entrada de moto no Matriz. Demais: só na própria loja. admin_rede: qualquer loja do grupo (como em peça).
- **Identificação do Matriz:** `LOJA_GALPAO_MATRIZ_ID` (`src/lib/loja-galpao.ts`, linha 10) é um UUID fixo no código. Hoje ele só serve para reserva e venda de vendedor (`podeVendedorReservarForaDaLoja`). Ver decisão 2.
- **Pontos:** `entrada-motos.ts:27` (`lojaDestinoDaEntrada`), `entrada/actions.ts:61` e `:133`, e `entrada-nota.ts:36` (checagem de loja da nota inteira, motos e peças).
- **Gate:** mesma chave, pelo grupo da loja de destino.

## Testes

Prova de vermelho antes de cada correção. Banco (`test:db`), uma persona por caso, com a liberação ligada e desligada:

- aux_adm da loja A → loja B: recusado com a liberação ligada; aceito desligada (hoje).
- admin_socio da loja A → loja B: recusado ligada. Própria loja: aceito.
- admin_rede: loja B do grupo aceito. Loja de outra Conta recusada (isolamento).
- admin_geral: qualquer loja aceito.
- Moto no Matriz: aux_adm de outra loja aceito. Em loja não-Matriz recusado. admin_socio no Matriz recusado.
- Pelo menos um caso por fluxo de escrita da tabela.
- Regressão com a liberação desligada: resultado igual ao de hoje.

Navegador (`webapp-testing`): seletor da tela de estoque por persona e entrada de moto no Matriz, com a liberação ligada num grupo de teste.

## Fases

- **F0:** ler cada chamador da tabela e fechar leitura ou escrita. Sem código.
- **F1:** `podeAgirNaLoja` com o gate, chave nova, `podeEditarVendaDaLoja`, e testes de banco por fluxo. Entrada de peça passa a usar o helper único.
- **F2:** tela de estoque (`lojaDoEstoque` com gate), com testes unitários e de navegador.
- **F3:** entrada de moto, com a regra do Matriz e os testes.
- **F4:** navegador ponta a ponta com as personas nos grupos de teste. Adendo ao ADR se o Luis aprovar.

Cada PR cita `Refs #N`, com a issue da entrega ou #619 (issue-mãe). Issues das fases seguintes são criadas quando a spec for quebrada em tickets (`/to-tickets`).

## Fora de escopo

- Concessão de loja extra para aux_adm (função nova, com spec própria).
- Visibilidade (ver ou abrir registro): não muda.
- Catálogo Conta-wide (`pecas_catalogo`) e inativação compartilhada.
- Liberar os grupos do César.

## Decisões a confirmar

1. **Matriz, quem entra:** além do aux_adm, admin_rede sim e admin_socio não. Proposta.
2. **Matriz, identificação:** manter `LOJA_GALPAO_MATRIZ_ID` por ora, ou marcar a loja no banco (coluna em `lojas`, com migração)? Proposta: banco, na F3, porque UUID fixo no código contraria a regra de opção do cliente como dado do grupo.
3. **admin_socio sem `loja_id` em grupo liberado:** sem ação em nenhuma loja (fecha por padrão). Confirmar.
4. **Impressões:** passam para a regra de ver. Proposta.
5. **Editar venda por admin_socio:** passa a valer só na loja própria. Proposta, para ficar igual ao resto.
6. **Nome da chave:** `acesso_loja_responsavel` substitui `entrada_pecas_loja_propria`. A chave antiga não foi publicada, então não há estado no banco para migrar.
7. **Publicar como issue e no Project:** ação pública, precisa de OK.
8. **Leitura por tela (decisão B do Luis, 08/12/2026):** as telas de leitura da seção F0 mantêm hoje: admin_geral, admin_socio e admin_rede veem o grupo; os demais, só a própria loja. Implementação sugerida: a regra atual de `podeAgirNaLoja` vira helper de leitura, sem mudar; `podeAgirNaLoja` ganha o gate.
9. **Gravações fora de `podeAgirNaLoja` (decisão A, aprovada pelo Luis em 08/12/2026):** entram na regra de agir, fiscal incluído. Exceções: destino de transferência segue por grupo (`destinoDeTransferenciaPermitido`); quem responde transferência age na loja destino. **Pendente, OK explícito:** `cancelarVendaCompletaAction` (#404: sócio cancela no grupo) fica na regra atual até o Luis confirmar.
10. **Desligada = regra de hoje de cada caminho (08/12/2026).** Os 14 chamadores atuais de `podeAgirNaLoja` seguem a regra de agir de hoje quando desligada. As gravações da decisão 9 seguem a regra de grupo de hoje (`podeAbrirRegistroDaLoja`, `vendaDoUsuario` etc.) quando desligada. Assim, desligada não muda nada em nenhum caminho.

## F0 verificada (08/12/2026)

Leitura de cada chamador, sem código alterado. Corrige a classificação proposta da tabela "Chamadores" onde houver diferença.

**Escrita, regra nova:**
- `agenda/actions.ts:43`, `caixa/actions.ts:42`, `demandas/actions.ts:93, 135, 155`, `ordens-servico/actions.ts:104`, `pecas/actions.ts:207`, `pecas/gravar-orcamento-pecas.ts:32`
- `garantias/buscar-veiculo-action.ts:66`: é INSERT em `motos`, não busca.
- Helpers em escrita: `osDoUsuario` (verificarAcessoOS, atualizarStatusOS, excluirOS), `agendamentoDoUsuario`, `lancamentoCaixaDoUsuario` (aprovar, reprovar, excluir), `lojaDaMotoParaGravar`, `motoDoUsuario`, `vendaEmQueAge` (assinatura-actions: enviar, registrar, reenviar, cancelar, liberar NF sem contrato), `vendas/actions.ts:120` (buscarPrecoMinimoAction, pré-venda; segue a venda).

**Leitura, regra por tela (decisão 8):**
- Impressões: `demandas/[id]/imprimir:25`, `ordens-servico/[id]/imprimir:29`, `reservas/[id]/imprimir:26`, `vendas/[id]/checklist-entrega:19`, `vendas/[id]/documento/[tipo]:39`
- `ordens-servico/[id]/page.tsx:42` (detalhe da OS, via `osDoUsuario`)
- `caixa/actions.ts:101` (comprovante, via `lancamentoCaixaDoUsuario`)
- `queries/vendas.ts:257` (certificado da bateria)
- `vendas/assinatura-actions.ts:164` (listar documentos) e `:245` (verificar bloqueio de NF)
- `assinaturas/[id]/page.tsx:45` (dossiê, via `dossieDoUsuario`)

**Gravações que a spec não cobria (decisão 9, pendente).** Usam `podeAbrirRegistroDaLoja`, `vendaDoUsuario`, `pedidoDoUsuario` ou `vendaDoUsuarioParaNf`. Hoje o admin_socio age no grupo nelas:
- Venda: `efetivarVenda` (`vendas/actions.ts:222`), `cancelarPedido` (:190), `confirmarNFSaida` (:583), `criarRascunhoBlingAction` (:645), `atualizarRascunhoBlingAction` (:774), `emitirNFBling` (:862), `cancelarVendaCompletaAction` (:964, decisão #404: sócio cancela no grupo)
- Fiscal: `nfe-propria-actions.ts:209, 933`, `notagateway/correcao.ts:37`, `renave-da-moto.ts:98`. (`nfePropriaDisponivelAction`, `nfe-propria-actions.ts:1147`, é leitura: fica de fora.)
- Estoque, garantia, transferência, preço: `estoque/[id]/actions.ts:54, 150, 178, 276`, `preco-compra-moto.ts:33`, `garantias/actions.ts:288`, `transferencias/actions.ts:29`
- Entrada (F1/F3): `entrada-motos.ts:32`, `entrada-nota.ts:36`, `entrada-pecas.ts:59`

**admin_rede:** `usuarioDaRede` (`src/lib/grupos-liberados.ts`) troca o papel por `admin_socio` e guarda `papelReal`. A regra nova tem que ler `papelReal`. Pelo `papel`, o admin_rede fica preso à loja, e na persona de grupo liberado de outra Conta o `lojaId` vira null e bloqueia tudo. O tipo de `podeAgirNaLoja` ainda não tem `papelReal`.

**Fora da F0 (regra de Conta, não bloqueia):** `estoque/[id]/actions.ts:54, 150, 276` e `garantias/actions.ts:288` leem por id sem Conta no `where`; só o `podeAbrirRegistroDaLoja` protege. Corrigir junto com F1 ou F2.

**Spec errada:** `grupos-liberados-admin.ts` não chama helper nenhum; o match foi falso ("Liberados" contém "osDoUsuario").

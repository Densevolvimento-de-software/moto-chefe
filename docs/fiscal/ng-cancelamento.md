# Nota Gateway: cancelamento da NF-e

Resumo escrito à mão para decidir mudanças no pedido de cancelamento, na recusa da Nota Gateway e na marca `SolicitandoCancelamento`. Cite sempre a página oficial, não este arquivo.

- Página oficial do pedido: https://docs.notagateway.com.br/v2/reference/cancelar-nota-fiscal
  - `updatedAt` na consulta: `2026-11-26T22:17:46.000Z` (consultado em 11/12/2026). Para saber se o resumo está velho: `curl -sL "https://docs.notagateway.com.br/v2/reference/cancelar-nota-fiscal.md" | head -3`.
- Página oficial dos status: https://docs.notagateway.com.br/v2/docs/status-da-nota-fiscal (seção "Status referentes ao cancelamento da nota fiscal"; resumo em `docs/fiscal/ng-consulta-status.md`).

## Pedido

`DELETE /v2/empresas/{empresaId}/nf-e/{id}`, com `Authorization: Basic` (API Key) e `Accept: application/json`. A página descreve o `{id}` como "Identificador único da Nota Fiscal que deseja cancelar", e o cancelamento como "Cancela uma nota fiscal identificada pelo seu identificador único". O MOVA manda o `idExterno` da NF (`cancelarNfe`, `src/lib/notagateway/client.ts`).

O pedido não tem corpo nem campo de motivo: a especificação OpenAPI da página lista só `empresaId`, `Accept` e `id`. O motivo do MOVA fica só no nosso registro.

## Respostas documentadas

| Código | Corpo na página | O que a página diz |
|---|---|---|
| 200 | `{}` | Só o exemplo do corpo vazio; a página não diz o que o 200 significa além disso |
| 400 | `{ "Message": "The request is invalid." }` | Requisição inválida |
| 401 | lista com `codigo` `AUT002` | "Acesso negado. APIKey invalida..." |
| 403 | lista com `codigo` `AUT001` | "Acesso negado. APIKey invalida, por favor verifique se ela está correta." |
| 500 | texto `Erro interno do servidor` (`text/plain`) | Erro interno |

Fonte: a seção de respostas da especificação OpenAPI na própria página.

## Status que importam

Da página de status (https://docs.notagateway.com.br/v2/docs/status-da-nota-fiscal):

- `SolicitandoCancelamento`: "Nota fiscal sendo incluída na fila de cancelamento."
- `CancelamentoSolicitado`: "Nota fiscal incluída na fila de cancelamento."
- `EmProcessoDeCancelamento`: "Cancelamento solicitado e o Gateway está aguardando um retorno."
- `CanceladaAguardandoAtualizacaoPDF`: "Nota fiscal cancelada pela prefeitura e está na fila para atualização de seu PDF."
- `Cancelada` (aviso por webhook): "Nota fiscal cancelada e com PDF atualizado pronto para download."
- `CancelamentoNegado` (aviso por webhook): "O cancelamento da nota fiscal foi rejeitado."

Os avisos por webhook estão em `docs/fiscal/ng-webhook.md`. A marca `SolicitandoCancelamento` do MOVA, gravada antes do DELETE, é nossa; a página só descreve o status da NG.

## Páginas relacionadas

- XML do cancelamento: https://docs.notagateway.com.br/v2/reference/consultar-xml-de-cancelamento-1 (`GET /v2/empresas/{empresaId}/nf-e/{id}/xmlCancelamento`; a página diz "Consulta o xml de cancelamento da nota fiscal em questão"). Não lido em detalhe neste resumo.

## O que a doc NÃO diz

- Prazo para cancelar, cancelamento extemporâneo e pedido ao contador: a página não documenta prazo nem regra de cancelamento (mapa em `.claude/skills/nota-gateway-docs/references/mapa-paginas.md`). A regra de 24h e o caminho extemporâneo vêm da SEFAZ e do fluxo do MOVA, não desta página.
- O que o 200 significa: a página mostra só `{}`. Não diz se a NF já está cancelada ou se o pedido entrou na fila.
- O que a NG faz com um pedido enviado numa NF em status intermediário (`Enviando`, `SolicitandoCancelamento` etc.): a página não diz.
- Se o 500 significa que a NG cancelou ou não: a página diz só "Erro interno do servidor".
- Se o 400 traz o motivo da recusa: o exemplo é a mensagem genérica "The request is invalid.".

## Onde vive no MOVA

- `src/lib/notagateway/client.ts`: `cancelarNfe` (DELETE), `CancelamentoRecusado` (4xx) e a leitura do 5xx.
- `src/lib/notagateway/status.ts`: `cancelamentoConcluido`, `emCancelamento` e a marca `MARCA_DO_CANCELAMENTO`. Para saber se a nota está em andamento, use essas funções, não uma lista escrita à mão.
- `src/app/(dashboard)/vendas/nfe-propria-actions.ts`: `pedirCancelamento` (marca, DELETE, acompanhar e resposta), `cancelarNfePropriaAction` e `cancelarNfeExtemporaneaAction`.

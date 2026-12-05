# Nota Gateway: consulta da NF-e e status da nota

Resumo escrito à mão para decidir mudanças na consulta da NF de saída, no status que trava a venda e na tela que mostra a NF. Cite sempre a página oficial, não este arquivo.

- Página oficial da consulta: https://docs.notagateway.com.br/v2/reference/consultar-nota-fiscal-1
  - `updatedAt` na consulta: `2026-11-26T22:17:51.000Z` (consultado em 04/12/2026). Para saber se o resumo está velho: `curl -sL "https://docs.notagateway.com.br/v2/reference/consultar-nota-fiscal-1.md" | head -3`.
- Página oficial dos status: https://docs.notagateway.com.br/v2/docs/status-da-nota-fiscal
  - `updatedAt` na consulta: `2026-11-26T22:17:43.000Z` (consultado em 04/12/2026).

## Consulta

`GET /v2/empresas/{empresaId}/nf-e/{id}`, com o header `Accept` (obrigatório na página) e `Authorization` com a API Key. A página diz: "Recupera informações da Nota Fiscal pelo seu Identificador único (paramêtro {id})".

A resposta de `200` traz, entre outros campos, `status`, `motivoStatus`, `dataAutorizacao` e `linkDanfe` (schema da resposta na página).

## Status

A página lista 13 status, com o aviso de que "Seu sistema só é notificado (webhook) nos status mais importantes que estão marcados com _(wh)_". Os com `(wh)` são `Autorizada`, `Negada`, `Cancelada` e `CancelamentoNegado`.

- Autorização: `AguardandoAutorizacao`, `SolicitandoAutorizacao`, `AutorizacaoSolicitada`, `EmProcessoDeAutorizacao`, `AutorizadaAguardandoGeracaoPDF`, `Autorizada` (wh), `Negada` (wh).
- Cancelamento: `SolicitandoCancelamento`, `CancelamentoSolicitado`, `EmProcessoDeCancelamento`, `CanceladaAguardandoAtualizacaoPDF`, `Cancelada` (wh), `CancelamentoNegado` (wh).

A página diz que "os status são os mesmos independentemente do tipo de nota fiscal a ser emitida". Alguns são internos, e a página avisa que podem não fazer sentido para quem integra.

## O que a doc NÃO diz

- Quanto tempo um status intermediário pode durar antes de virar final. Não há prazo escrito na página.
- Quem pode consultar a NF e com que permissão. Isso é regra do MOVA (ADR-0024, #535).

## Onde isso vive no MOVA

- `src/lib/notagateway/status.ts`: a classificação é por exclusão. `STATUS_FINAIS` lista só os finais (`Negada`, `Denegada`, `Cancelada`, `Descartada`, `Autorizada`, `CancelamentoNegado`); qualquer outro status, inclusive um intermediário da API, segura a venda (#80). Os 13 nomes oficiais não estão escritos na lista, de propósito.
- `src/lib/notagateway/client.ts`: a chamada à consulta e o mapeamento de `linkDanfe`.
- `src/app/(dashboard)/vendas/nfe-propria-actions.ts`: `consultarNfePropriaAction` e `notasDaVendaAction`. Desde a #535, o vendedor passa só nas vendas da loja dele, com a permissão ligada e a função liberada (`exigirPapelEmissao`, `exigirVendaDoVendedor`).

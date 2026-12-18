# Nota Gateway: webhook (aviso da Nota Gateway)

Resumo escrito à mão para decidir mudanças no aviso. Cite sempre a página oficial, não este arquivo.

- Página oficial: https://docs.notagateway.com.br/v2/docs/webhook
- `updatedAt` da página na consulta: `2026-11-26T22:17:44.000Z` (consultado em 12/12/2026). Para saber se este resumo está velho: `curl -s https://docs.notagateway.com.br/v2/docs/webhook.md | head -3`.

## O que a página diz

- **Quando avisa**: "Seu sistema será notificado sempre que uma nota fiscal mudar para um dos status abaixo": `Autorizada`, `Negada`, `Cancelada` e `CancelamentoNegado`, no campo `nfeStatus`.
- **Como**: `POST` na URL cadastrada no painel (menu Webhooks, Novo webhook), em JSON ou XML.
- **Token**: opcional no cadastro; "O token de autenticação do webhook fica no cabeçalho da requisição, mais especificamente, no item \"x-token\"".
- **Reenvio**: "o Gateway tentará lhe enviar o webhook de notificação até receber o status \"HTTP 200\""; "Serão realizadas 15 tentativas com intervalos de tempo progressivos entre cada uma delas, totalizando, em média, 4 horas."
- **Corpo da NF-e** (exemplo da página): `tipo` (`"NF-e"`), `empresaId`, `nfeId`, `nfeStatus`, `nfeMotivoStatus` (só não nulo em `Negada` e `CancelamentoNegado`), `nfeNumero`, `nfeSerie`, `nfeChaveAcesso`, `nfeNumeroProtocolo` e links. O da NFC-e é igual, com `tipo: "NFC-e"`.

A página não diz: o tempo máximo que a NG espera a resposta, nem se avisa carta de correção ou inutilização. O aviso de NF-e não traz o ambiente.

## O que a doc NÃO diz

Cada item tem fonte escrita.

- **A inutilização também é avisada**, no mesmo link, com status `Autorizada` ou `Negada`, e cada pedido (número ou faixa) gera um aviso. Fonte: suporte da NG, [comentário na #58](https://github.com/Densevolvimento-de-software/moto-chefe/issues/58).
- **O aviso de inutilização tem o formato da consulta** `GET /v2/empresas/{empresaId}/nf-e/inutilizacao/{id}`: `id` (o id externo que o MOVA mandou), `ambienteEmissao`, `status`, `motivoStatus`, `serie`, `numeroInicial`, `numeroFinal`, `justificativa`, `protocoloAutorizacao`, datas. **Sem `tipo` e sem `empresaId`.** Fonte: a mesma resposta do suporte na #58.
- **Cadastro por conta**: um link recebe o retorno de todas as notas da conta; vários cadastros recebem a mesma notificação. Fonte: a mesma resposta do suporte na #58. O MOVA usa uma conta da NG só, para todos os grupos ([comentário na #58](https://github.com/Densevolvimento-de-software/moto-chefe/issues/58)).

## Como o MOVA usa

Decisões na [#58](https://github.com/Densevolvimento-de-software/moto-chefe/issues/58) ("Decisões do grilling") e na [#66](https://github.com/Densevolvimento-de-software/moto-chefe/issues/66):

- **O aviso é só gatilho.** A rota acha a inutilização pelo `id` (o `id_externo`, único na tabela) e consulta a NG com a credencial do CNPJ da linha, pela mesma função do clique "Consultar resultado". O que se grava vem da consulta, nunca do corpo; o CNPJ e o grupo saem da linha, nunca do corpo. Linha pendente sem CNPJ gravado não tem empresa na NG para consultar: 200 `ignorado: linha sem CNPJ gravado`, sem ir à NG, e segue pendente (#628).
- **Separação pelo formato**: corpo com `tipo` é de nota (hoje 200 e ignora; o log diz `ignorado: aviso com tipo`, separado de `ignorado: corpo desconhecido`, para a validação da release ver se o aviso de inutilização vier com `tipo`); sem `tipo` e com `id`, `numeroInicial` e `numeroFinal` é de inutilização. Os nomes `Autorizada`/`Negada` são iguais nos dois.
- **Respostas**: sem o token no servidor 503; `x-token` ausente ou errado 401; aviso de nota, corpo desconhecido, id não achado, ambiente do aviso diferente do da linha (ou ausente), linha já resolvida, CNPJ sem credencial no ambiente, ou linha pendente sem CNPJ gravado: 200 sem mudar nada; banco fora ou NG com erro na consulta (5xx, 4xx, rede, ou sem resposta em 15 s, o tempo limite da consulta, `TimeoutError`): 500 para a NG reenviar.
- **Consulta ainda pendente depois do aviso** (`Processando`, ou a NG não conhece o pedido, 400 com `NFe0001`, dentro do prazo do pedido): 500, para a NG reenviar. A página diz que o Gateway "tentará lhe enviar o webhook de notificação até receber o status \"HTTP 200\"" e que "Serão realizadas 15 tentativas com intervalos de tempo progressivos entre cada uma delas, totalizando, em média, 4 horas" (https://docs.notagateway.com.br/v2/docs/webhook). Depois das 15, resolve o clique "Consultar resultado" ou a rotina do #67. Decisão do Luis no [#66](https://github.com/Densevolvimento-de-software/moto-chefe/issues/66).
- **"Não conhece o pedido" depois do prazo** (a consulta responde 400 com `NFe0001`; ver `ng-inutilizar-numeracao.md`): segue a regra do clique (D3, #66). Grava negada com "O pedido não chegou à Nota Gateway. Peça a inutilização de novo." e responde 200. Com o 500 acima, um "não conhece" que dure além do prazo chega a esse caminho num reenvio.
- **Clique e aviso juntos**: a gravação só muda a linha ainda pendente; a resposta que chega depois não desfaz o resultado já gravado.
- **Cadastro em JSON, nunca XML.** A NG deixa escolher JSON ou XML; a rota só lê JSON. Cadastrado em XML, todo aviso vira 200 `ignorado: corpo desconhecido`, a NG para de reenviar e nada se resolve pelo aviso.
- **Token**: `NOTAGATEWAY_WEBHOOK_TOKEN`, só no ambiente Production da Vercel, gerado à parte (nunca a API Key). Exceção ao ADR-0010, anotada na "Situação" dele.
- O link recebe avisos de todas as Contas e também do staging e da cópia local (mesma conta da NG): por isso nada do corpo vale como fonte.

## Onde isso vive no MOVA

- `src/app/api/webhooks/notagateway/route.ts`: a rota, fina.
- `src/lib/notagateway/aviso-webhook.ts`: `receberAvisoDaNg`, a ordem das respostas e a linha de console (sem corpo, id, token nem `empresaId`).
- `src/lib/notagateway/aviso.ts`: regras puras (`avisoDeInutilizacao`, `decidirAviso`).
- `src/lib/notagateway/inutilizar.ts`: `inutilizacaoPeloIdExterno` e `consultarResultadoDaLinha`, a consulta que o clique também usa.
- `src/lib/tempo-constante.ts`: a comparação do `x-token`.

# Nota Gateway: inutilizar numeração de NF-e

Resumo escrito à mão para decidir mudanças na inutilização. Cite sempre a página oficial, não este arquivo.

- Página oficial: https://docs.notagateway.com.br/v2/reference/inutilizar-numeracao
- `updatedAt` da página na consulta: `2026-11-26T22:18:08.000Z` (consultado em 12/12/2026). Para saber se este resumo está velho: `curl -s https://docs.notagateway.com.br/v2/reference/inutilizar-numeracao.md | head -3`.

## Pedido

`POST /v2/empresas/{empresaId}/nf-e/inutilizacao`, autenticação `Authorization: Basic` com a API Key.

Corpo (exemplo da página):

```json
{
  "id": "inut-001",
  "ambienteEmissao": "Homologacao",
  "serie": "1",
  "numeroInicial": 16,
  "numeroFinal": 24,
  "justificativa": "Quebra na sequência da numeração"
}
```

Respostas documentadas: `200` com corpo vazio; `400` (`GW002`, payload que não foi interpretado); `401` (`AUT002`) e `403` (`AUT001`), API Key inválida.

## Faixa (#655)

O pedido da NG já aceita `numeroInicial` e `numeroFinal` (exemplo da [página oficial](https://docs.notagateway.com.br/v2/reference/inutilizar-numeracao): `16` a `24`). O MOVA pede **uma faixa contínua por vez**, sem nota de origem (`nota_id` nulo em `notas_fiscais_saida_inutilizacoes`); duas lacunas são dois pedidos. A faixa sai do CNPJ único do grupo: com dois CNPJs o pedido recusa, até a tela escolher o CNPJ (#628).

| Regra | Fonte oficial e trecho |
|---|---|
| Faixa crescente | [MOC NF-e v7](https://www.confaz.fazenda.gov.br/legislacao/arquivo-manuais/moc7-visao-geral.pdf), regra I03: "Número da Faixa Inicial maior do que o número Final" (rejeição 224: "A faixa inicial é maior que a faixa final"). |
| No máximo 10.000 números por pedido | Mesmo MOC, regra I04: "Quantidade máxima de numeração a inutilizar ultrapassa o limite (10.000 números)" (rejeição 201). O banco repete o limite num CHECK. |
| AC, BA e SP não têm o pedido | [Ajuste SINIEF 40/2026](https://app1.sefaz.mt.gov.br/Sistema/legislacao/legislacaotribut.nsf/173e6c0d2202fdcb03258b1700659f1e/b54277fb985485c203258e720071bd8c): acrescenta à cláusula décima quarta do Ajuste SINIEF 07/05 o "§ 6º O Pedido de Inutilização de Número da NF-e previsto no caput não se aplica aos Estados do Acre, Bahia e São Paulo". Cláusula terceira: efeitos "a partir do primeiro dia do segundo mês subsequente ao da publicação" (DOU de 14/09/2026, logo 01/11/2026). A UF vem de Consultar Empresa, nunca da tela. |
| Série do ambiente | [Consultar Empresa](https://docs.notagateway.com.br/v2/reference/consultar-empresa) (`updatedAt` `2026-11-26T22:17:48.000Z`): `emissaoNFeProduto.ambienteProducao.serieNFe` e `ambienteHomologacao.serieNFe`, "Número da série para emissão de NF-e". O MOVA usa a do ambiente da credencial, sem seletor. |

O que não é documentado e vale por decisão do Luis (#655): faixa repetida ou sobreposta a outro pedido ou nota do MOVA não bloqueia (a tela avisa); emissão feita fora do MOVA não é consultável; o 200 do POST segue sem resultado, que chega pela consulta. O duplo clique cai no `id_externo` (hash de CNPJ e chave da tentativa). Hoje o AC/BA/SP só barra a faixa; o pedido por nota segue em [#659](https://github.com/Meu-mova/moto-chefe/issues/659).

## Consulta e XML

| O quê | Página | Caminho |
|---|---|---|
| Consultar a inutilização | https://docs.notagateway.com.br/v2/reference/consulta-inutiliza%C3%A7%C3%A3o-de-n%C3%BAmero-da-nota-fiscal | `GET /v2/empresas/{empresaId}/nf-e/inutilizacao/{id}` |
| XML da inutilização | https://docs.notagateway.com.br/v2/reference/consultar-xml-de-inutiliza%C3%A7%C3%A3o-1 | `GET /v2/empresas/{empresaId}/nf-e/inutilizacao/{id}/xml` (`retInutNFe`; `cStat` 102 = inutilização homologada) |

A página da consulta (`updatedAt` `2026-11-26T22:17:50.000Z`, consultado em 18/12/2026) não documenta os campos da resposta (o exemplo do 200 é `{}`) e lista só as respostas 200, 400 (exemplo `{"Message": "The request is invalid."}`), 401, 403 e 500: não lista 404 nem o código `NFe0001` (a resposta para id desconhecido está em "O que a doc NÃO diz").

## Status

A página [Status da nota fiscal](https://docs.notagateway.com.br/v2/docs/status-da-nota-fiscal) (`updatedAt` `2026-07-13T15:59:22.000Z`) lista os status da **nota**, não os da inutilização. Os que importam aqui:

- `Negada`: "A nota fiscal foi rejeitada pelo órgão."
- `Autorizada`: "Nota fiscal autorizada e com PDF pronto para download."

A página não diz o que cada status significa para a inutilização, nem lista os status da inutilização: estão na seção abaixo.

## O que a doc NÃO diz

Cada item tem fonte escrita. Doc e item divergem? Vale o que foi testado; na dúvida, pergunte (skill `nota-gateway-docs`).

- **Resultado assíncrono**: o 200 do POST só confirma que o pedido foi criado; o resultado vem pela consulta ou pelo webhook. Fonte: suporte da NG, registrado na [#504](https://github.com/Meu-mova/moto-chefe/issues/504) ("Como a Nota Gateway funciona (respostas do suporte)"). A #504 chamou o aviso de `InutilizacaoNumeracaoNFe` sem dizer onde esse nome aparece; a resposta de 17/11/2026 (item abaixo) descreve o corpo sem `tipo`, e é ela que o MOVA segue. Dúvida aberta até a validação da release: se o aviso real vier com `tipo`, o MOVA responde 200 sem consultar e o log diz `ignorado: aviso com tipo`.
- **O aviso do resultado chega no mesmo link de webhook das notas**, no formato da consulta (`id`, `ambienteEmissao`, `status` `Autorizada` ou `Negada`, `motivoStatus`, `protocoloAutorizacao`...), sem `tipo` nem `empresaId`, um aviso por pedido. O cadastro do webhook é por conta da NG: um link recebe os avisos de todas as empresas da conta (o MOVA tem uma conta só, para todos os grupos). Fonte: suporte da NG, [comentário na #58](https://github.com/Densevolvimento-de-software/moto-chefe/issues/58) (17/11/2026). Como o MOVA trata: `ng-webhook.md`.
- **Justificativa de 15 a 255 caracteres, só ASCII básico (sem acento).** Fonte: suporte da NG, na [#504](https://github.com/Meu-mova/moto-chefe/issues/504).
- **A NG soma +1 na numeração a cada envio de nota, mesmo com erro, e não há API para listar números usados.** O número a inutilizar sai do histórico do MOVA (`notas_fiscais_saida`). Fonte: suporte da NG, na [#504](https://github.com/Meu-mova/moto-chefe/issues/504).
- **Inutilização que a NG não conhece**: a Consultar responde **400** com `[{ "codigo": "NFe0001", "mensagem": "A Nota fiscal não foi encontrada. Por favor, verifique se o id foi informado corretamente" }]`, não 404, igual à carta de correção (`ng-carta-correcao.md`). A mensagem fala em "Nota fiscal", mas vale para o id da inutilização. Fonte: suporte da NG, 17/12/2026, resposta testada no Postman com id que não existe (#833). `consultarInutilizacaoNaNg` reconhece o "não existe" pelo mesmo helper da carta e da NF (`naoEncontradaNaNg`, `client.ts`) e devolve nulo: dentro do prazo a linha segue pendente e, vencido o prazo, grava negada "O pedido não chegou à Nota Gateway" (D3, #66). Um 404 sem `NFe0001`, ou o `NFe0001` com outro status, é erro e a linha segue pendente: a doc não lista 404 e, para o MOVA, "a NG não conhece o pedido" libera o número. Antes da #833 o MOVA tomava o 404 por "não existe" e a resposta real virava erro, então a pendente que a NG nunca recebeu ficava pendente para sempre.
- **Nomes do status**: o suporte informou `InutilizacaoAutorizada` (com `protocoloAutorizacao`) e `InutilizacaoNegada` (motivo em `motivoStatus`), mas a consulta em homologação devolveu `Autorizada` e `Negada`. O MOVA aceita os dois nomes. Fonte: [comentário na #504](https://github.com/Meu-mova/moto-chefe/issues/504#issuecomment-6503150925) e [PR #507](https://github.com/Meu-mova/moto-chefe/pull/507).
- **Só o número de nota `Negada` que não vai ser reenviada se inutiliza**: a nota rejeitada deixa o número gasto e sem nota; a que ainda vai ser corrigida e reenviada não se inutiliza, porque o reenvio com o mesmo `id` mantém o número. Fonte: [#504](https://github.com/Meu-mova/moto-chefe/issues/504) ("O que é") e suporte da NG no [comentário na #504](https://github.com/Meu-mova/moto-chefe/issues/504#issuecomment-6502646869); no código, `elegivelParaInutilizar` recusa o que não for `Negada`.
- **Número de nota `Autorizada` ou `Cancelada` não se inutiliza**: a SEFAZ recusa número já usado. Fonte: teste em homologação, no [comentário na #504](https://github.com/Meu-mova/moto-chefe/issues/504#issuecomment-6503150925); no código, `elegivelParaInutilizar` (`src/lib/notagateway/inutilizacao.ts`) só aceita `Negada`, e recusa as duas. Desde a #597, `numeroLivre` (`status.ts`) diz se OUTRA nota do mesmo CNPJ ainda ocupa o número: só a recusada não denegada e a descartada deixam o número livre; o MOVA recusa antes de enviar, em vez de esperar a rejeição 241.
- **Faixa já usada é recusada** (código 241 no teste em homologação). Fonte: o mesmo [comentário na #504](https://github.com/Meu-mova/moto-chefe/issues/504#issuecomment-6503150925).
- **Na produção é irreversível**; homologação funciona igual. Fonte: suporte da NG, na [#504](https://github.com/Meu-mova/moto-chefe/issues/504).
- **Nota denegada não se inutiliza**: "Quando uma nota é denegada, seu número não pode ser mais utilizado, cancelado ou inutilizado, pois o registro dessa nota já está na SEFAZ." Fonte: [KB da NG, rejeição 301](https://atendimento.notagateway.com.br/kb/pt-br/article/227470/rejeicao-ao-emitir-sefaz-301-uso-denegado-irregularidade-fiscal-).

- **Número usado e número inutilizado valem por CNPJ emitente e série, não pelo grupo.** Fonte: MOC NF-e 7.0, Anexo I (Leiaute e Regras de Validação), p. 134: regras 2B08-10 (rejeição 539) e 2B08-20, "Acesso BD NFE (Chave: Modelo, UF, CNPJ/CPF Emitente, Série, Número)"; p. 135: regra 3B08-100 (rejeição 206), "Acesso BD de Inutilização (Chave: Modelo, UF, CNPJ/CPF, Série, Número)". Por isso o número 16 de um CNPJ não ocupa o número 16 de outro CNPJ do mesmo grupo. A página da NG não diz isso. Cópia local do PDF fora do repo.

## Onde isso vive no MOVA

- `src/lib/notagateway/client.ts`: `pedirInutilizacao` (POST; 5xx vira `NotaGatewayIndisponivel`, só com o status) e `consultarInutilizacaoNaNg` (GET, com tempo limite de 15 s; o POST não tem, porque sem resposta não se sabe se a NG recebeu).
- `src/lib/notagateway/inutilizacao.ts`: regras puras (justificativa, nota elegível, pedido sem resposta, quem pode pedir, e `decidirInutilizacao`: a decisão única que a lista mostra e o pedido aceita, inclusive se o CNPJ da nota está no ambiente dela).
- `src/lib/notagateway/inutilizar-faixa.ts`: `inutilizarFaixa`, o pedido de faixa (CNPJ único do grupo, config, série e UF da NG, grava pendente, envia pelo `enviarPedido` de `inutilizar.ts`). Regras puras da faixa em `inutilizacao.ts` (`validarFaixaInutilizacao`, `ufPermiteInutilizacao`, `serieEUfDaEmpresa`).
- `src/lib/notagateway/inutilizar.ts`: `contextoDeInutilizacao` (o que a decisão precisa, com o CNPJ no `where`), pedido e consulta, gravação e log com o resultado de cada pedido.
- `src/lib/notagateway/aviso-webhook.ts` e `aviso.ts`: o aviso da NG (webhook) dispara `consultarResultadoDaLinha`, a mesma consulta do clique (#66; `ng-webhook.md`).
- `src/lib/notagateway/status.ts`: `ehDenegada`, `ehDuplicidade`, `STATUS_MORTOS` e `numeroLivre`, que decidem se a nota pode ter o número inutilizado e se outra nota ainda o ocupa.
- `src/lib/queries/notas-emitidas.ts`: `anexarSituacaoDeInutilizacao`, a situação por nota na tela Notas emitidas.
- `src/app/(dashboard)/notas-emitidas/`: a action, o diálogo e o bloco de situação da linha (#597).
- `src/lib/notagateway/rotina-inutilizacao.ts` e `src/app/api/cron/inutilizacoes-pendentes/route.ts`: de hora em hora, a pendente pedida há mais de 4 h vai a `consultarResultadoDaLinha`, de todos os grupos, com o token da variável e a credencial do CNPJ da linha (#628). A NG reenvia o aviso "15 tentativas com intervalos de tempo progressivos entre cada uma delas, totalizando, em média, 4 horas" ([página do webhook](https://docs.notagateway.com.br/v2/docs/webhook)); depois disso, só a consulta resolve (#67). Depois de 240 s a rodada não começa outra consulta: o resto conta como adiado e fica para a hora seguinte.

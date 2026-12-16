# Nota Gateway: carta de correção eletrônica (CC-e)

Resumo escrito à mão para decidir mudanças na carta de correção e no PDF dela. Cite sempre a página oficial, não este arquivo.

- Visão geral: https://docs.notagateway.com.br/v2/docs/carta-de-correção-eletrônica (`updatedAt` `2026-11-26T22:17:18.000Z`)
- Emitir: https://docs.notagateway.com.br/v2/reference/emitir-carta-de-corre%C3%A7%C3%A3o (`2026-11-26T22:18:17.000Z`)
- Consultar: https://docs.notagateway.com.br/v2/reference/consultar-carta-de-corre%C3%A7%C3%A3o (`2026-11-26T22:17:47.000Z`)
- XML: https://docs.notagateway.com.br/v2/reference/consultar-xml-da-carta-de-corre%C3%A7%C3%A3o (`2026-11-26T22:17:55.000Z`)
- Consultado em 01/12/2026. Para saber se este resumo está velho: `curl -s <página>.md | head -3`.

## O que a doc diz

- **Emitir**: `POST /v2/empresas/{empresaId}/nf-e/cartaCorrecao`. Campos do exemplo: `id` (o identificador único da carta, o idExterno), `ambienteEmissao`, `numero`, `correcao`, `nfe` (`id` da nota, ou `chaveAcesso` na página "pela chave"). "O campo **numero** seria o número da carta de correção que está sendo enviada, tipo 1 (primeira carta), 2 (segunda carta), etc".
- **Só a última vale**: "a última carta de correção emitida para a nota fiscal substitui todo o conteúdo das cartas anteriores, então, caso seja necessária a emissão de mais de uma carta de correção para a mesma nota, que seja inserida também as informações das cartas de correção anteriores."
- **O que a carta não pode corrigir**: valores do imposto (base, alíquota, diferença de preço, quantidade, valor da operação), dados cadastrais que mudem remetente ou destinatário, data de emissão ou de saída. A página cita a Nota Técnica 2011.003 do Portal da Fazenda.
- **Consultar**: `GET /v2/empresas/{empresaId}/nf-e/cartaCorrecao/{id}`. O exemplo da resposta traz `id`, `ambienteEmissao`, `status` (`Autorizada`), `motivoStatus`, `numero`, `correcao`, `condicoesUso` (o texto legal), `nfe` (`id`, `chaveAcesso`), `protocoloAutorizacao`, `dataCriacao`, `dataUltimaAlteracao`. Nenhum campo de link ou PDF.
- **XML**: `GET /v2/empresas/{empresaId}/nf-e/cartaCorrecao/{id}/xml`. O exemplo da resposta 200 é um `retEnvEvento` (retorno do lote) com `idLote`, `tpAmb`, `verAplic`, `cOrgao`, `cStat` 128, `retEvento/infEvento` (`cStat` 135, `xMotivo` "Evento registrado e vinculado a NF-e", `chNFe`, `tpEvento` 110110, `xEvento`, `nSeqEvento`, `dhRegEvento`, `nProt`).

- **Respostas da Consultar**: a página documenta só 200, 400, 401, 403 e 500. Não existe 404 (conferido pelo Luis na página em 15/12/2026).

A página não diz: nenhum campo ou rota de PDF ou de link público da carta; nenhum prazo para emitir; os status possíveis da carta além de `Autorizada`.

## O que a doc NÃO diz

Cada item tem fonte escrita.

- **A NG não entrega PDF da carta**: só o XML, pela API. Não há modelo oficial de layout; "o que tem validade fiscal é o XML. O PDF é só a representação desse documento". A SEFAZ mostra e imprime a carta na consulta pela chave. Fonte: suporte da NG, [comentários da #396](https://github.com/Densevolvimento-de-software/moto-chefe/issues/396), 01/12/2026. Orientação informal (não oficial): montar o PDF cruzando o XML com a consulta da SEFAZ.
- **Status finais**: "Autorizada" e "Negada" (a rejeição da SEFAZ chega como Negada na consulta, não como 4xx do envio); outro é andamento. Fonte: suporte da NG, 19/10/2026, comentário no código de `src/lib/notagateway/carta-correcao.ts` (#187).
- **Sequência sem salto**: a próxima é a última autorizada + 1 (rejeição 594 se saltar). Mesma fonte.
- **Carta que não existe**: a Consultar responde **400** com `[{ "codigo": "NFe0001", "mensagem": "A Nota fiscal não foi encontrada. Por favor, verifique se o id foi informado corretamente" }]`, não 404. O corpo é o exemplo do 400 na página oficial de [Consultar Carta de Correção](https://docs.notagateway.com.br/v2/reference/consultar-carta-de-corre%C3%A7%C3%A3o). Só o suporte disse que esse 400 é a resposta para carta que não existe: a mensagem fala em "Nota fiscal", mas vale para o id da carta (mensagem ao Luis em 15/12/2026). É a mesma regra da Consultar NF-e: `consultarCartaCorrecao` e `consultarNfe` reconhecem o "não existe" pelo mesmo helper (`naoEncontradaNaNg`, `client.ts`). Um 404 sem `NFe0001` é erro, e não descarta a carta (#831).

## O que o XML da carta NÃO traz (e de onde o MOVA tira para o PDF)

O exemplo do XML não tem o texto da correção, as condições de uso, o CNPJ do autor nem o endereço, a IE e o telefone do emitente e do destinatário. Ainda não se viu um XML real de carta (a validação é na Etapa 6, em homologação): o gerador é tolerante e usa o que o XML tiver.

| Dado do PDF | De onde sai |
|---|---|
| Órgão, ambiente, status, protocolo, registro | XML da carta (órgão cai para os 2 primeiros dígitos da chave) |
| Texto da correção, condições de uso | XML, se trouxer `xCorrecao`/`xCondUso`; senão a carta (texto: banco; condições: `condicoesUso` da Consultar Carta); sem condições, o texto legal fixo do exemplo da NG |
| Modelo, série, número, mês/ano, código de barras | a chave de acesso (44 dígitos) |
| Emitente | Consultar Empresa na NG, o cadastro de hoje (https://docs.notagateway.com.br/v2/reference/consultar-empresa) |
| Destinatário | `payload.cliente` da NF de saída, o que o MOVA mandou na emissão |

## Onde isso vive no MOVA

- Envio, consulta e XML: `src/lib/notagateway/client.ts` (`enviarCartaCorrecao`, `consultarCartaCorrecao`, `xmlCartaCorrecao`); regras e status em `src/lib/notagateway/carta-correcao.ts`; ações em `src/app/(dashboard)/vendas/cartas-correcao-actions.ts`; tabela `notas_fiscais_saida_cartas`.
- PDF (#396): dados em `src/lib/notagateway/carta-pdf-dados.ts` (puro), desenho em `src/lib/notagateway/carta-pdf.ts` (`pdfkit` e `bwip-js`). Rota `GET /api/nf-saida/cartas/{id}/pdf` em `src/app/api/nf-saida/cartas/[id]/pdf/route.ts` (carta lida dentro da Conta do usuário, 3 chamadas à NG: XML, Consultar Carta e Consultar Empresa, e PDF gerado a cada clique, sem guardar); botão "PDF da carta" ao lado de "XML da carta" em `nf-saida-cartas.tsx`. A data do evento no PDF é a `dataCriacao` da Consultar Carta (o XML de retorno não traz `dhEvento`), com reserva no `criadoEm` da carta; falha no código de barras não derruba o PDF.
- CNPJ (#628): as 4 ações da carta e as rotas do PDF e do XML leem a configuração da NG pelo CNPJ da NF (`configDaNotaDoPapel`, `src/lib/notagateway/config-da-nota.ts`) e gravam o CNPJ da NF na carta (`cnpj_grupo_id`).

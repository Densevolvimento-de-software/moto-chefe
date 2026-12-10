# Nota Gateway: NF-e de devolução (finalidade 4)

Resumo escrito à mão: o que a doc oficial diz (com página e trecho), o que ela não diz e onde isso vive no MOVA. Cite sempre a página oficial, não este arquivo.

## Fontes lidas em 10/12/2026

- Nota Gateway, [Emitir Nota Fiscal (NF-e)](https://docs.notagateway.com.br/v2/reference/emitir-nota-fiscal-nfe) (`updatedAt` 2026-11-26T22:18:05Z; lida na versão `.md` da mesma página).
- Nota Gateway, [NF-e Produto - Exemplos de JSON](https://docs.notagateway.com.br/v2/docs/exemplos-de-emiss%C3%A3o-de-nf-e-produto-ou-conjugada) (`updatedAt` 2026-11-26T22:17:27Z), exemplo #3 "NF-e de Devolução" e exemplo #9.
- SEFAZ, MOC 7.0 Anexo I (leiaute e regras de validação), [PDF na Confaz](https://www.confaz.fazenda.gov.br/legislacao/arquivo-manuais/moc7-anexo-i-leiaute-e-rv.pdf). Baixado pela URL; o md5 é igual ao da cópia local `moc-7.0-anexo-I-leiaute-regras.pdf` (5d25be4d...), que foi lida com extração de texto. Página = numeração impressa (conferida: Z03 `infCpl` cai na p. 63, a mesma citada em `ng-informacoes-adicionais.md`).

## Documentado

### Contrato da Nota Gateway

| Campo no código | O que a doc diz | Situação |
|---|---|---|
| `tipoOperacao: 'Entrada'` | Exemplo #3: `"tipoOperacao": "Entrada"` | Bate |
| `finalidade: 'DevolucaoMercadoria'` | Exemplo #3: `"finalidade": "DevolucaoMercadoria"`. Texto: "Esse JSON exemplifica como emitir uma nota fiscal eletrônica de devolução." | Bate |
| `nfeReferenciada: [{ chaveAcesso }]` | Referência, schema "JSON Completo": `"nfeReferenciada": { "chaveAcesso": "string" }` (objeto). Exemplo #3: `"nfeReferenciada": [{ "chaveAcesso": "..." }]` (array) | **Diverge entre as duas páginas da NG.** O código segue o exemplo #3 |
| `chaveAcesso` | Nas duas páginas | Bate |
| `pedido.pagamento.formas[].tipo: 'SemPagamento'` | Não aparece em nenhuma das páginas lidas (busca por `SemPagamento`, `sem pagamento`, `Sem pagamento`: 0 ocorrências). Valores que aparecem: `formas.tipo` = `Dinheiro`, `CartaoDeCredito` (referência), `Outros` (exemplo #9); `pagamento.tipo` = `PagamentoAVista` (referência), `PagamentoAPrazo` (exemplo #9) | **Não documentado** (ver "A confirmar") |
| `pedido.pagamento` sem `tipo` | Referência: `"pagamento": { "tipo": "PagamentoAVista", "formas": [...] }` | Código não envia `tipo`; a doc mostra o campo |
| `enviarPorEmail: false` | Exemplo #3: `"enviarPorEmail": true`; exemplo #9: `false`. Nenhuma regra sobre devolução | Não é regra da NG: `false` é decisão do MOVA |
| `pedido.presencaConsumidor` | Referência: `"pedido": { "presencaConsumidor": "OperacaoPresencial" ... }`. Exemplo #3 usa `"indicadorPresencaConsumidor": "OperacaoPresencial"` na raiz (mesma chave aparece em outros 8 exemplos) | **Diverge entre as páginas.** O código segue a referência |
| `naturezaOperacao` | Exemplo #3: `"naturezaOperacao": "Devolução"`; o código usa `'Devolução de venda'` por padrão | Texto livre; sem regra |

O exemplo #3 (devolução) não tem bloco `pedido`: a NG não mostra forma de pagamento numa devolução.

### Regras da SEFAZ (MOC 7.0, Anexo I)

- **finNFe**, p. 10 (campo B25): "Finalidade de emissão da NF-e" com "4=Devolução de mercadoria".
- **tpNF** (grupo B01), p. 9, "Tipo de Operação": "0=Entrada; 1=Saída".
- **NFref**, p. 11 (BA01): "Grupo com informações de Documentos Fiscais referenciados. Informação utilizada nas hipóteses previstas na legislação. (Ex.: Devolução de mercadorias, Substituição de NF cancelada, Complementação de NF, etc.)". **refNFe** (BA02): "Chave de acesso da NF-e referenciada", modelo 55 emitida anteriormente.
- **NF referenciada obrigatória na devolução**, p. 77 (regra B25, rejeição 321): "Se NF-e de devolução de mercadoria (tag:finNFe=4): Não informado documento fiscal referenciado". Rejeição 321: "NF-e de devolução de mercadoria não possui documento fiscal referenciado". Observação na mesma regra: "não aplicar esta regra para os CFOP 1.201, 1.202, 1.410, 1.411, 5.921 e 6.921".
- **tPag 90**, p. 62 (grupo YA, campo YA02 "Meio de pagamento"): "Para as notas com finalidade de Ajuste ou Devolução o campo Meio de Pagamento deve ser preenchido com 90=Sem Pagamento." Lista: "90= Sem pagamento".
- **CFOP de devolução**, p. 92 (regra I08): "Para as NF-e com finalidade de devolução de mercadoria (tag:finNFe=4), somente serão aceitos CFOP de devolução de mercadoria." Observação: a relação está na tabela CFOP publicada no Portal da NF-e (`indDevol=1`). Exceção: CFOP 1.949 e 2.949 para não contribuinte (indIEDest=9).

## A confirmar em homologação

1. **Forma de `nfeReferenciada`**: objeto (referência) ou array (exemplo #3). O código manda array. Se a homologação aceitar só uma das formas, a doc tem um erro; registrar qual.
2. **Nome do "sem pagamento" na NG**: `SemPagamento` não está na doc. A regra SEFAZ é tPag 90 (p. 62). Confirmar o nome aceito e que o XML sai com `tPag=90`. Não usar `Outros` como atalho: o exemplo #9 usa `Outros`, mas isso não diz que vira 90.
3. **`pedido.pagamento` sem `tipo`**: confirmar se a NG aceita sem `PagamentoAVista`/`PagamentoAPrazo`.
4. **`pedido.presencaConsumidor` x `indicadorPresencaConsumidor`**: confirmar qual chave a NG lê, pelo `indPres` do XML.
5. **`tipoOperacao: 'Entrada'` → `tpNF=0`**: a NG não diz o mapeamento; conferir no XML gerado (MOC p. 9: "0=Entrada").
6. **`enviarPorEmail`**: a NG não diz nada sobre devolução (o exemplo usa `true`). Decidido em 10/12/2026 (Luis, #706): a devolução segue a venda, `enviarPorEmail` só em produção e com e-mail do cliente (`enviarPorEmailAoCliente`, `payload.ts`). Homologação nunca envia.

## Risco no código (não depende da NG)

- **CFOP**: o MOC (p. 92, I08) exige CFOP da tabela de devolução (`indDevol=1`). `validarCampos` em `devolucao.ts` só confere 4 dígitos e primeiro dígito 1, 2 ou 3. A SEFAZ rejeita o que estiver fora da tabela. Confirmar a tabela antes de liberar a tela; a rejeição não está testada aqui.
- **NF referenciada**: o código sempre manda `nfeReferenciada`, o que atende a regra 321 (p. 77). Para 1.202 e 1.411 a regra não se aplica, mas mandar a referência não viola nada.

## O que a doc NÃO diz

- Se a NG exige `pedido` numa devolução (o exemplo #3 não manda).
- Valor de `formas.valor` para "sem pagamento" (o código manda `0`).
- Se a NG aceita `enviarPorEmail: true` na devolução de produção (o código passa a mandar, #706; confirmar na primeira devolução real).
- Se o mapeamento `tipoOperacao` x `tpNF` e `finalidade` x `finNFe` é feito pela NG ou exige algum campo a mais.

## Onde vive no MOVA

- `src/lib/notagateway/devolucao.ts` (branch `feature/nf-devolucao-2-montagem`): `montarNfeDevolucao` (tipoOperacao, finalidade, nfeReferenciada, pedido.pagamento, enviarPorEmail), `validarCampos` (CFOP), `idExternoDevolucao`.
- O comentário sobre "sem pagamento" e `nfeReferenciada` no `montarNfeDevolucao` aponta esta mesma dúvida; esta página é a referência para resolver.

## Partilha do DIFAL na devolução

Quando a devolução leva DIFAL (um campo digitado preenchido), o `icms` sai com `percentualPartilhaInterestadualDifal: 100`, como a venda (`camposDifalIcms`, `difal.ts`, `PARTILHA_DESTINO_DIFAL`). O campo não é digitado: a tela e o pedido forjado não o alteram (`validarCampos` lê só os campos do DIFAL). Fonte: a mesma de `ng-difal.md` (suporte da NG e JSON de nota consultada; não está no manual). Decisão do Luis em 10/12/2026 (#706).

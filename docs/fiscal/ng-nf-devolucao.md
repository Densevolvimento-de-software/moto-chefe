# Nota Gateway: NF-e de devolução (finalidade 4)

Resumo escrito à mão: o que a doc oficial diz (com página e trecho), o que ela não diz e onde isso vive no MOVA. Cite sempre a página oficial, não este arquivo.

## Fontes lidas de 10/12 a 15/12/2026

- Nota Gateway, [Emitir Nota Fiscal (NF-e)](https://docs.notagateway.com.br/v2/reference/emitir-nota-fiscal-nfe) (`updatedAt` 2026-11-26T22:18:05Z; lida na versão `.md` da mesma página).
- Nota Gateway, [NF-e Produto - Exemplos de JSON](https://docs.notagateway.com.br/v2/docs/exemplos-de-emiss%C3%A3o-de-nf-e-produto-ou-conjugada) (`updatedAt` 2026-11-26T22:17:27Z), exemplo #3 "NF-e de Devolução" e exemplo #9.
- Nota Gateway, base de conhecimento (sem `.md`; lida com `curl` em 10/12/2026):
  - [Como os campos do tipo de pagamento (indPag, tPag e vPag) da NF-e devem ser informados no JSON?](https://atendimento.notagateway.com.br/kb/pt-br/article/170276) (atualizado em 23/10/2026);
  - [Rejeição 321: NF-e de devolução não possui documento fiscal referenciado](https://atendimento.notagateway.com.br/kb/pt-br/article/213800) e [Rejeição 547: chave de acesso referenciada com DV inválido](https://atendimento.notagateway.com.br/kb/pt-br/article/240886);
  - [Como informar a tag indPres](https://atendimento.notagateway.com.br/kb/pt-br/article/169805) e [Como informar a tag finNFe](https://atendimento.notagateway.com.br/kb/pt-br/article/169801);
  - [Como funciona o envio de e-mails da nota fiscal (campo enviarPorEmail)](https://atendimento.notagateway.com.br/kb/pt-br/article/170286) (atualizado em 11/05/2026).
- Nota Gateway, [Consultar Nota Fiscal (NFC-e)](https://docs.notagateway.com.br/v2/reference/consultar-nota-fiscal-nfce) (`updatedAt` 2026-11-26T22:17:51Z): o schema da resposta descreve `pedido.pagamento.tipo`.
- XML autorizado de uma NF de devolução emitida em **produção** em 10/12/2026 direto na NG (fora do MOVA) por uma loja da rede (`cStat` 100, `tpAmb` 1). O XML fica fora do repo (tem dados do cliente); abaixo, só as tags que importam.
- SEFAZ, MOC 7.0 Anexo I (leiaute e regras de validação), [PDF na Confaz](https://www.confaz.fazenda.gov.br/legislacao/arquivo-manuais/moc7-anexo-i-leiaute-e-rv.pdf). Baixado pela URL; o md5 é igual ao da cópia local `moc-7.0-anexo-I-leiaute-regras.pdf` (5d25be4d...), que foi lida com extração de texto. Página = numeração impressa (conferida: Z03 `infCpl` cai na p. 63, a mesma citada em `ng-informacoes-adicionais.md`).
- Suporte da Nota Gateway, resposta por mensagem ao Luis em 11/12/2026 às duas dúvidas abertas em 10/12 (e-mail e DIFAL). Não é doc oficial: vale até a NG documentar; detalhe em "Respostas do suporte (11/12 e 15/12/2026)".
- Suporte da Nota Gateway, segunda resposta por mensagem ao Luis em 15/12/2026: onde ler `enviarEmailCliente` e o valor dele nas nossas empresas.

## Documentado

### Contrato da Nota Gateway

| Campo no código | O que a doc diz | Situação |
|---|---|---|
| `tipoOperacao: 'Entrada'` | Exemplo #3: `"tipoOperacao": "Entrada"` | Bate |
| `finalidade: 'DevolucaoMercadoria'` | Exemplo #3: `"finalidade": "DevolucaoMercadoria"`. Texto: "Esse JSON exemplifica como emitir uma nota fiscal eletrônica de devolução." | Bate |
| `nfeReferenciada: [{ chaveAcesso }]` | Referência, schema "JSON Completo": `"nfeReferenciada": { "chaveAcesso": "string" }` (objeto). Exemplo #3: `"nfeReferenciada": [{ "chaveAcesso": "..." }]` (array) | As páginas da NG divergem; a base de conhecimento fecha: os artigos 213800 e 240886 mandam `"nfeReferenciada": [{ "chaveAcesso": "..." }]` (array). O código segue o array |
| `chaveAcesso` | Nas duas páginas | Bate |
| `pedido.pagamento.formas[].tipo: 'SemPagamento'` | Não aparece em nenhuma das páginas lidas (busca por `SemPagamento`, `sem pagamento`, `Sem pagamento`: 0 ocorrências). Valores que aparecem: `formas.tipo` = `Dinheiro`, `CartaoDeCredito` (referência), `Outros` (exemplo #9); `pagamento.tipo` = `PagamentoAVista` (referência), `PagamentoAPrazo` (exemplo #9) | Documentado na base de conhecimento (artigo 170276): tabela XML x JSON, linha `90` → `"tipo": "SemPagamento"`, "90= Sem Pagamento". Mesmo artigo: não usar em NFC-e (rejeição 899). Bate |
| `pedido.pagamento` sem `tipo` | Referência: `"pagamento": { "tipo": "PagamentoAVista", "formas": [...] }` | Consultar NFC-e, schema de `pagamento.tipo`: "Se este campo não for fornecido, o valor padrão utilizado é: \"PagamentoAVista\"" (`indPag` 0 no artigo 170276). O código não envia; a NF de produção saiu com `<indPag>0</indPag>` |
| `enviarPorEmail: false` | Exemplo #3: `"enviarPorEmail": true`; exemplo #9: `false`. Nenhuma regra sobre devolução | Artigo 170286: `false` não envia, **salvo** se o cadastro da empresa na NG tiver `enviarEmailCliente: true`, que "força o envio de e-mails para todas as notas emitidas por aquela empresa, independentemente do valor informado no JSON". O suporte confirmou em 11/12/2026 (ver "Respostas do suporte"). A devolução segue a NF de venda: `enviarPorEmail` só em produção e com e-mail do cliente (`enviarPorEmailAoCliente`, `payload.ts`; decisão do Luis em 10/12/2026, #706) |
| `pedido.presencaConsumidor` | Referência: `"pedido": { "presencaConsumidor": "OperacaoPresencial" ... }`. Exemplo #3 usa `"indicadorPresencaConsumidor": "OperacaoPresencial"` na raiz (mesma chave aparece em outros 8 exemplos) | Artigo 169805: tabela XML x JSON com `"presencaConsumidor": "OperacaoPresencial"` → `<indPres>1</indPres>`; "Caso não seja informado este campo no JSON de requisição, o Gateway irá considerar como valor padrão, a opção \"NaoSeAplica\"". A NF de saída do MOVA manda `pedido.presencaConsumidor` (`payload.ts`); a devolução copia da venda |
| `naturezaOperacao` | Exemplo #3: `"naturezaOperacao": "Devolução"`; o código usa `'Devolução de venda'` por padrão | Texto livre; sem regra |

O exemplo #3 (devolução) não tem bloco `pedido`: a NG não mostra forma de pagamento numa devolução.

### Regras da SEFAZ (MOC 7.0, Anexo I)

- **finNFe**, p. 10 (campo B25): "Finalidade de emissão da NF-e" com "4=Devolução de mercadoria".
- **tpNF** (grupo B01), p. 9, "Tipo de Operação": "0=Entrada; 1=Saída".
- **NFref**, p. 11 (BA01): "Grupo com informações de Documentos Fiscais referenciados. Informação utilizada nas hipóteses previstas na legislação. (Ex.: Devolução de mercadorias, Substituição de NF cancelada, Complementação de NF, etc.)". **refNFe** (BA02): "Chave de acesso da NF-e referenciada", modelo 55 emitida anteriormente.
- **NF referenciada obrigatória na devolução**, p. 77 (regra B25, rejeição 321): "Se NF-e de devolução de mercadoria (tag:finNFe=4): Não informado documento fiscal referenciado". Rejeição 321: "NF-e de devolução de mercadoria não possui documento fiscal referenciado". Observação na mesma regra: "não aplicar esta regra para os CFOP 1.201, 1.202, 1.410, 1.411, 5.921 e 6.921".
- **tPag 90**, p. 62 (grupo YA, campo YA02 "Meio de pagamento"): "Para as notas com finalidade de Ajuste ou Devolução o campo Meio de Pagamento deve ser preenchido com 90=Sem Pagamento." Lista: "90= Sem pagamento".
- **CFOP de devolução**, p. 92 (regra I08): "Para as NF-e com finalidade de devolução de mercadoria (tag:finNFe=4), somente serão aceitos CFOP de devolução de mercadoria." Observação: a relação está na tabela CFOP publicada no Portal da NF-e (`indDevol=1`). Exceção: CFOP 1.949 e 2.949 para não contribuinte (indIEDest=9).

## NF de devolução autorizada em produção (10/12/2026)

Emitida direto na NG (não pelo MOVA; o JSON enviado não está conosco). O XML mostra o que a SEFAZ aceitou:

| Tag | Valor | O que confirma |
|---|---|---|
| `tpNF` / `finNFe` | `0` / `4` | Entrada, devolução de mercadoria (MOC p. 9 e 10) |
| `NFref/refNFe` | chave da NF de venda | Regra 321 (MOC p. 77) |
| `detPag` | `indPag` 0, `tPag` 90, `vPag` 0.00 | Sem pagamento (MOC p. 62), valor 0 |
| `indPres` / `indFinal` / `idDest` | `1` / `1` / `1` | Presencial, consumidor final, operação interna |
| `CFOP` | 1411 | Devolução de venda com ST, junto de `ICMS60` (origem 2, CST 60) e CEST |
| PIS / COFINS | `PISOutr` / `COFINSOutr`, CST 98, alíquota 0 | CST de entrada ("outras operações de entrada"); a venda usa CST de saída |
| `IBSCBS` | CST 000, `cClassTrib` 000001, IBS UF 0,10%, CBS 0,90% | Mesma tributação da venda |
| grupo `veic` | ausente | Sem `veiculoNovo` (o padrão `levarVeiculo: false` do MOVA) |
| `transp/modFrete` | 9 | Sem frete |

## Situação das dúvidas de 10/12

1. **Forma de `nfeReferenciada`**: fechada pela base de conhecimento (artigos 213800 e 240886): array, como o código manda.
2. **Nome do "sem pagamento"**: fechado pelo artigo 170276: `SemPagamento` → `tPag` 90. A NF de produção saiu com `tPag` 90.
3. **`pedido.pagamento` sem `tipo`**: o padrão é `PagamentoAVista` (Consultar NFC-e, schema da resposta), que vira `indPag` 0, o mesmo da NF de produção.
4. **Chave da presença**: o artigo 169805 documenta `presencaConsumidor`; sem ela a NG usa `NaoSeAplica` (`indPres` 0). A NF de produção saiu com `indPres` 1. Falta conferir no XML da primeira devolução do MOVA que `pedido.presencaConsumidor` chega como `indPres` 1.
5. **`tipoOperacao: 'Entrada'` → `tpNF=0`**: a NF de produção saiu com `tpNF` 0 e o exemplo #3 usa `Entrada`; conferir de novo no XML da primeira devolução do MOVA.
6. **`enviarPorEmail: false`**: não envia, salvo com `enviarEmailCliente: true` no cadastro da empresa (artigo 170286). Esse campo não aparece em [Consultar empresa](https://docs.notagateway.com.br/v2/reference/consultar-empresa) nem em [Incluir ou alterar empresa](https://docs.notagateway.com.br/v2/reference/incluiralterar-empresa). **Fechada em 15/12/2026** pelo suporte: o campo vem na resposta de Consultar empresa, e todas as nossas empresas estão com `false` (ver "Respostas do suporte"). Vale também para a regra "homologação nunca manda e-mail ao cliente" da NF de venda. Em produção a devolução manda `true` quando o cliente tem e-mail, como a venda (#706).

## Risco no código (não depende da NG)

- **CFOP**: o MOC (p. 92, I08) exige CFOP da tabela de devolução (`indDevol=1`). `validarCampos` em `devolucao.ts` só confere 4 dígitos e primeiro dígito 1, 2 ou 3. A SEFAZ rejeita o que estiver fora da tabela. Confirmar a tabela antes de liberar a tela; a rejeição não está testada aqui.
- **CST de PIS e COFINS**: `camposIniciais` sugere o CST da venda (de saída). A NF de produção usou 98 (entrada). Confirmar com o contador antes de mudar a sugestão (#711).
- **NF referenciada**: o código sempre manda `nfeReferenciada`, o que atende a regra 321 (p. 77). Para 1.202 e 1.411 a regra não se aplica, mas mandar a referência não viola nada.

## O que a doc NÃO diz

- Se a NG exige `pedido` numa devolução (o exemplo #3 não manda). O código manda, com `SemPagamento` e valor 0, que é o que a SEFAZ aceitou (`tPag` 90, `vPag` 0.00).
- Como ler ou mudar `enviarEmailCliente` no cadastro da empresa (só citado no artigo 170286). Ler: vem na resposta real de Consultar empresa, segundo o suporte em 15/12/2026, mesmo sem aparecer na página lida em 10/12. Mudar: a doc segue sem dizer.
- O que a NG faz com o grupo do DIFAL (`ICMSUFDest`) numa devolução interestadual sem os campos `*Difal`. Na venda ela monta o grupo sozinha, com alíquotas que ela escolhe (`ng-difal.md`, comentário da #247). Respondido pelo suporte em 11/12/2026 (abaixo); a doc oficial segue sem dizer.
- `naoCalcularDifal` e `naoCalcularFCP`: só o suporte citou (11/12/2026).
- `percentualPartilhaInterestadualDifal` não está na doc (`ng-difal.md`); a devolução passa a mandar 100, como a venda (#706).

## Respostas do suporte (11/12 e 15/12/2026)

Resposta por mensagem ao Luis. Vale até a NG documentar; se a doc oficial disser outra coisa, ela vence.

### E-mail ao cliente

- `enviarEmailCliente: true` no cadastro da empresa é global: a NG manda o e-mail mesmo com `"enviarPorEmail": false` na emissão. Confirma o artigo 170286.
- O suporte recomenda: para controlar nota a nota, deixar o cadastro em `false` e mandar `"enviarPorEmail": true` só nas emissões que devem ir ao cliente. Para mandar sempre, deixar o cadastro em `true` e não mandar o campo.
- O MOVA controla nota a nota (`enviarPorEmailAoCliente`, `payload.ts`): `true` só em produção e com e-mail do cliente. Então o cadastro de cada empresa tem de estar em `false`. Senão a homologação manda e-mail ao cliente, o que fere a regra "homologação nunca manda e-mail ao cliente" (vale para a venda também).
- O painel da NG não mostra essa opção na configuração da empresa (conferido pelo Luis em 11/12/2026).
- **15/12/2026, segunda resposta do suporte:** o campo vem na resposta de [Consultar empresa](https://docs.notagateway.com.br/v2/reference/consultar-empresa) (`"enviarEmailCliente": false`, ao lado de `certificadoDigital`). O suporte conferiu: todas as nossas empresas estão com `false`. Então o `enviarPorEmail` do MOVA é o que vale, e a homologação não manda e-mail ao cliente.
- Empresa nova cadastrada na NG: confira o campo em Consultar empresa antes da primeira emissão.

### DIFAL na devolução interestadual

Caso perguntado: `tipoOperacao: "Entrada"`, `finalidade: "DevolucaoMercadoria"`, consumidor final não contribuinte, cliente de outro estado.

- **Sem os campos `*Difal`:** a NG vê os critérios da SEFAZ (interestadual, consumidor final, não contribuinte, sem ISSQN) e monta o `ICMSUFDest` sozinha, como na venda. `naoCalcularDifal` e `naoCalcularFCP` ausentes valem `false` (ela calcula). Para não gerar as tags do DIFAL e do FCP, mandar `"naoCalcularDifal": true` e `"naoCalcularFCP": true`.
- **Com os campos em `impostos.icms`** (`baseCalculoUFDestinoDifal`, `aliquotaUFDestinoDifal`, `valorUFDestinoDifal`, `valorUFOrigemDifal`, `aliquotaInterestadualDifal`, `percentualPartilhaInterestadualDifal`, `baseCalculoFundoCombatePobrezaDifal`, `percentualFCPDifal`, `valorFCPDifal`): a NG usa os valores enviados nas tags do XML.
- No MOVA: a tela da devolução já vem com os campos do DIFAL da venda (`camposIniciais`, `devolucao.ts`), e eles vão para a NG. Se o admin apagar todos, o `icms` sai sem `*Difal` e a NG calcula o DIFAL com as alíquotas dela, que podem não ser as da venda. Apagar os campos não tira o DIFAL do XML. O MOVA não manda `naoCalcularDifal` nem `naoCalcularFCP` (nenhuma ocorrência em `src/`).

## Onde vive no MOVA

- `src/lib/notagateway/devolucao.ts`: `montarNfeDevolucao` (tipoOperacao, finalidade, nfeReferenciada, pedido.pagamento, enviarPorEmail), `validarCampos` (CFOP), `idExternoDevolucao`.
- O comentário sobre "sem pagamento" e `nfeReferenciada` no `montarNfeDevolucao` aponta para esta página.

## Partilha do DIFAL na devolução

Quando a devolução leva DIFAL (um campo digitado preenchido), o `icms` sai com `percentualPartilhaInterestadualDifal: 100`, como a venda (`camposDifalIcms`, `difal.ts`, `PARTILHA_DESTINO_DIFAL`). O campo não é digitado: a tela e o pedido forjado não o alteram (`validarCampos` lê só os campos do DIFAL). Fonte: a mesma de `ng-difal.md` (suporte da NG e JSON de nota consultada; não está no manual). Decisão do Luis em 10/12/2026 (#706).

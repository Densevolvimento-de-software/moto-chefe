# Nota Gateway: a tributação do item da NF-e

Resumo escrito à mão para decidir mudanças na tributação da NF-e de saída (#760, #841, #842): o que a doc aceita no item, o que o MOVA manda hoje e de onde vem cada valor. Cite sempre a página oficial, não este arquivo.

- Emitir NF-e: https://docs.notagateway.com.br/v2/reference/emitir-nota-fiscal-nfe, `updatedAt` `2026-12-16T20:48:08.000Z` (lida por inteiro em 16/12/2026).
- CST ICMS e CSOSN: https://docs.notagateway.com.br/v2/docs/cst-icms-e-csosn, `updatedAt` `2026-11-26T22:17:15.000Z`.
- CST PIS e COFINS: https://docs.notagateway.com.br/v2/docs/cst-pis-e-cofins, `updatedAt` `2026-11-26T22:17:17.000Z`.
- CST IPI: https://docs.notagateway.com.br/v2/docs/cst-ipi, `updatedAt` `2026-11-26T22:17:16.000Z`.
- Origem da mercadoria (Tabela A): artigo da Central de Atendimento https://atendimento.notagateway.com.br/kb/pt-br/article/202681/s-e-csosn-o-que-e-e-como-informar-corretamente-nas-emissoes-sefa ("informar a Origem (um número inteiro, que conste na Tabela A)"; a tabela está em imagem) e resposta do suporte da NG em 21/12/2026: a API aceita 0 a 8, também com CSOSN.
- Para saber se este resumo está velho: `curl -s <página>.md | head -3`.

## O que a doc diz

O corpo da emissão é o JSON da nota, com a tributação em `itens[].impostos`. A página de Emitir mostra um exemplo curto (CSOSN 102, PIS e COFINS 07, IBS/CBS só com `classificacaoTributaria`) e o "JSON Completo". As páginas de CST só listam códigos.

| Campo (`itens[]`) | O que a doc traz | O que o MOVA manda e de onde vem |
|---|---|---|
| `cfop`, `ncm`, `cest` | texto; os exemplos usam CFOP de 4 dígitos e NCM de 8 | CFOP da regra, interno ou interestadual conforme a UF do comprador; NCM e CEST da ficha da moto; sem CEST, o campo não vai. Com a chave `nf_tributacao_editavel` ligada no grupo que emite, os três podem vir da edição da nota |
| `impostos.icms.situacaoTributaria` | CST: 00, 10, 20, 30, 40, 41, 50, 51, 60, 70, 90. CSOSN: 101, 102, 103, 201, 202, 203, 300, 400, 500, 900 | CST da regra, interno ou interestadual conforme a UF do comprador. Com a chave ligada, um dos 9 da lista da nota (CST 00, 40, 41, 60; CSOSN 102, 103, 300, 400, 500) |
| `icms.origem` | 0 a 8, a Tabela A do MOC 7.0 (campo N11 `orig`), com CST e com CSOSN; 8 é conteúdo de importação acima de 70% e 3 vai de 40% a 70%. A página de CST ICMS lista só 0 a 7 e o 3 sem o teto: está desatualizada, segundo o suporte da NG (21/12/2026). A página descreve o CST com 3 dígitos e o CSOSN com 4, mas os exemplos mandam só a parte da situação e a origem à parte | `origemFixa` da regra, ou a origem da ficha pela regra do contador (entrada 1 sai 2, o resto passa igual, ficha vazia sai 0). Com a chave ligada, pode vir da edição da nota |
| `icms.aliquota`, `icms.baseCalculo` | números, sem dizer quando valem | sem edição da tributação, só na venda interestadual: alíquota da regra e base igual ao valor do item da nota (o da venda; com valor editado, o da nota, #1037). Com a edição da nota (chave ligada, #843), a alíquota e a base vão quando a nota leva alíquota (CST 00, ou a editada); código que não pede alíquota, sem DIFAL, sai sem as duas. A alíquota da nota é a interestadual do DIFAL (`aliquotaInterestadualDifal`) |
| outros campos de `icms` (modalidade e redução da base, ST) | estão no "JSON Completo" | não manda |
| `impostos.pis` e `impostos.cofins` | `situacaoTributaria` e `porAliquota.aliquota`. CST: 01 a 09, 49, 50 a 56, 60 a 67, 70 a 75, 98, 99 | CST e alíquota da regra; a alíquota só vai dentro de `porAliquota` |
| `impostos.ipi` | `situacaoTributaria` e `porAliquota.aliquota`. Saída: 50 a 55 e 99; o optante do Simples usa 99 ou deixa o IPI em branco | CST da regra com alíquota 0; sem CST na regra, o bloco não vai. Com a chave ligada, o CST e a alíquota podem vir da edição; o IPI sai sempre com `porAliquota`, 0 quando a alíquota está vazia (o código 51 e o 53 não a usam), porque em homologação (22/12/2026, #844) o IPI 53 sem `porAliquota` saiu sem o grupo `<IPI>` no XML, e com 0 o XML levava `<IPI><IPINT><CST>53` |
| `impostos.ibsCbs` | `situacaoTributaria`, `classificacaoTributaria` e alíquotas de IBS e CBS (diferimento e redução). O exemplo curto só traz a classificação | CST e classificação da regra, sem alíquotas; sem classificação, o bloco não vai; sem CST, só a classificação vai. Com a chave ligada, os dois podem vir da edição da nota |
| `impostos.percentualAproximadoTributos` | `simplificado.percentual`, ou `detalhado` com `percentualFederal`, `percentualEstadual` e `percentualMunicipal`, e `fonte` | `detalhado`, fonte IBPT, dos percentuais da regra; manda também os valores em reais, que a página não lista |
| `naturezaOperacao` (nota) | texto; o exemplo usa "Venda" | natureza da regra; com a chave ligada, pode vir da edição da nota, que recusa mais de 60 caracteres (`natOp`, B04 do MOC 7.0) |

O que o MOVA manda sai de `tributacaoDaNota` (um valor só por nota, já resolvido para o destino da venda), e `montarNfeVendaMoto` só o escreve nesse formato. A regra e a ficha são o padrão; a edição da nota só o troca em cima (ver "Onde vive no MOVA").

## O que a doc NÃO diz

Cada item tem fonte escrita. Doc e item divergem? Vale o que foi testado; na dúvida, pergunte (skill `nota-gateway-docs`).

- **Quais campos são obrigatórios.** A definição OpenAPI da página descreve o corpo como `{ "nfe": "string" }`, sem lista de obrigatórios, e os exemplos mandam o objeto direto na raiz, como o MOVA (`enviarNfe`, `client.ts`). Fonte: a própria página, lida em 16/12/2026.
- **CRT e regime por nota.** A página de Emitir não tem campo de CRT. A página [CRT = 2](https://docs.notagateway.com.br/v2/docs/crt-2-excesso-de-sublimite-da-receita-bruta-no-simples-nacional) manda mudar o cadastro da empresa: "você deve atualizar o cadastro da mesma, informando o campo `optanteSimplesNacionalSubLimiteReceitaBruta`: true". Que a NG derive o CRT da nota desse cadastro é dedução nossa, não escrita. O `crt` da regra do MOVA não vai na nota. Ver `ng-consultar-empresa.md`.
- **Totais e cálculo.** Nenhum campo de total, e a página não diz se a NG calcula base, imposto ou total.
- **Validação de coerência (CST ou CSOSN contra o regime, CST contra o comprador).** A página não diz se a NG confere antes da SEFAZ. A nota recusada pelo órgão volta como `Negada` (`ng-consulta-status.md`).
- **DIFAL e FCP.** Não estão na página de Emitir (nenhuma ocorrência em 16/12/2026). Ver `ng-difal.md`.
- **Como a NG define `idDest` (interna ou interestadual).** Testado em homologação (PR e MG) em 22/12/2026, #850: `idDest` só sai 2 com CFOP 6 e UF do comprador diferente da do emitente; em qualquer outra combinação sai 1. CFOP 5 com comprador de outro estado autoriza como interna e a NG descarta o DIFAL enviado (XML sem `ICMSUFDest`); CFOP 6 com o mesmo estado a SEFAZ recusa (732). Inferido dessas combinações, não do código da NG; é o que o aviso do CFOP diz (`avisosDoCfop`).
- **O texto do IBPT.** Com `percentualAproximadoTributos`, a NG escreve o total aproximado nas informações complementares. Ver `ng-informacoes-adicionais.md`.
- **Corrigir tributo depois de autorizada.** A carta de correção não corrige valor de imposto. Ver `ng-carta-correcao.md`.
- **O que a NG faz com um campo que não conhece.** A página não diz se ignora ou rejeita.
- **IBS e CBS (provisório).** Respostas do suporte da NG (Hermes), recebidas pelo Luis em 16/12/2026; ele disse que é bem provável que mudem até janeiro de 2027. Não estão na doc pública:
  1. Sem as alíquotas (`cbs.aliquota` e as outras), a NG calcula sozinha a partir de 01/01/2027, pela `classificacaoTributaria`. Se forem enviadas, ela não recalcula nem corrige, e a SEFAZ recusa alíquota de teste de 2026 em 2027.
  2. `classificacaoTributaria` é sempre obrigatória, também no modelo detalhado. Omitida, a API rejeita a NF-e. Não há padrão nem derivação.
  3. `codigoIndicadorOperacao`, na NF-e, só em casos específicos (entes governamentais, leilões judiciais). Sem valor padrão.
  4. PIS e COFINS em 2027 (Regime Normal): se enviados, a API ignora, sem rejeitar.
  5. ICMS, IBS e CBS juntos é o padrão na venda de mercadoria; IBS de 0,05% estadual e 0,05% municipal, antes das reduções. O enquadramento final, o contador valida.
  6. Simples Nacional a partir de 01/03/2027: sem detalhes; a NG vai publicar doc própria.
  - Não confirmado: se a rejeição sem classificação já vale hoje ou só em 2027, e o que vale para o Simples entre 01/01 e 01/03/2027 e para a devolução, em 2027, de uma venda de 2026.

## Valor do item e pagamentos diferentes da venda (#1037)

Com a chave ligada, quem edita a tributação também muda, só naquela nota, o valor do item e as formas de pagamento. O que sustenta a regra de
que os pagamentos somem exatamente o valor (MOC 7.0, Anexo I, lido em 02/01/2027; não conferimos Nota Técnica posterior):

- `vUnCom` (I10a) é "campo meramente informativo"; o que vale é `vProd` (I11), "Valor Total Bruto dos Produtos ou Serviços" (p. 18).
- Total da nota que não fecha com a soma das partes: rejeição 610, facultativa (p. 122, W16-10). A UF pode ter valor máximo por nota: 628,
  facultativa (p. 122, W16-20).
- Pagamentos menores que a nota: 865, facultativa, marcada só para o modelo 65 (p. 126, YA03-10). Maiores sem troco: 866, facultativa,
  modelos 55 e 65 (YA03-20). Troco diferente de pagamentos menos nota: 869, obrigatória (YA09-10).

Na Nota Gateway (páginas lidas em 02/01/2027):

- [Troco](https://atendimento.notagateway.com.br/kb/pt-br/article/246159): "O valor do troco é calculado automaticamente pela API do Gateway"
  e "não precisa ser enviado no JSON de requisição da nota"; "valor troco = valor total de pagamentos - valor da nota".
- [865](https://atendimento.notagateway.com.br/kb/pt-br/article/238637): manda ajustar "para que a soma dos pagamentos seja igual ao valor
  total". O texto não diz o modelo; as etiquetas da página citam NF-e e NFC-e, e o MOC marca só o 65.
- [869](https://atendimento.notagateway.com.br/kb/pt-br/article/285522): descreve o pagamento menor que o total dos produtos como causa usual.

Consequência: como o pagamento a mais não é barrado com certeza e a NG o lançaria como troco, o MOVA exige a soma igual ao centavo, sem folga.

## Onde vive no MOVA

- A escolha: `tributacaoDaNota` e `TributacaoNota`, `src/lib/notagateway/tributacao.ts` (ADR-0031, #841). A regra vem de `regras_fiscais_saida` (um registro por CNPJ), a ficha de `motos_fiscal`.
- A edição da nota (#842, ADR-0031, chave `nf_tributacao_editavel` do grupo que emite): `src/lib/notagateway/tributacao-editada.ts`. `lerEdicao` lê só `naturezaOperacao`, `cfop`, `ncm`, `cest`, `origem`, o código e a alíquota do ICMS, do PIS, da COFINS e do IPI, o IBPT federal e estadual, e o CST e a classificação do IBS/CBS do pedido (17 campos, `CAMPOS_EDITAVEIS`; sem alíquota de IBS e CBS), e `aplicarEdicao` os põe por cima do padrão de `tributacaoDaNota`, só naquela nota; a regra e a ficha não mudam. A conferência no servidor é `edicaoDoPedido`, em `nfe-propria-actions.ts`, e depois `tributacaoEDifalDaVenda` (mesmo arquivo): `conferirEdicaoDaNota`: `conferirIcms` (CST 00 e venda com DIFAL pedem alíquota; código que não pede a zera dentro da edição), depois `conferirTributosComCodigo` (PIS e COFINS 01 e 02 e IPI 50, trocados sem a alíquota no pedido, recusam; código que não usa alíquota a zera na edição) e, por fim, `conferirIbsCbs` (classificação trocada sem CST no pedido leva o CST vazio); então `aplicarEdicao` e o DIFAL pela alíquota da nota, na transmissão e dentro da transação do "Salvar e reenviar", antes de gravar a nota ou chamar a NG. A tela (#843, #844, `conferencia-em-abas.tsx`) tem uma sub-aba por grupo de campos (Produto, ICMS, PIS/COFINS, Outros, com o IPI e o IBPT, e IBS/CBS) e um só campo de código com a alíquota dele para ICMS, PIS, COFINS e IPI (`PARES_DE_CODIGO`); o rascunho (`lerRascunho`) monta a edição por `edicaoParaGuardar`, com só o que foi digitado (mais a alíquota do padrão dos códigos trocados), e a confere por `conferirEdicaoDaNota`, as funções do servidor e da coluna da NF. O pedido e a coluna não levam o que a releitura deriva de novo (o CST vazio da classificação trocada e a alíquota vazia do código que não a usa), e o campo, o aviso e o "o que a nota leva" leem da edição conferida (`conferida`), não do pedido. O campo mostra o percentual do padrão como se digita (`percentualParaDigitar`: "0,65", não "0.6500"), e o total aproximado do IBPT sai de `tributosAproximados` com os percentuais que a nota leva. O regime da empresa (`optanteSimplesNacional`) vem da mesma consulta da UF (`ufERegimeDaEmpresa`, `client.ts`), só para a tela avisar CST ou CSOSN do outro regime; o servidor não confere regime (Q5, ADR-0011).
- A recusa com a edição ligada (#847): o motivo escolhe o grupo que corrige (`gruposDaRecusa`, `src/lib/notagateway/recusa.ts`). CFOP e código de imposto (678, 518, GW7324, CFOP001, GW3331, GW0901, GW3332, GW3333), o CFOP x estado do cliente (523, 732, 733) e o NCM e o CEST (806, 446, CEST001, 471, 777, 778, NCM001, E008, GW99223) abrem a Tributação da nota, em vez da configuração do CNPJ ou da ficha da moto; o GTIN incompatível com o NCM ou com o CEST (891, 892; MOC 7.0, Anexo I) também, apontando o NCM e o CEST, porque o MOVA não manda GTIN e a correção possível é trocar um dos dois; IE e regime da empresa (209, 481 etc.) seguem na configuração. Recusa sem código conhecido abre o comprador e a Tributação (sem a chave, o comprador e a moto). 213, 244, 257 e 519 não são de tributação (certificado, série, habilitação e CFOP de saída em nota de entrada, MOC 7.0, Anexo I) e ficam na configuração; E003, GW0902, GW1324 e GW073 não foram conferidos na tabela B.1.1 da NG. Com a edição ligada, NCM e CEST se corrigem só na nota: o "Salvar e reenviar" recusa `correcao.moto`, "Editar CEST" recusa com ou sem venda e "Salvar ficha" só cria a ficha, nunca a sobrescreve. A prévia traz o padrão dos dois destinos (`padraoPorDestino`, `tributacaoPorDestino`), para a recusa que troca a UF do comprador. A tela (`RecusaEmAbas`) edita a Tributação da nota com o padrão do destino do comprador em correção, não manda `moto` na correção e reenvia a edição no 8º argumento; a recusa que já abre em Moto e tributação começa na sub-aba do campo que ela aponta, e o "Corrigir em Moto e tributação" a abre e põe o foco nele (`campoDaRecusa`: CEST, NCM, CFOP, o código do ICMS em GW3331 e GW0901, o CST do PIS em GW3332 e o da COFINS em GW3333); o "Por quê?" desses códigos (`FRASES_NA_TRIBUTACAO`) manda corrigir na Tributação da nota, não na configuração.
- Valor e pagamentos da nota (#1037): `src/lib/notagateway/valores-da-nota.ts`. Viajam no pedido da tributação e na coluna `tributacao_editada`, em `valores`; a transmissão os põe no lugar dos da venda antes de montar a nota, e daí saem o item (`valorUnitario`), `pagamento.formas`, a base do ICMS, o DIFAL e o FCP e o IBPT em reais. Do IBS/CBS não vai valor nenhum: a base é calculada pela NG (a conferir em homologação que segue o item).
- A escrita no formato da NG: `montarNfeVendaMoto`, `src/lib/notagateway/payload.ts`. A recusa do NCM vazio e a da soma dos pagamentos ficam nele.
- DIFAL: `src/lib/notagateway/difal.ts`; a UF do comprador decide se a venda é interestadual (`ehInterestadual`), na nota e na prévia.
- Chamadas: a prévia e a transmissão em `src/app/(dashboard)/vendas/nfe-propria-actions.ts`; o reenvio da recusada passa pela transmissão.
- Devolução: `src/lib/notagateway/devolucao.ts` parte do payload gravado da venda, não da regra.
- Cadastro da regra: `src/lib/notagateway/regra-fiscal.ts`.

# Sumário dos resumos fiscais

Um arquivo por assunto da Nota Gateway, escrito à mão: o que a doc oficial diz, o que ela não diz (com fonte) e onde isso vive no MOVA. Assunto sem arquivo: a skill `nota-gateway-docs` cria o resumo no mesmo padrão e acrescenta a linha aqui, no mesmo PR.

| Arquivo | Assunto | Quando ler |
|---|---|---|
| [ng-inutilizar-numeracao.md](ng-inutilizar-numeracao.md) | Inutilizar numeração de NF-e na Nota Gateway | Antes de mexer no pedido, na consulta ou na tela de inutilização, ou ao decidir se um número pode ser inutilizado |
| [ng-webhook.md](ng-webhook.md) | Webhook: o aviso da Nota Gateway, inclusive o de inutilização | Antes de mexer na rota `/api/webhooks/notagateway`, no token ou no tratamento de um aviso |
| [ng-certificado-digital.md](ng-certificado-digital.md) | Certificado A1 matriz/filial e distribuição DF-e | Antes de alterar vínculo de certificado, CNPJ interessado ou leitura no Radar fiscal |
| [ng-veiculo-transporte.md](ng-veiculo-transporte.md) | Veículo novo, faturamento direto e transporte na Nota Gateway | Antes de alterar tpOp, modalidade de frete ou local de entrega em NF-e de veículo novo |
| [ng-informacoes-adicionais.md](ng-informacoes-adicionais.md) | Observação (informações adicionais) da NF-e: limite e texto que a NG acrescenta | Antes de mudar o texto padrão da garantia, a edição da observação ou o limite |
| [ng-autenticacao.md](ng-autenticacao.md) | Autenticação: o token da API no header `Authorization: Basic` | Antes de mexer em como o token da NG é lido da variável, enviado ou logado |
| [ng-difal.md](ng-difal.md) | DIFAL na NF-e interestadual para não contribuinte: campos do `icms`, o que a NG monta sozinha e a rejeição 697 | Antes de mexer no grupo `icms` do payload, em alíquota interestadual ou interna, FCP ou nas rejeições de ICMS interestadual |
| [ng-carta-correcao.md](ng-carta-correcao.md) | Carta de correção (CC-e): emitir, consultar, XML e o PDF gerado pelo MOVA | Antes de mexer no envio, na consulta, no XML ou no PDF da carta de correção |
| [ng-consulta-status.md](ng-consulta-status.md) | Consulta da NF-e e os status da nota (os que travam a venda e os de consulta) | Antes de mexer na consulta da NF de saída, na classificação de status que segura a venda ou na tela que mostra a NF |
| [ng-cancelamento.md](ng-cancelamento.md) | Cancelamento da NF-e na Nota Gateway: o DELETE, as respostas documentadas e os status de cancelamento | Antes de mexer no pedido de cancelamento, na recusa da NG, na marca `SolicitandoCancelamento` ou na consulta depois do pedido |
| [ng-nf-devolucao.md](ng-nf-devolucao.md) | NF-e de devolução (finalidade 4): campos da NG, NF referenciada, "sem pagamento" (tPag 90) e CFOP de devolução | Antes de mexer em `montarNfeDevolucao` (`src/lib/notagateway/devolucao.ts`), no pagamento, na NF referenciada ou no CFOP de uma devolução |
| [ng-consultar-empresa.md](ng-consultar-empresa.md) | Consultar Empresa: o `cnpj` (conferido com o CNPJ do grupo ao salvar a credencial), o `status`, `dadosObrigatoriosPreenchidos` e `optanteSimplesNacional` (avisos ao salvar), e a numeração da NF-e (`emissaoNFeProduto`: série e próximo número por ambiente) | Antes de mexer em `cadastroDaEmpresaNaNg`, na conferência do CNPJ em `salvarCredencial`, nos avisos de situação e regime, no id da empresa ou na leitura da numeração (`numeracao.ts`, `numeracao-banco.ts`, `situacao-na-ng.ts`) |
| [ng-incluir-alterar-empresa.md](ng-incluir-alterar-empresa.md) | Incluir/Alterar Empresa (`POST /v2/empresas`): o objeto inteiro, o que a doc não diz e como o MOVA grava a série e o próximo número da NF-e | Antes de mexer em `gravarNumeracaoNaNg`, na trava de ambiente da gravação ou em qualquer POST em `/v2/empresas` |
| [ng-logotipo.md](ng-logotipo.md) | Logotipo da empresa na Nota Gateway (`POST .../logo`): formatos, dimensão recomendada e o que o MOVA mediu no DANFE | Antes de mexer no envio da logo, na imagem do DANFE ou no tamanho da logo |

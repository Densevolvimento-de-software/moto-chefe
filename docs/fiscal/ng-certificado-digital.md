# Certificado digital A1 e consulta de distribuição DF-e

Resumo das fontes oficiais para regras de certificado matriz/filial. Para decisões, cite a página da fonte, não este resumo.

## Nota Gateway

- Página: https://docs.notagateway.com.br/v2/reference/vincular-certificado
- `updatedAt`: `2026-06-10T19:11:42.000Z` (conferido em 09/11/2026).
- `POST /v2/empresas/{empresaId}/certificadoDigital` vincula certificado A1 à empresa. Recebe arquivo `.PFX`/`.P12` e senha; respostas documentadas: 200, 400, 401, 403, 500.
- A página não especifica comparação de CNPJ completo nem regra matriz/filial.

## NF-e assinada por certificado da mesma raiz

- [MOC 7.0, Anexo I](https://www.confaz.fazenda.gov.br/legislacao/arquivo-manuais/moc7-anexo-i-leiaute-e-rv.pdf), p. 74, seção 4.1.5, F03: “CNPJ-Base do Emitente difere do CNPJ-Base do Certificado Digital” (rejeição 213). A verificação é de raiz/base do CNPJ.
- Evidência operacional relatada pelo Luis em 09/11/2026: SEFAZ-MG autorizou em homologação NF da filial com A1 da matriz (venda 32247). Produção retornou 245 por cadastro na SEFAZ-MG, fora do MOVA.

## Distribuição DF-e

- [NT 2014.002 v1.40, publicada em julho de 2026](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=uWO2d%2FgTuWg%3D).
- Página 4, seção 3: pessoa jurídica autenticada pelo CNPJ base e pode consultar qualquer CNPJ da empresa (14 posições), “desde que o CNPJ base consultado seja o mesmo do certificado digital”.
- Página 8, seção 3.4.2: informar o CNPJ do interessado; para empresas, o campo permite recuperar DF-e de quaisquer estabelecimentos com um único certificado. Página 11, H04, rejeita quando a base do CNPJ do certificado não é a base do CNPJ consultado (593).
- Consequência: `distDFeInt/CNPJ` deve ser o CNPJ da linha de `cnpjs_grupo` que faz a consulta (um CNPJ por vez); o certificado fornece a autenticação. O A1 matriz não deve fazer o Radar da filial consultar a matriz. A resposta fica gravada no CNPJ que fez a consulta (`nfe_recebidas.cnpj_grupo_id`) e só no grupo dele; o NSU e a janela de 1 hora são guardados por CNPJ (`nfe_dfe_sync`), e a leitura de um CNPJ não mexe na do outro. Duas ressalvas: até a 0259 (PK de `nfe_dfe_sync` por CNPJ), o grupo guarda o estado de um CNPJ só, e o 2º CNPJ recebe `esperando` sem consultar; e a nota já lida no grupo fica no CNPJ que a leu primeiro (o único segue `(grupo_id, chave)`).
- Consumo indevido (656), NT 2014.002 v1.40, p. 14-15, seção 3.11.4.1: “o CNPJ é bloqueado por 1 hora”, e a sequência de NSU é cobrada “para o mesmo CNPJ (14 dígitos – informado na requisição xml)”. O bloqueio é do CNPJ de 14 dígitos informado na requisição, não do certificado: a janela de 1 hora por CNPJ é a medida certa, e ler dois CNPJs de mesma raiz em sequência com o mesmo A1 é seguro. (Trecho conferido no PDF em 15/12/2026.)
- CNPJ inativo (`cnpjs_grupo.ativo = false`) não é consultado na SEFAZ: decisão do Luis em 15/12/2026. As notas que ele já recebeu continuam na lista de Notas Recebidas.

## Onde vive no MOVA

- `src/lib/sefaz/certificado.ts`: lê titular/CNPJ do A1 e salva uma cópia cifrada na linha do CNPJ para o qual o A1 serve (um A1 por CNPJ do grupo: unique em `cnpj_grupo_id` desde a 0239, e gravar o de um CNPJ não toca o do outro).
- `src/lib/certificado-envio.ts`: o envio do A1 pelo painel do CNPJ, em Notas Fiscais (`enviarA1`): papel (só o admin_geral), grupo e CNPJ do pedido (nunca o cookie do grupo ativo), titular, e recusa do A1 vencido. Só guarda no MOVA: a Nota Gateway não recebe o certificado.
- `src/lib/certificado-grupo.ts`: regra pura de raiz igual à do CNPJ alvo + titular entre os CNPJs da mesma Conta.
- `src/lib/certificado-conta.ts`: lista os CNPJs da Conta; o titular vale para o CNPJ alvo só se for CNPJ da Conta com a mesma raiz.
- `src/lib/sefaz/distribuicao.ts`: monta `distDFeInt` com CNPJ interessado e transmite com A1.
- `src/lib/sefaz/sincronizar.ts`: `sincronizarCnpj` lê um CNPJ do grupo por chamada (o escolhido, ou o único do grupo; id de outra Conta, de outro grupo ou inexistente, e CNPJ inativo, são recusados antes da janela e da SEFAZ). Consulta o CNPJ da linha de `cnpjs_grupo`, carrega só o A1 da linha desse CNPJ (sem ele, `sem_certificado`), guarda NSU e janela na linha de `nfe_dfe_sync` dele e grava as notas nesse CNPJ. A PK de `nfe_dfe_sync` segue por grupo até a 0259 (etapa B do #629): até lá o grupo guarda o estado de 1 CNPJ só.

A NT e o MOC não dizem que uma Conta do MOVA deve limitar o certificado a um dos grupos cadastrados; esse limite é a defesa de isolamento do produto.

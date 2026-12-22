# Nota Gateway: classificação tributária do IBS/CBS (`ibsCbs.classificacaoTributaria`)

Resumo escrito à mão: o que a doc oficial diz (com página), o que ela não diz e onde isso vive no MOVA. Cite sempre a página oficial, não este arquivo.

## Fontes lidas em 17/12/2026

- Nota Gateway, [Emitir Nota Fiscal (NF-e)](https://docs.notagateway.com.br/v2/reference/emitir-nota-fiscal-nfe) (`updatedAt` 2026-12-16T20:48:08Z; lida na versão `.md` da mesma página).
- Suporte da Nota Gateway, respostas por mensagem em 16/12/2026 e 17/12/2026. Não é doc oficial e é **provisório**: o suporte disse que é bem provável que mude até janeiro de 2027. Vale até a NG documentar.

## Documentado

A página "Emitir NF-e" traz o grupo `itens[].impostos.ibsCbs` só em exemplos de JSON: um enxuto com `"ibsCbs": { "classificacaoTributaria": "000001" }` e um completo com `situacaoTributaria` (`"011"`), `classificacaoTributaria` (`"011003"`) e as alíquotas de IBS e CBS. A página não diz se o campo é obrigatório nem de onde vem o código.

## O que a doc NÃO diz (resposta do suporte, 16/12/2026)

1. `classificacaoTributaria` é **sempre obrigatória**, também no modelo detalhado. Omitida, a API rejeita a NF-e. Não há valor padrão nem derivação do código.
2. Sem `cbs.aliquota` e as demais alíquotas, a NG calcula sozinha a partir de 01/01/2027, pela classificação. Alíquota enviada não é recalculada nem corrigida; alíquota de teste de 2026 em 2027 é rejeitada pela SEFAZ.
3. O CST do IBS/CBS **não é obrigatório** (17/12/2026): basta a classificação, e a NG preenche o CST sozinha (aparece no JSON e no XML da nota autorizada).
4. Simples Nacional: as exigências novas da reforma entram a partir de 01/03/2027; a NG disse que publica a doc detalhada (17/12/2026).

Não confirmado (o suporte está conferindo com o produto, 17/12/2026): se a rejeição sem classificação no regime normal já vale hoje ou só a partir de 01/01/2027; e o que vale, em 2027, para a devolução de uma venda de 2026 (PIS/COFINS e alíquotas de IBS/CBS).

## Onde vive no MOVA (#907)

- A regra de saída do CNPJ exige a classificação com 6 números: sem ela, `salvarRegraFiscal` (`src/lib/notagateway/regra-fiscal.ts`) recusa e nada é gravado. O MOVA nunca preenche o código sozinho; quem informa é o contador.
- O CNPJ só fica "pronto para emitir" com a classificação na regra (`faltasDe` em `src/lib/notagateway/grupo-emissor.ts`: "sem classificação tributária do IBS/CBS na regra fiscal"). Prévia, transmissão e correção da NF de saída param antes de gravar e de chamar a NG; a lista de Notas fiscais mostra a regra como "Incompleta" e o item que falta.
- A regra de 6 números mora em `src/lib/notagateway/ibscbs.ts`, usada no cadastro da regra, na prontidão e na devolução.
- Devolução: a NF de venda sem a classificação não gera devolução pelo MOVA (`validarCampos` e a prévia em `src/lib/notagateway/devolucao.ts`).
- O CST do IBS/CBS segue opcional na regra (a NG o preenche pela classificação). O MOVA não envia alíquota de IBS/CBS: já está no modo em que a NG calcula.
- `payload.ts` manda o bloco `ibsCbs` quando a regra tem a classificação; com a regra sempre completa, o bloco sempre vai.
- Edição na nota (#851, chave `nf_tributacao_editavel`): `cstIbsCbs` e `classTribIbsCbs` estão em `CAMPOS_EDITAVEIS` (`tributacao-editada.ts`).
  A classificação editada segue obrigatória (vazia ou fora dos 6 números recusa, pela mesma `classificacaoIbsCbsValida`); o CST editado
  aceita 3 números ou vazio, formato tirado do único exemplo da doc com CST (`"011"`), que não o enuncia. Quem troca só a classificação leva o CST vazio
  (`conferirIbsCbs`, decisão do Luis, apoiada na resposta do suporte de que o CST não é obrigatório). O MOVA não afirma que o CST seja os 3
  primeiros números da classificação: a doc só traz um exemplo com CST (`011`/`011003`); o par `000`/`000001` é da regra do MOVA, não da doc. Sem alíquota na edição.

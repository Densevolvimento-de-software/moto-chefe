# 0031. A NF de saída tem tributação própria, editável na emissão

- **Status:** Aceita
- **Data da decisão:** 2026-12-15
- **Fontes:** issue #760; grilling da #760 em 15/12/2026; MOC 7.0, Anexo I
- **Revisa:** [0008](0008-nome-fiscal-literal-da-entrada.md) (só a origem na saída)

## Contexto

A tributação vinha só da regra fiscal do CNPJ e da ficha da moto. Ajustar uma nota exigia mudar a origem, o que alterava também as notas
seguintes e dependia de quem configura.

## Decisão

- A regra e a ficha são o ponto de partida. A edição vale só para a nota e não altera nenhuma das duas, inclusive NCM e CEST. Exceção: a
  moto sem ficha, cujo primeiro preenchimento grava na ficha.
- Editam `admin_geral`, `admin_socio` e `aux_adm`. O vendedor só vê.
- CNPJ sem regra fiscal não para a emissão desses papéis: a tributação é preenchida na nota. A do vendedor para.
- O que é sempre inválido bloqueia; o que pode ser legítimo só avisa ([0011](0011-avise-nao-bloqueie.md)).
- Cada envio registra quem emitiu e o que mudou em relação à regra e à ficha.
- A origem na saída do ADR-0008 vira o valor inicial, editável. O nome literal não muda.
- Entra por liberação gradual ([0022](0022-liberacao-gradual-por-grupo.md)), decidida pelo grupo do CNPJ que emite.

## Por quê

Dá autonomia a quem emite sem que o ajuste de uma nota mude as seguintes, e o registro mostra quem mudou o quê.

## Alternativas descartadas

- **Gravar na regra ou na ficha:** o ajuste de uma nota valeria para todas.
- **Parar o CNPJ sem regra fiscal:** a loja dependeria de quem configura para a primeira nota.
- **Copiar a tributação da última nota:** criaria uma regra que ninguém aprovou.
- **Abrir todos os campos, como no Bling:** ST destacada, redução e desoneração só com caso real e teste em homologação.

## Situação em 2026-12-17

A tributação da nota é resolvida num passo próprio, `tributacaoDaNota` (`src/lib/notagateway/tributacao.ts`), e a montagem do payload só a
escreve no formato da Nota Gateway (#841). A edição dos 5 campos (natureza, CFOP, NCM, CEST e origem) existe atrás da chave
`nf_tributacao_editavel` (#842): o servidor lê o pedido campo a campo, confere, recusa o vendedor e aplica a edição sobre o padrão
(`aplicarEdicao`), sem mexer na regra nem na ficha. O CNPJ sem regra e o registro do que mudou ainda não existem.

Em 2026-12-21 o CST e a classificação do IBS/CBS entram na mesma lista de campos editáveis (#851, versão D2 de 17/12): a classificação
segue obrigatória (6 números), o CST pode ficar vazio, e quem troca só a classificação leva o CST vazio. A alíquota de IBS e CBS não existe
no MOVA: a Nota Gateway a calcula.

Em 2026-12-22 o registro do envio guarda o que mudou (#845), e o CNPJ sem regra emite quando quem administra preenche a tributação na
própria nota, com a chave ligada (#848): natureza, CFOP, CST do ICMS, do PIS e da COFINS e classificação do IBS/CBS são obrigatórios, e
nada grava regra. O vendedor continua parado sem regra.

## Adendo de 2027-01-02: valor do item e pagamentos (#1037)

Quem edita a tributação passa a poder mudar, só naquela nota, o valor do item e as formas de pagamento (trocar, incluir e tirar). Vale a
mesma liberação (`nf_tributacao_editavel`) e os mesmos papéis; o vendedor só vê, e o reenvio dele leva o que a administração editou.

- A venda não muda, nem o caixa, a comissão, o DRE ou o contrato: eles seguem o valor da venda.
- O sistema não confere se o valor declarado é o cobrado. Quem vende e emite responde por ele (decisão do Luis, 02/01/2027), e o registro do
  envio guarda o valor da venda, o da nota e quem emitiu.
- Bloqueia o que a nota não fecha: valor ou pagamento que não seja positivo e no centavo, forma desconhecida e pagamentos que não somem
  exatamente o valor. Pagamento a mais a Nota Gateway lançaria como troco, sem avisar.
- Só o valor do item: desconto, frete e outras despesas ficam de fora. O arquivo contábil segue com o valor da venda.
- Guarda-se na coluna `tributacao_editada`, em `valores`, sem migração. Iguais aos da venda não são edição.

Descartado: mudar o valor da venda para mudar a nota. Isso já se faz em Editar venda, quando o erro é da venda.

## Quando revisar

Se as edições se repetirem para o mesmo CNPJ (sinal de regra errada) ou quando a doc de IBS/CBS chegar.

# 0029. Autopropelido, bike e patinete usam um contrato de venda só

- **Status:** Aceita
- **Data da decisão:** 2026-12-10
- **Fontes:** issue #708 (comentário "Decisões para a implementação"); PR #716 (3ca6debf), revisado
  e liberado pelo Luis

## Contexto

Desde a #503, cada grupo cadastra o contrato de venda por categoria da moto. Venda de bike ou
patinete usava o contrato do grupo para aquela categoria e, sem ele, mostrava aviso e não gerava
contrato. O texto padrão do MOVA chamava o objeto de "autopropelido" e afirmava a dispensa de
registro, emplacamento e CNH.

A #708 pede um modelo só para as três categorias, com o cadastro de autopropelido como ponto único
de configuração e sem reclassificar o catálogo. Na réplica do staging, 6 grupos tinham contrato
próprio de bike, 1 de patinete e nenhum de autopropelido.

## Decisão

- **Uma regra:** venda de autopropelido, bike ou patinete usa o contrato do grupo cadastrado em
  autopropelido, na versão mais nova; sem ele, o texto padrão do MOVA. A regra mora numa função pura
  (`categoriaDoContrato`), e envio, impressão, papel e painel de assinatura decidem por ela.
- **Triciclo, ciclomotor e brinquedo** seguem com contrato próprio, como antes.
- **Contratos antigos de bike e patinete** ficam no banco: não se apagam nem se migram. Deixam de
  valer para vendas novas e aparecem no histórico da tela de Contratos, só para consulta. O servidor
  recusa salvar versão nova nessas categorias.
- **Documento já enviado ou assinado** fica com o HTML congelado no envio (`html_snapshot`).
- **Texto padrão do MOVA:** não chama o objeto de "autopropelido" e condiciona a dispensa de
  registro, licenciamento, emplacamento e CNH às quatro características de fábrica, não à categoria
  do catálogo.

## Por quê

- A categoria do catálogo não decide o enquadramento legal: um texto que afirma "autopropelido" e a
  dispensa de CNH para toda bike ou patinete pode ser falso para o produto vendido.
- Um ponto de configuração evita três textos que divergem com o tempo.
- Não migrar mantém o que cada grupo escreveu e torna o revert imediato: os contratos antigos
  voltam a valer sozinhos.

## Alternativas descartadas

- **Copiar o contrato de bike ou patinete para autopropelido por migração:** grupo com os dois teria
  de escolher um texto por conta própria, e a migração mexeria em dado de cliente sem ele saber.
- **Manter um contrato por categoria:** é o que a #708 pede para acabar.
- **Reclassificar os produtos no catálogo:** fora do pedido; a categoria também serve à NF e ao
  estoque.

## Situação em 2026-12-10

- Na `dev` pelo PR #716; não está na produção.
- O texto revisado do contrato padrão sobe sem esperar o OK do Cesar (decisão do Luis, 2026-12-10).
- O aviso de que o contrato antigo deixou de valer aparece só na tela de Contratos, não no painel da
  venda. Os grupos afetados precisam do aviso nas notas da release.
- Reimprimir uma venda já assinada gera o texto vigente, como já acontecia ao editar o contrato; o
  assinado continua no dossiê.

## Quando revisar

- Um grupo precisar de texto diferente para bike ou patinete.
- O enquadramento legal dessas categorias mudar (Resolução CONTRAN 996/2023 ou o CTB).

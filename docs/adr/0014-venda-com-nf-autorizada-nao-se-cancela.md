# 0014. Venda com NF de saída autorizada em produção não se cancela

- **Status:** Aceita
- **Data da decisão:** 2026-10-08
- **Fontes:** [comentário de triagem da #66](https://github.com/Meu-mova/moto-chefe/issues/66#issuecomment-6065781140);
  issues #73 e #74

## Contexto

Cancelar uma venda apaga a venda, mas a NF de saída autorizada continua valendo na SEFAZ: fica uma
nota válida para uma venda que não existe mais. O cancelamento da NF pela Nota Gateway é assíncrono
(a SEFAZ responde depois e pode recusar) e só é possível dentro do prazo legal. Por isso, não dá
para cancelar a nota e a venda num passo só com garantia de que as duas coisas deram certo.

## Decisão

Enquanto a venda tiver NF de saída autorizada em produção, o "Cancelar venda" recusa e orienta:
dentro do prazo, cancelar a NF antes; fora dele, emitir a NF de devolução. É uma exceção ao
ADR-0011 ("avise, não bloqueie").

Conta a nota viva, não só a autorizada: a que ainda está em emissão pode sair autorizada a qualquer
momento, e a que está com o cancelamento pendente ainda vale. Precisado em 2026-10-09, na
implementação (#66).

## Por quê

O ADR-0011 serve para validação que discorda do usuário. Aqui, o efeito de um aviso ignorado é
fiscal (nota válida para venda inexistente) e difícil de desfazer. Exigir a NF cancelada antes
elimina esse risco usando o cancelamento de NF que a #66 já constrói.

## Alternativas descartadas

- **Só avisar e deixar cancelar** (seguir o ADR-0011): mantém o risco fiscal.
- **Cancelar a NF automaticamente e só depois a venda**: é como os ERPs pesquisados na #74 (Omie,
  Olist, TOTVS Protheus) tratam o pedido com NF, mas exige um estado de "venda em cancelamento" e
  o tratamento da recusa da SEFAZ. Fica para a #74.

## Situação em 2026-10-09

Implementado com a #66: o diálogo do "Cancelar venda" confere a trava ao abrir e mostra a
orientação, e o servidor confere de novo ao confirmar. Só conta nota do MOVA de produção viva; a
NF do Bling continua só com o aviso de que o cancelamento dela é feito no Bling. Fora do prazo, a
venda fica travada até a NF de devolução existir no MOVA (#75), sem saída manual. Cancelar a
venda depois de cancelar a NF ainda apaga o histórico de NF dela (#73).

## Adendo de 2026-10-17: aux_adm (#191)

O `aux_adm` passa a ter o "Cancelar venda" (pedido do Cesar em 16/10), no grupo da loja da venda.
Para ele, a trava é mais larga: além da NF do MOVA viva, recusa também a venda com número de NF
preenchido (`vendas.nota_fiscal_saida`: NF do Bling ou digitada em "Confirmar NF"), com a orientação
de falar com o Cesar. Cancelar a NF do MOVA limpa esse número, então a ordem "cancela a NF, depois
a venda" vale para ele também. Os admins seguem só com a trava deste ADR. A regra fica em
`src/lib/cancelar-venda.ts`.

## Adendo de 2026-12-10: devolução Autorizada libera a venda (#713)

Com a NF de devolução Autorizada, a moto volta à loja e a venda não pode continuar no MOVA. O "Cancelar venda"
é liberado quando a NF de produção viva tem devolução Autorizada, para admin_geral, admin_socio, admin_rede (que
opera como admin_socio) e aux_adm. O aux_adm só libera quando `vendas.nota_fiscal_saida` é o número da NF devolvida (*substituído pelo adendo de 2026-12-11, #746: com `bling_nfe_id` preenchido, não libera*);
NF do Bling ou digitada segue travada. A NF de produção que libera está em Autorizada ou em CancelamentoNegado (a
SEFAZ recusou o cancelamento e a nota segue valendo); em emissão ou em cancelamento em andamento, a trava segue.
Devolução viva em andamento (Enviando, Processando e os demais status que não são mortos nem Autorizada) trava com a
orientação de consultar a devolução. Devolução morta segue a trava acima.

Por quê: a NF de venda não se cancela com devolução viva (#706), e sem o "Cancelar venda" a loja não tem caminho
no MOVA para devolver a moto ao estoque. A devolução Autorizada é a contrapartida fiscal que o Luis aceitou (10/12):
a NF de venda continua válida na SEFAZ depois de a venda sair do MOVA, o risco que este ADR descreve. Esse risco
fica aceito só com a devolução Autorizada. O cancelamento da devolução na Nota Gateway depois disso fica para a #714.
A liberação está atrás da chave `cancelar_venda_devolvida` (ADR-0022), por decisão do Luis: decide pelo grupo da loja da venda.
Chave removida pela #766 (dez/2026): a regra vale para todo grupo.

## Adendo de 2026-12-11: NF do Bling com o número da NF do MOVA (#746)

Quando `vendas.nota_fiscal_saida` tem o número de uma NF do MOVA, duas regras valem:

- **Editar venda não troca o número** enquanto a venda tem NF do MOVA viva de produção. O servidor recusa, e a
  tela trava o campo com a mesma regra. Manter o número e mudar os outros campos segue permitido. Sem NF viva, a
  troca segue como antes.
- **A devolução libera só a NF da venda.** Com `vendas.bling_nfe_id` preenchido, a NF é a do Bling, mesmo com o
  número igual: não libera, e o aux_adm segue travado com o aviso do Bling. Admin segue como antes, sem trava de papel.
- **Número igual ao de NF do MOVA morta ou de homologação conta como Bling ou digitada.** Sem NF viva de produção da
  Conta com esse número, a NF da venda não é a do MOVA: o aux_adm segue travado e o aviso do Bling aparece. Por quê: a
  NF morta ou de homologação não trava nada, e o número pode ter vindo do Bling (`nfDaVendaEhDoBling`, `src/lib/notagateway/status.ts`).
- **Com a NF viva de produção da própria Conta travando a venda, o aviso do Bling não aparece.** A orientação da NF
  (cancelar a NF, cancelamento ou emissão em andamento, devolução em andamento) vem antes, e o aviso só aparece sem essa
  trava. NF de outra Conta não muda o aviso (#536).

Limitação aceita: venda antiga com número do Bling igual ao da NF do MOVA devolvida e sem `bling_nfe_id` gravado
não se distingue da NF do MOVA, e libera. A regra não ganha coluna nova nem migração para isso.

Por quê: sem essas regras, um número repetido liberava o cancelamento para o aux_adm e deixava a NF do Bling viva
com a venda já fora do MOVA. Refs #746.

## Quando revisar

Quando a #74 for decidida.

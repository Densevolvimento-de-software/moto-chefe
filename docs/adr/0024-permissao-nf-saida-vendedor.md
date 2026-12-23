# 0024. Permissão de NF de saída por vendedor: atrás da liberação gradual, em coluna

- **Status:** Aceita
- **Data da decisão:** 2026-12-03 (decisão do Luis)
- **Fontes:** issue #487 (comentário do Luis em 03/12/2026); grilling da #487 em 03/12/2026;
  [ADR-0022](0022-liberacao-gradual-por-grupo.md) (liberação gradual); `AGENTS.md`, seção
  "Liberação gradual" (fiscal fica fora por padrão, salvo decisão do Luis caso a caso)

## Contexto

Só `admin_geral`, `admin_socio` e `aux_adm` emitem a NF de saída (`src/app/(dashboard)/vendas/papeis-nf-saida.ts`).
Em algumas lojas, quem responde pelo grupo quer dar a emissão a vendedores escolhidos. A regra olha só o
papel principal, então um papel extra não dá a permissão.

## Decisão

- A funcionalidade sobe atrás da liberação gradual, começando pelos grupos de Maringá e Londrina. É a
  decisão caso a caso que o `AGENTS.md` prevê para fiscal.
- A permissão é por pessoa: uma coluna em `usuarios`, `not null`, com padrão negado. Nenhum vendedor a tem por padrão.
- Concede e revoga o `admin_socio` do grupo e o `admin_geral`, no cadastro do vendedor em `/admin/usuarios`.
  O controle só aparece com o grupo liberado.
- Libera emitir e ver a NF (PDF e status) das vendas da loja do vendedor. Continuam só com `admin_geral`,
  `admin_socio` e `aux_adm`: cancelar, carta de correção, inutilizar, descartar tentativa, salvar a ficha
  fiscal, editar o CEST, a opção de Bling e o registro de "nota já emitida".
- Libera também concluir (efetivar) o pedido pendente da própria loja, com o grupo liberado (#545). A regra de loja e de liberação vale no servidor, e a tela só mostra o botão que o servidor marcou. Pagamento por transferência segue pedindo aprovação, que o vendedor não tem.
- O reenvio da NF recusada, pelo vendedor, muda só a inscrição estadual do comprador (conservador; a confirmar com
  o Luis, #535). Na denegada (302/303), a IE é o único campo que muda: nome e CPF ficam como estão. NCM e CEST ficam
  com a administração. O servidor recusa antes de gravar qualquer coisa:
  - no reenvio (corrigir): campo do comprador ou da moto que difira do cadastro, campo que o cadastro não tem, e RENAVE,
    transporte, observação ou DIFAL que difiram do que a tela mostrava (observação da tentativa anterior não conta);
  - na emissão nova depois de uma recusa aberta (a última tentativa do ambiente, recusada; a mesma regra da tela):
    RENAVE, transporte, observação e DIFAL, pelo mesmo critério. A tela dessa emissão não manda comprador nem moto,
    então o servidor não confere esses campos.
  Na tela da recusa, o vendedor não edita RENAVE, ano, DIFAL nem transporte: a tela mostra "Para o veículo, o ano da
  nota ou o DIFAL, peça à administração." e desabilita o reenvio quando a venda exige RENAVE, ano ou DIFAL (em todas as telas com
  botão de reenvio: correção, empresa, duplicidade e denegadas). Venda que exige ano: o vendedor não reenvia nem emite de novo depois de uma recusa aberta, nem com o mesmo ano; o servidor recusa qualquer ano, como a tela. Uma recusa antiga, já seguida de outra tentativa, não é aberta. Na emissão nova sem recusa aberta, a tela manda o que está preenchido e o servidor não
  confere esses campos (a confirmar com o Luis).
- A IE do vendedor grava só na venda, não no cadastro do cliente (que é da Conta inteira quando o grupo não está
  liberado). Conservador; a confirmar com o Luis (#535).
- A confirmar com o Luis (#535): ciclomotor (RENAVE exigido). Como o reenvio do vendedor não manda RENAVE, a NF
  recusada de ciclomotor não reenvia por ele ("Ciclomotor sem os dados do veículo (RENAVE)"). Opções: reusar o RENAVE
  já gravado na moto, ou deixar com a administração.
- Desvio aprovado pelo Maestro: na falta de configuração, a emissão pelo MOVA (transmitir e corrigir) diz "Peça à
  administração" a quem não configura (aux_adm e vendedor), sem o caminho da tela de Admin; admin_geral e admin_socio
  seguem com o caminho. O aviso da lista de disponibilidade só vai ao vendedor (`ehVendedor`). Na falta de ficha, só o
  vendedor recebe "Peça à administração"; aux_adm e os admins seguem com "Preencha a ficha antes de transmitir".
  A frase da ficha do vendedor fica a confirmar com o Luis.
- A checagem de A1 e empresa na Nota Gateway vale para o grupo próprio também, com a mensagem do que falta (critério 8
  da #535; Refs #553). Antes só valia para CNPJ de outro grupo.
- Erro da Nota Gateway segue a regra #607 (`docs/agents/review.md`): o cliente devolve a lista documentada, ou `HTTP <status>` (4xx) com os códigos documentados que a tela lê, e `Nota Gateway com erro interno (<status>)` (5xx), com a lista depois, se houver. O corpo cru de um 4xx não vai para a tela, para o motivo gravado nem para o log das notas novas. Vale também para a administração; a #558 segue aberta para o Luis confirmar ou reverter esse corte para quem administra.
- Resíduo aceito pelo Maestro (04/12/2026): notas gravadas antes do corte seguem com o texto cru da NG (prefixo `Nota Gateway recusou a nota:`) e são lidas como estão. Sem máscara de leitura e sem migração. Conferido na produção: 5 notas, todas Negadas; nenhuma linha de `notas_fiscais_saida` nem de `log_acoes` com `empresa_id` de `notagateway_config`; nenhuma com UUID ou token longo.
- Consulta com resposta 200 grava o motivo como a NG devolve, sem o prefixo (A3, a confirmar com o Luis).
- Com o grupo desligado na liberação, o vendedor não emite nem vê a NF das vendas, mesmo com a permissão. Admin segue igual.
- Trocar de loja ou de papel zera a permissão na mesma gravação do cadastro e, se o usuário tinha a permissão, grava `nf_saida_revogada` no log de permissão: na Conta nova e, se o usuário saiu de outra Conta, também na antiga (#534; decisão do Luis, 04/12). Revogar vale na próxima ação, sem a janela de 30 segundos.
- Mover o grupo para outra Conta zera a permissão de NF de quem está nas lojas dele (#534; decisão do Luis, 04/12). O log do movimento (`grupo_movido_de_conta`) grava na Conta de destino, com a contagem `nfSaidaZeradas`; não há log por pessoa.
- Concessão e revogação gravam `permissao_alterada` no log. A NF já guarda quem emitiu (`emitida_por`).
- O botão "Emitir NF" é decidido no servidor, por venda, e a action confere de novo.
- Chave `nf_saida_vendedor` removida pela #1019 (dez/2026), ligada para todos desde 21/12: a permissão por pessoa vale em
  todo grupo, e as frases acima sobre o grupo liberado ou desligado deixam de valer. Venda sem CNPJ emissor (moto de CD
  fora do grupo de entrada): o vendedor com a permissão vê a NF e as notas dela como o admin; emitir segue recusado para
  todos. Vendedor sem loja gravada não recebe a permissão: a tela esconde a caixa e a action recusa com "Escolha a loja
  do usuário".

## Por quê

- A liberação gradual decide onde a função existe. A permissão por pessoa decide quem emite. Uma não
  dá acesso sem a outra.
- Coluna, e não `papeis_extras`: `temPapel()` lê `papeis_extras` como papel (`src/lib/auth.ts`). Um token
  que não é papel viraria papel falso. Não achei escrita de `papeis_extras` em `src/`.
- Não é módulo extra: `modulos_extras` abre item de menu, não a ação de emitir.
- Não é cargo: o cargo é molde da Conta, e a permissão é por pessoa.

## Alternativas descartadas

- Token em `papeis_extras`, sem migração: vira papel falso (ver acima).
- Módulo extra: não alcança a ação de emitir.
- Cargo: é molde da Conta, não é por pessoa.
- Dar o papel `aux_adm` ao vendedor: libera também cancelar e editar venda, bem mais que o pedido.

## Quando revisar

- Se a permissão passar a cobrir cancelar ou inutilizar.
- Se a liberação chegar a todos os grupos: a chave sai da lista (ADR-0022).

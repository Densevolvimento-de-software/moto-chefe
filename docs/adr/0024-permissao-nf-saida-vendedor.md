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
- Libera emitir e ver a NF (PDF e status) das vendas da loja do vendedor. Cancelar, carta de correção e
  inutilizar continuam só com `admin_geral`, `admin_socio` e `aux_adm`.
- Com o grupo desligado na liberação, só a emissão pelo vendedor é recusada. Quem já emite segue igual.
- Trocar de loja ou de papel zera a permissão na mesma gravação do cadastro e, se o usuário tinha a permissão, grava `nf_saida_revogada` no log de permissão: na Conta nova e, se o usuário saiu de outra Conta, também na antiga (#534; decisão do Luis, 04/12). Revogar vale na próxima ação, sem a janela de 30 segundos.
- Mover o grupo para outra Conta zera a permissão de NF de quem está nas lojas dele (#534; decisão do Luis, 04/12). O log do movimento (`grupo_movido_de_conta`) grava na Conta de destino, com a contagem `nfSaidaZeradas`; não há log por pessoa.
- Concessão e revogação gravam `permissao_alterada` no log. A NF já guarda quem emitiu (`emitida_por`).
- O botão "Emitir NF" é decidido no servidor, por venda, e a action confere de novo.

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

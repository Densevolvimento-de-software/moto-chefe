# Comprovante do sinal na demanda — design

## Por quê

Quem marca que recebeu o sinal (entrada) de uma demanda passa a anexar a prova do pagamento:
print/foto do PIX, do cartão ou da transferência e, no dinheiro, a foto do recibo assinado.
Hoje o sinal só gera o recibo impresso pelo próprio MOVA, sem prova de que o dinheiro entrou.

## Objetivos

- Todo sinal novo exige de 1 a 5 arquivos (JPG, PNG, WebP ou PDF, até 10MB cada), qualquer que
  seja a forma de pagamento (dinheiro inclusive).
- Vale nos dois pontos que marcam o sinal: "Já recebi um sinal" no Nova demanda e o botão
  "Marcar sinal" da lista.
- Quem vê a demanda (vendedor, aux_adm, sócios da loja) abre os comprovantes por link assinado
  temporário, a partir da lista de demandas.

## Fora do escopo

- Demandas com sinal já marcado antes da mudança: ficam sem comprovante, sem upload retroativo.
- Trocar ou apagar um comprovante depois de gravado (o admin desmarca e o sinal é marcado de novo).

## Vida útil do comprovante (pedido do Cesar)

Ajuste do plano: a referência sai do banco **na mesma transação** que encerra a demanda (venda,
reserva convertida, reserva cancelada; a baixa apaga a linha). O arquivo no Storage sai pelo cron
diário, que apaga todo arquivo de `demandas/` com mais de 1 hora sem demanda que o aponte. Assim
os três caminhos da venda (`criarVendaTx`, `efetivarPedidoTx`, `cancelarReserva`) só mexem no banco.
Os itens abaixo dizem *quando* a referência sai.

O comprovante só vale enquanto a demanda está aberta. Ele é apagado (arquivo no Storage e
referência na coluna) quando a demanda sai de cena:

- **Dar baixa** (`darBaixaAction`, apaga a demanda): remove os arquivos logo depois de apagar a linha.
- **Venda efetivada com a demanda vinculada** (`vendas/actions.ts`, demanda vira `atendida` com
  `vendaId`): remove os arquivos e zera a coluna logo depois do commit da venda. Falha ao remover
  não derruba a venda.
- **Rede de segurança (cron diário, todos os grupos)**: apaga os arquivos de demanda que não está
  mais aberta e ainda tem comprovante, e arquivos sob `demandas/` sem demanda que os aponte. Atende
  a regra do AGENTS.md de Storage com expiração e limpeza por cron.
- **Demanda vinculada a uma reserva** (vira `atendida` sem venda): o comprovante **fica até a venda**
  (decisão do Cesar). Hoje nada liga a demanda à reserva (a reserva só muda o status da demanda),
  então a migração cria também `demandas.reserva_id` (FK nula para `reservas`), gravado no mesmo
  `update` que a marca `atendida` na reserva. Quando a venda converte a reserva (`status
  'convertida'`), os comprovantes das demandas com aquele `reserva_id` são apagados como na venda
  direta. Reserva **cancelada**: não haverá venda; o comprovante é apagado (chamada minha).
- Cancelar a venda depois não traz o comprovante de volta.
- O cron só apaga de demanda encerrada: baixa (linha já não existe), com `venda_id`, ou com
  `reserva_id` de reserva convertida ou cancelada. Demanda `atendida` por reserva ativa fica.

## Abordagens

- A) Um arquivo por sinal: simples, mas sinal dividido (PIX + dinheiro) obriga a juntar tudo num arquivo.
- **B) Lista de 1 a 5 arquivos por sinal (escolhida pelo Cesar)**: cada forma de pagamento com sua prova.
- C) Tabela própria de anexos: só se justificaria com regra de acesso diferente da do caixa (AGENTS.md).

## Como

- Migração `NNNN_demandas_comprovantes_sinal.sql` (próximo número livre na `dev`, nos PRs
  abertos e no staging): colunas `comprovantes_sinal text[]` e `reserva_id uuid references
  reservas(id)`, ambas nulas, em `demandas`. Demandas atendidas por reserva antes da migração
  ficam com `reserva_id` nulo (não têm comprovante, nada a apagar).
- Bucket privado `comprovantes` (o do caixa), caminho montado no servidor:
  `demandas/<grupoId da loja da demanda>/<timestamp>-<uuid>.<ext>`. Validação de formato e
  tamanho reusa `recusaDoComprovante` (`src/lib/comprovante-caixa.ts`); o montador de caminho e a
  regra "1 a 5" viram função pura testada.
- `criarDemandaAction` e `marcarSinalDemandaAction` recebem os arquivos por `FormData`, conferem
  tudo (permissão, loja, cliente, pagamentos, arquivos) **antes** de subir, sobem e gravam; se a
  gravação falhar, removem os arquivos subidos. Marcar de novo depois de desmarcar substitui a lista.
- Nova action `linkComprovanteSinalAction(demandaId, indice)`: confere login, papel e que a demanda
  é de loja em que o usuário age (mesma frase para outra Conta e inexistente) e devolve link
  assinado de 10 minutos. O caminho nunca vem do navegador.
- Tela: campo de arquivo múltiplo nos dois formulários, com a lista dos escolhidos e botão de
  remover; o botão de confirmar fica desabilitado sem pelo menos 1 arquivo. Na lista, ao lado de
  "Recibo", um link "Comprovante" (ou "Comprovantes (n)") que abre cada arquivo.

## Testes

- Unidade: regra 1–5 arquivos, formato/tamanho, caminho pelo grupo.
- Banco (`test:db`): marcar sinal grava os caminhos; Conta B não obtém link do comprovante da
  Conta A nem marca sinal em demanda dela; pedido forjado sem arquivo é recusado.
- Tela: formulário só habilita com arquivo e envia os arquivos nos dois caminhos.
- `type-check`, `npm test`, `build`; teste no navegador no staging.

## Para o builder decidir

Layout exato do campo de arquivo (seguir o do Novo lançamento de caixa).

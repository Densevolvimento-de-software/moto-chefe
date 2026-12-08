# Comprovante do sinal na demanda — design

## Por quê

Quem marca que recebeu o sinal (entrada) de uma demanda passa a anexar a prova do pagamento:
print/foto do PIX, do cartão ou da transferência e, no dinheiro, a foto do recibo assinado.
Hoje o sinal só gera o recibo impresso pelo próprio MOVA, sem prova de que o dinheiro entrou.

## Objetivos

- Todo sinal novo exige de 1 a 5 arquivos (JPG, PNG, WebP ou PDF, até 10MB cada e até 4MB somados),
  qualquer que seja a forma de pagamento (dinheiro inclusive). O teto da soma vem do limite do corpo
  do pedido na Vercel (~4,5MB); as fotos são comprimidas no navegador para caber.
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

O comprovante só vale enquanto a demanda está aberta. A referência (coluna `comprovantes_sinal`)
sai do banco na mesma gravação que encerra a demanda; o arquivo no Storage fica para o cron:

- **Dar baixa** (`darBaixaAction`): apaga a linha da demanda, e a referência vai junto.
- **Venda efetivada com a demanda vinculada** (`criarVendaTx`, demanda vira `atendida` com
  `vendaId`): zera a coluna na mesma transação da venda. Só a demanda que a venda de fato atendeu.
- **Demanda vinculada a uma reserva** (vira `atendida` sem venda): o comprovante **fica até a venda**
  (decisão do Cesar). A migração cria `demandas.reserva_id` (FK nula para `reservas`), gravado no
  mesmo `update` que a marca `atendida` na reserva. Quando a venda converte a reserva (`criarVendaTx`
  ou `efetivarPedidoTx`, reserva `convertida`), a coluna das demandas com aquele `reserva_id` é
  zerada na mesma transação. Reserva **cancelada** (`cancelarReserva`): não haverá venda; a coluna é
  zerada no cancelamento (chamada minha).
- **Desmarcar o sinal** (admin): zera a coluna junto com `sinal_recebido`.
- **Marcar sinal** só vale em demanda `aberta` e ainda sem sinal (leitura e `update` conferem os
  dois): demanda encerrada não ganha comprovante, e trocar um sinal existente passa pelo desmarcar.
- **Cron diário (todos os grupos)**: lista `demandas/<grupo>/` no bucket e apaga todo arquivo com
  mais de 1 hora que nenhuma demanda aponta. Não olha status de demanda: o que decide é a
  referência. A folga de 1 hora protege o upload que ainda vai ser gravado. Atende a regra do
  AGENTS.md de Storage com expiração e limpeza por cron.
- Cancelar a venda depois não traz o comprovante de volta.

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
  regra "1 a 5, até 4MB somados" (`recusaDosComprovantesSinal`) viram função pura testada.
- Compressão no navegador (`src/lib/comprimir-imagem.ts`, sem dependência): JPG, PNG e WebP
  escolhidos são reduzidos (lado maior até 1600px) e regravados em JPEG 0,8 antes de entrar na
  lista; PDF passa intacto. Sem canvas, com falha ou resultado maior, fica o original. O campo trava
  enquanto comprime.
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

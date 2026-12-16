# Incluir/Alterar Empresa na Nota Gateway

Resumo escrito à mão para a gravação da numeração da NF-e (série e próximo número) pelo MOVA (#628, PR11b). Cite sempre a página oficial, não este arquivo.

- Página oficial: https://docs.notagateway.com.br/v2/reference/incluiralterar-empresa
- `updatedAt` da página na consulta: `2026-11-26T22:18:06.000Z` (consultado em 16/12/2026). Para saber se este resumo está velho: `curl -s https://docs.notagateway.com.br/v2/reference/incluiralterar-empresa.md | head -3`.
- Leitura do mesmo cadastro: [ng-consultar-empresa.md](ng-consultar-empresa.md).

## O que a doc diz

- Descrição: "Insere ou atualiza uma empresa (CNPJ Emissor)." Rota: `POST /v2/empresas`, sem `empresaId` no caminho. Cabeçalhos `Accept` e `Content-Type` com `application/json`; autenticação `Authorization: Basic` (ver [ng-autenticacao.md](ng-autenticacao.md)).
- Corpo: "Objeto JSON completo com os dados da empresa que deseja cadastrar ou atualizar." Os exemplos da página trazem `id`, `cnpj`, `inscricaoEstadual`, `razaoSocial`, `optanteSimplesNacional`, `endereco` e, na NF-e de produto, `emissaoNFeProduto` com `ambienteProducao` e `ambienteHomologacao`, cada um com `sequencialNFe`, `serieNFe` e `sequencialLoteNFe`. Os exemplos de NFC-e e DC-e usam outros blocos (`emissaoNFeConsumidor`, `emissaoDCe`).
- Respostas: 200 com `{ "empresaId": "string" }`; 400 com `{ "Message": "The request is invalid." }`; 401 (código `AUT002`) e 403 (código `AUT001`) com a lista `[{ codigo, mensagem }]`; 500 com o texto "Erro interno do servidor.".

## O que a doc NÃO diz

- Se o POST com `id` altera a empresa que já existe e se sem `id` cria outra: a descrição só diz "insere ou atualiza", e a página não explica qual caso é qual. O MOVA recusa a gravação se o GET não trouxe `id` ou se ele difere do `empresaId` da credencial.
- Se um corpo parcial funciona e o que ele faz com os campos que faltam. A página pede o objeto "completo"; por isso o MOVA envia de volta o objeto que leu, com os campos que a página não cita, e troca só a série e o número do ambiente pedido.
- Quais campos são obrigatórios, os limites de série e de número e o que a NG faz com um número menor que o atual. Os limites que o MOVA usa são os da NF-e: série de 1 a 889 (MOC 7.0, Visão Geral, tabela 2-4; o MOC aceita 0, o MOVA não) e número de 1 a 999.999.999 (MOC 7.0, Anexo I, campo B08).
- Se há controle de versão ou de concorrência: o POST sobrescreve o que estiver lá. Tudo o que mudar na NG entre o GET do MOVA e a chegada do POST se perde: alteração de outra pessoa e também o contador de uma nota emitida nesse intervalo. Ver "O que sobra da corrida".
- Se o POST é imediato: 200 não prova que o cadastro mudou. Por isso o MOVA relê a empresa depois do POST e só trata como gravada a numeração relida igual à pedida (série e número).
- O que `sequencialLoteNFe` faz (volta no GET, a página só o mostra no exemplo). O MOVA o devolve como veio e não o cria num ambiente que ainda não tinha numeração.
- Se o `sequencialNFe` é o próximo número a sair: ver [ng-consultar-empresa.md](ng-consultar-empresa.md), "O que a doc NÃO diz".
- Nenhum POST foi feito pelo MOVA contra a NG para escrever este resumo: o comportamento acima vem da página e do código, não de teste.

## Onde vive no MOVA

- `src/lib/notagateway/client.ts`, `gravarNumeracaoNaNg`: o único POST em `/v2/empresas` do `src/`. Lê a empresa (15 s), confere o CNPJ e o `id`, compara com a numeração que a tela mostrou, chama a conferência do banco, envia o objeto lido com `emissaoNFeProduto.<ambiente>.serieNFe` e `sequencialNFe` trocados (15 s, um POST só, nunca repetido sozinho) e relê. Resultado: `gravada`; `recusada_pela_ng` (POST 4xx, menos 408); `sem_resposta` (POST sem resposta, 408, 5xx ou releitura diferente do pedido: o POST pode chegar depois). O objeto da empresa e a resposta do POST (traz o `empresaId`) não saem dali.
- A trava de ambiente fica nessa função: staging e preview usam o mesmo token da produção, e o corpo leva os dois ambientes. Fora de `VERCEL_ENV === 'production'`, o pedido de produção é recusado sem nenhuma chamada, e o de homologação é recusado, sem POST, se a empresa tem qualquer valor em `ambienteProducao` (inclusive um que o MOVA não lê).
- `src/lib/notagateway/gravar-numeracao.ts`, chamada por `gravarNumeracaoAction` (`admin/notas-fiscais/actions.ts`): só o `admin_geral`; grupo, CNPJ (sempre escolhido, nunca "o único do grupo"), limites, o maior número que o MOVA já usou na série (`ultimaDoMova`), nota em envio no CNPJ (`temNotaEmEnvio`, conferida antes do GET e de novo depois dele, antes do POST) e as frases que pedem confirmação são refeitos no servidor. Cada gravação que chegou ao POST vai ao `log_acoes` como `opcao_grupo_alterada` com `opcao: 'numeracao_nfe'`; o `de` é a numeração que a NG tinha na leitura, nunca o `esperado` que veio do navegador.
- `src/lib/notagateway/numeracao.ts`: as regras puras (limites, trava do maior número, frases, formato da empresa).
- Tela (#628 PR12): `src/app/(dashboard)/admin/notas-fiscais/components/numeracao-cnpj.tsx`, no painel do CNPJ, só para o `admin_geral`. Um cartão por ambiente; cada um manda `gravarNumeracaoAction` com o `esperado` que ele mostra, confere os limites antes com `validarNumeracaoPedida` (só dígitos viram número) e mostra as frases do servidor ao pé da letra: as de confirmação voltam em `confirmado`, e a tela não refaz a regra do maior número nem a do pulo. Action que lança mostra `FRASE_NAO_CONFIRMOU`, porque o POST pode ter saído. Se o painel fechar ou a empresa mudar durante o envio, a gravação segue no servidor e o resultado sai no aviso do canto, com o CNPJ e o ambiente. A releitura depois de gravar está em [ng-consultar-empresa.md](ng-consultar-empresa.md).
- A rejeição 539 na NF de venda (`estoque/components/nfe-recusa.tsx`) depende do papel: o Admin Geral é mandado a esse bloco, no ambiente da nota, e os demais papéis são mandados a pedir a ele (a prévia traz `podeGravarNumeracao`). Na devolução (`vendas/components/devolucao-nf-dialog.tsx`) a frase é uma só para todos os papéis e não lê `podeGravarNumeracao`: pede a um Admin Geral que acerte a numeração em Admin › Notas fiscais, sem dizer o ambiente. Nenhum dos textos promete que gravar resolve a nota recusada: o reenvio mantém o número dela, e a numeração nova vale para as próximas.
- Testes: `src/lib/notagateway/client-numeracao.test.ts`, `numeracao.test.ts` e `numeracao.db.test.ts`.

## O que sobra da corrida

O POST devolve à NG o objeto inteiro como o GET o trouxe, com os **dois** ambientes. O que mudar na NG depois do GET e antes de o POST chegar se perde: o ambiente pedido fica com a série e o número **pedidos**, e o **outro** ambiente, como o resto do cadastro, volta ao valor **lido**. O MOVA fecha o que pode sem tocar na emissão: compara o `esperado` com o GET (duas pessoas, nota emitida com o painel aberto), recusa se há venda ou devolução em envio no CNPJ, nos dois ambientes (antes do GET e de novo antes do POST), refaz a trava do maior número usado, envia um POST só e relê. Não fecha:

- **Nota que começa e termina durante a leitura.** Não estava em envio na checagem de antes e já está final na de depois; a NG leu o contador antes de ela gastar o número. A trava do maior número só a vê se for da mesma série e do mesmo ambiente pedido, e só em produção.
- **Nota que começa depois da última checagem**, entre ela e a chegada do POST.
- **Nota parada em `Processando`**, sem mexida há mais de 15 minutos: as duas checagens a deixam passar (`temNotaEmEnvio`), e ela ainda pode gastar um número.
- **Emissão fora do MOVA** (outro sistema, o painel da NG): o MOVA não tem linha dela, e nenhuma checagem a vê.
- **Duas gravações ao mesmo tempo** (duas pessoas, ou o mesmo clique repetido): as duas leem o mesmo contador, as duas passam pelo `esperado`, e o último POST vale. Se uma grava produção e a outra homologação, o POST da segunda leva a produção como ela a leu e desfaz a primeira.
- **POST atrasado.** Depois de "não deu para confirmar" (tempo esgotado, 408, 5xx ou releitura diferente), o POST ainda pode chegar à NG, até depois de novas notas emitidas.

Efeito, **por dedução, não testado** (nenhum POST foi feito contra a NG): no outro ambiente, o contador volta um ou mais números; no pedido, só repete número se o pedido não passou do que a nota da janela gastou na mesma série. A nota seguinte deve então ser recusada pela SEFAZ por número já usado (539). Pela mesma dedução, nenhuma nota errada é autorizada por isso. Reabrir o painel, conferir os números e gravar de novo acerta as **próximas** notas; a já recusada pode repetir a 539 no reenvio, que mantém o número dela (ver [ng-inutilizar-numeracao.md](ng-inutilizar-numeracao.md)), a conferir em homologação. A frase "Não deu para confirmar a gravação. Reabra o painel e confira os números antes de emitir." existe por causa do POST atrasado.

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
- Se há controle de versão ou de concorrência: o POST sobrescreve o que estiver lá. Entre o GET e o POST do MOVA, uma alteração feita na NG por outra pessoa se perde (janela curta).
- Se o POST é imediato: 200 não prova que o cadastro mudou. Por isso o MOVA relê a empresa depois do POST e só trata como gravada a numeração relida igual à pedida (série e número).
- O que `sequencialLoteNFe` faz (volta no GET, a página só o mostra no exemplo). O MOVA o devolve como veio e não o cria num ambiente que ainda não tinha numeração.
- Se o `sequencialNFe` é o próximo número a sair: ver [ng-consultar-empresa.md](ng-consultar-empresa.md), "O que a doc NÃO diz".
- Nenhum POST foi feito pelo MOVA contra a NG para escrever este resumo: o comportamento acima vem da página e do código, não de teste.

## Onde vive no MOVA

- `src/lib/notagateway/client.ts`, `gravarNumeracaoNaNg`: o único POST em `/v2/empresas` do `src/`. Lê a empresa (15 s), confere o CNPJ e o `id`, compara com a numeração que a tela mostrou, chama a conferência do banco, envia o objeto lido com `emissaoNFeProduto.<ambiente>.serieNFe` e `sequencialNFe` trocados (15 s, um POST só, nunca repetido sozinho) e relê. Resultado: `gravada`; `recusada_pela_ng` (POST 4xx, menos 408); `sem_resposta` (POST sem resposta, 408, 5xx ou releitura diferente do pedido: o POST pode chegar depois). O objeto da empresa e a resposta do POST (traz o `empresaId`) não saem dali.
- A trava de ambiente fica nessa função: staging e preview usam o mesmo token da produção, e o corpo leva os dois ambientes. Fora de `VERCEL_ENV === 'production'`, o pedido de produção é recusado sem nenhuma chamada, e o de homologação é recusado, sem POST, se a empresa tem qualquer valor em `ambienteProducao` (inclusive um que o MOVA não lê).
- `src/lib/notagateway/gravar-numeracao.ts`, chamada por `gravarNumeracaoAction` (`admin/notas-fiscais/actions.ts`): só o `admin_geral`; grupo, CNPJ (sempre escolhido, nunca "o único do grupo"), limites, o maior número que o MOVA já usou na série (`ultimaDoMova`), nota em envio no CNPJ (`temNotaEmEnvio`) e as frases que pedem confirmação são refeitos no servidor. Cada gravação que chegou ao POST vai ao `log_acoes` como `opcao_grupo_alterada` com `opcao: 'numeracao_nfe'`.
- `src/lib/notagateway/numeracao.ts`: as regras puras (limites, trava do maior número, frases, formato da empresa).
- Testes: `src/lib/notagateway/client-numeracao.test.ts`, `numeracao.test.ts` e `numeracao.db.test.ts`.

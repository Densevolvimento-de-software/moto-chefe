# Logotipo da empresa na Nota Gateway

Resumo escrito à mão para o envio da logo do DANFE (#628). Cite sempre a página oficial, não este arquivo.

- Página oficial: https://docs.notagateway.com.br/v2/reference/vincular-logotipo
- `updatedAt` da página na consulta: `2026-11-26T22:18:11.000Z` (consultado em 13/12/2026). Para saber se este resumo está velho: `curl -sL -A "Mozilla/5.0" https://docs.notagateway.com.br/v2/reference/vincular-logotipo.md | head -3`.

## O que a doc diz

- Descrição: "Vincula um logotipo a empresa". Rota: `POST /v2/empresas/{empresaId}/logo`, com `empresaId` no caminho.
- Corpo: "O arquivo da imagem deve ser enviado usando codificação multipart/form-data. Formatos suportados: JPG, PNG e GIF." O campo é `logotipo`, binário.
- "As dimensões recomendadas são de 340X120 pixels." É recomendação, não limite.
- Página v1 "Como inserir a logo na nota fiscal" (https://docs.notagateway.com.br/docs/como-inserir-a-logo-na-nota-fiscal, `updatedAt` 2026-05-28T21:18:59.000Z): "A recomendação de tamanho é de 160 x 130px e o tamanho máximo permitido para a imagem é 64KB." A recomendação de dimensão dela não bate com a da v2 (340X120).
- Autenticação: `Authorization: Basic` com a API key; `Accept: application/json`.
- Respostas da página: 200 (texto "Logotipo vinculada a empresa com sucesso"), 400 (`Message`), 401 (código `AUT002`), 403 (código `AUT001`) e 500 (texto "Erro interno do servidor").
- A página avisa que o "Try it" dá 415 (Unsupported Media Type) e manda testar pelo Postman ou pelo código.

## O que a doc NÃO diz

- Que a logo sai no DANFE. O mapa (`references/mapa-paginas.md`) diz "Logo que sai na nota"; a página não diz isso. O código do envio (`logo-ng.ts`) também afirma, sem fonte escrita na página.
- Que o site entra na imagem: quem desenha o site é o MOVA, não a NG.
- O que a NG faz com imagem fora de 340x120. A página v2 não traz limite de tamanho; ele está na v1, acima.
- Contradição interna: o bloco OpenAPI da mesma página declara `application/json` com `logotipo` binário, e a prosa e o exemplo em C# dizem multipart. O MOVA segue a prosa e o exemplo (multipart).

## O que o MOVA mediu

A caixa fixa (244x79 pt, 3,09:1) e o que a NG escreve junto da logo vêm de medição nos PDFs de DANFEs de homologação e de uma nota real, não da doc. Fonte: `docs/superpowers/specs/2026-10-26-logo-danfe-emitente-design.md:45-52`. Com logo, a NG não escreve razão social nem endereço no quadro do emitente, e a imagem é esticada na caixa.

Um PNG de 213 KB foi recusado com HTTP 400 (`docs/superpowers/specs/2026-10-26-logo-danfe-emitente-design.md:54`). O MOVA respeita os 64 KB da v1: a imagem gerada que passa disso cai para 16 cores e, se ainda passar, é recusada (`MAX_SAIDA`, `src/lib/notagateway/logo.ts:18-19`, `:67` e `:73`).

## Onde vive no MOVA

- `src/lib/notagateway/logo-ng.ts`: o envio multipart (campo `logotipo`), com o status como única mensagem de erro.
- `src/lib/logo-danfe.ts`: escolhe o CNPJ da logo, lê a config dele, confere o CNPJ da NG com o do CNPJ escolhido e grava o registro na linha desse CNPJ.
- `src/lib/notagateway/logo.ts`: as dimensões da imagem que o MOVA gera (976x316).
- Storage (bucket privado `logos-danfe`): `<cnpjGrupoId>/logo.png` (`caminhoLogoDanfe`), uma cópia por CNPJ. Grupo com um CNPJ só (ativo ou não) grava também `<grupoId>/logo.png`, a de antes do #628, até o "sem volta": a versão anterior do MOVA lê só essa. Na miniatura, o legado só vale se o objeto do CNPJ não existe e o grupo tem um CNPJ só; com dois ou mais ele pode ser de qualquer um e não se usa (`caminhosDaLogo`, `linksDasLogos`).
- Testes: `src/lib/notagateway/logo-ng.test.ts` e `src/lib/logo-danfe.db.test.ts`.

# Consultar Empresa na Nota Gateway

Resumo escrito à mão para conferir o CNPJ da empresa ao salvar a credencial. Cite sempre a página oficial, não este arquivo.

- Página oficial: https://docs.notagateway.com.br/v2/reference/consultar-empresa
- `updatedAt` da página na consulta: `2026-11-26T22:17:48.000Z` (consultado em 12/12/2026). Para saber se este resumo está velho: `curl -s https://docs.notagateway.com.br/v2/reference/consultar-empresa.md | head -3`.

## O que a doc diz

- Descrição: "Recupera informações de uma Empresa (CNPJ Emissor)."
- Rota: `GET /v2/empresas/{Id}`. `Id` é "Identificador único da empresa", tipo `string`, no caminho.
- Resposta 200: JSON com o campo `cnpj`, descrito como "CNPJ da empresa" (tipo `string`; exemplo `"string"`).
- Resposta 401: código `AUT002`, "Acesso negado. APIKey invalida...", da própria página.
- A página lista as respostas 200, 400, 401, 403 e 500.

## O que a doc NÃO diz

- Formato do `cnpj`: a página diz só `string`. Não diz se vem com máscara. O MOVA compara só os dígitos (`somenteDigitos`, `src/lib/grupo-cnpj.ts`), então o formato não muda o resultado.
- Qual status vem para um `Id` que não existe: a página não lista 404 nem diz o que a NG responde nesse caso.

## Onde vive no MOVA

- `src/lib/notagateway/client.ts`: `consultarEmpresa` faz o `GET` com o `empresaId` no caminho; `cnpjDaEmpresaNaNg` devolve o `cnpj` e lança se ele faltar.
- `src/lib/notagateway/credencial.ts`: `salvarCredencial` compara o `cnpj` da resposta com o CNPJ do pedido, lido de `cnpjs_grupo` (#628, PR4), não com `grupos.cnpj`.
- Este resumo cobre só o `cnpj`. A mesma consulta devolve o que o MOVA lê para UF e séries (`ufDaEmpresa` e `serieEUfDaEmpresaNaNg` em `client.ts`); esses campos ficam fora daqui.

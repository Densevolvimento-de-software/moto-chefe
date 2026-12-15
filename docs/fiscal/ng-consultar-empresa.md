# Consultar Empresa na Nota Gateway

Resumo escrito à mão para conferir o CNPJ da empresa e ler a situação e o regime dela ao salvar a credencial e a regra fiscal e ao abrir o painel do CNPJ. Cite sempre a página oficial, não este arquivo.

- Página oficial: https://docs.notagateway.com.br/v2/reference/consultar-empresa
- `updatedAt` da página na consulta: `2026-11-26T22:17:48.000Z` (consultado em 13/12/2026). Para saber se este resumo está velho: `curl -s https://docs.notagateway.com.br/v2/reference/consultar-empresa.md | head -3`.

## O que a doc diz

- Descrição: "Recupera informações de uma Empresa (CNPJ Emissor)."
- Rota: `GET /v2/empresas/{Id}`. `Id` é "Identificador único da empresa", tipo `string`, no caminho.
- Resposta 200, campos que o MOVA lê:
  - `cnpj`: "CNPJ da empresa" (`string`).
  - `status` (`string`): "Valores possíveis:"
    - `AguardandoAvaliacao`
    - `EmAvaliacao`
    - `Habilitada`
    - `Desabilitada`

    Não é enum formal (exemplo `"string"`).
  - `dadosObrigatoriosPreenchidos` (`boolean`, padrão `true`): "Indica que todos os dados necessários para iniciar a emissão de notas já foram configurados no cadastro da empresa".
  - `optanteSimplesNacional` (`boolean`, padrão `true`): "Indica se a empresa faz parte do regime tributário Simples Nacional."
- Respostas listadas: 200, 400, 401 (código `AUT002`, "Acesso negado. APIKey invalida..."), 403 e 500.

## O que a doc NÃO diz

- Formato do `cnpj`: a página diz só `string`. Não diz se vem com máscara. O MOVA compara só os dígitos (`somenteDigitos`, `src/lib/grupo-cnpj.ts`).
- Qual status vem para um `Id` que não existe: a página não lista 404.
- O que cada `status` permite: nem se ele bloqueia a emissão.
- Quais são "os dados necessários" de `dadosObrigatoriosPreenchidos`.
- Se os 3 campos podem faltar: o schema da 200 não tem `required`. Ausente ou de outro tipo, o MOVA lê como `null`.
- Que valor tem um campo ausente. O "padrão `true`" acima é o `default` do schema, e isso não quer dizer que a NG manda `true` quando omite o campo. Na OpenAPI 3.1.0, o Schema Object segue o JSON Schema 2020-12 "and do not add any additional semantics" ([4.8.24](https://spec.openapis.org/oas/v3.1.0#schema-object)); lá, o `default` é uma anotação "for documentation and user interface display purposes" (JSON Schema Validation 2020-12, [seção 9](https://json-schema.org/draft/2020-12/json-schema-validation#name-a-vocabulary-for-basic-meta) e [9.2](https://json-schema.org/draft/2020-12/json-schema-validation#name-default)). Em `dadosObrigatoriosPreenchidos`, ler o ausente como `true` ou como `null` dá o mesmo: sem aviso.
- CRT: a página não cita o campo.
- Listar Empresas repete os 3 campos (`status`, `dadosObrigatoriosPreenchidos` e `optanteSimplesNacional`), sem descrever os valores de `status`. Incluir/Alterar traz só `optanteSimplesNacional`.

## Regra do regime (aviso ao salvar a regra)

- Fonte fora desta página: MOC 7.0 (NF-e), Anexo I, NT 2010/010. P. 99, regra N12-20: "Informado CST (id:N12) para CRT (id:C21) igual a 1", rejeição 590. P. 107, regra N12a-10: "Informado CSOSN (id:N12a) para CRT (id:C21) diferente de 1", rejeição 591. As duas são facultativas (a UF escolhe aplicar). P. 13, campo C21 (CRT): "1=Simples Nacional; 2=Simples Nacional, excesso sublimite de receita bruta; 3=Regime Normal".
- Ressalva: o aviso usa `optanteSimplesNacional`, que não separa o CRT 1 do CRT 2 (Simples com excesso de sublimite, p. 13, campo C21). Essa empresa usa CST e recebe o aviso à toa. A frase diz "pode recusar" e manda conferir com o contador.
- Sem `optanteSimplesNacional` na resposta, ou com outro tipo, não há aviso, mesmo com o padrão `true` do schema (ver "O que a doc NÃO diz"): a frase diz "A Nota Gateway diz que a empresa é do Simples Nacional", e a NG não disse.

## Onde vive no MOVA

- `src/lib/notagateway/client.ts`: `cadastroDaEmpresaNaNg` faz o `GET` (via `consultarEmpresa`) e devolve `cnpj`, `status`, `dadosObrigatoriosPreenchidos` e `optanteSimplesNacional`. `dadosDaEmpresaNaNg` (DANFE e carta) não recebe a situação.
- Tempo limite: só `cadastroDaEmpresaNaNg` tem, o mesmo de 15 s da consulta de inutilização (`TEMPO_LIMITE_DA_CONSULTA_MS`); sem resposta, lança `TimeoutError`. O painel do CNPJ a dispara ao abrir, e o Next despacha as Server Actions uma por vez por cliente (`node_modules/next/dist/docs/app/guides/server-actions.md`, "Sequential dispatch on the client"): sem limite, uma NG lenta seguraria o "Salvar" seguinte sem fim. `ufDaEmpresa`, `serieEUfDaEmpresaNaNg` e `dadosDaEmpresaNaNg` seguem sem limite: a emissão não muda. No estouro, cada uso mostra a frase fixa que já mostra para qualquer falha da NG: o salvar da credencial recusa e não grava nada, o da regra já gravou e volta sem o aviso de regime, e o painel mostra `FRASE_CADASTRO_NAO_LIDO`.
- `src/lib/notagateway/credencial.ts`: `salvarCredencial` confere o `cnpj` com o CNPJ do grupo e devolve o aviso de situação, da mesma consulta.
- `src/lib/notagateway/regra-fiscal.ts`: `salvarRegraFiscal` consulta a empresa depois de gravar, só se o CNPJ tem credencial, e devolve o aviso de regime.
- `src/lib/notagateway/situacao-na-ng.ts`, chamada por `situacaoNaNgAction` (`admin/notas-fiscais/actions.ts`): ao abrir o painel de um CNPJ que já tem empresa, o painel lê a NG e mostra o aviso de situação e "Simples Nacional na NG: Sim/Não" (`optanteSimplesNacional`; `null`, a NG não disse, não mostra a linha). É uma leitura por abertura do painel, e outra quando a empresa de um CNPJ que já tinha uma é trocada com o painel aberto; a lista nunca chama a NG. Só `admin_geral` e `admin_socio`, com o grupo e o CNPJ conferidos no servidor. NG fora ou sem resposta: `FRASE_CADASTRO_NAO_LIDO`, e o resto do painel segue.
- `src/lib/notagateway/avisos-cadastro.ts`: as frases e as funções `avisoDaSituacao` e `avisoDoRegime`.
- Fora daqui: UF e séries (`ufDaEmpresa` e `serieEUfDaEmpresaNaNg` em `client.ts`), sem tempo limite.

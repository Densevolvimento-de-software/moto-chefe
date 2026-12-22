# Consultar Empresa na Nota Gateway

Resumo escrito à mão para conferir o CNPJ da empresa e ler a situação, o regime e a numeração da NF-e dela ao salvar a credencial e a regra fiscal e ao abrir o painel do CNPJ. Cite sempre a página oficial, não este arquivo.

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
  - `emissaoNFeProduto` (`object`): "Dados relacionados a emissão de NF-e (Nota fiscal de produto)". Tem um objeto por ambiente, `ambienteProducao` ("Configuração do ambiente de produção.") e `ambienteHomologacao` ("Configuração do ambiente de homologação"), cada um com:
    - `sequencialNFe` (`integer`): "Número inicial de sequência da NF-e para emissão. Em seguida, gerenciaremos essa sequência automaticamente."
    - `serieNFe` (`string`): "Número da série para emissão de NF-e."
- Respostas listadas: 200, 400, 401 (código `AUT002`, "Acesso negado. APIKey invalida..."), 403 e 500.

## O que a doc NÃO diz

- Formato do `cnpj`: a página diz só `string`. Não diz se vem com máscara. O MOVA compara só os dígitos (`somenteDigitos`, `src/lib/grupo-cnpj.ts`).
- Qual status vem para um `Id` que não existe: a página não lista 404.
- O que cada `status` permite: nem se ele bloqueia a emissão.
- Quais são "os dados necessários" de `dadosObrigatoriosPreenchidos`.
- Se os 3 campos podem faltar: o schema da 200 não tem `required`. Ausente ou de outro tipo, o MOVA lê como `null`.
- Que valor tem um campo ausente. O "padrão `true`" acima é o `default` do schema, e isso não quer dizer que a NG manda `true` quando omite o campo. Na OpenAPI 3.1.0, o Schema Object segue o JSON Schema 2020-12 "and do not add any additional semantics" ([4.8.24](https://spec.openapis.org/oas/v3.1.0#schema-object)); lá, o `default` é uma anotação "for documentation and user interface display purposes" (JSON Schema Validation 2020-12, [seção 9](https://json-schema.org/draft/2020-12/json-schema-validation#name-a-vocabulary-for-basic-meta) e [9.2](https://json-schema.org/draft/2020-12/json-schema-validation#name-default)). Em `dadosObrigatoriosPreenchidos`, ler o ausente como `true` ou como `null` dá o mesmo: sem aviso.
- CRT: a página não cita o campo.
- Que o `sequencialNFe` lido seja o **próximo** número a sair. A frase da página diz "número inicial", e o que o MOVA mostra como "próximo número" vem de uma observação: numa empresa, o valor lido passou de 1 para 2 depois do primeiro envio (dezembro de 2026). Não há teste controlado.
- O formato de um ambiente que não foi configurado. Nos backups locais da resposta (só os tipos foram conferidos) ele vem `null`; a página não diz.
- `sequencialLoteNFe` (inteiro): vem na resposta, por ambiente, e a página não o cita.
- Limites de série e de número, e se os campos podem faltar (o schema não tem `required`). O MOVA lê ambiente ausente, `null`, série vazia ou número que não é inteiro positivo como "não configurada" (`null`), nunca como um número inventado.
- Listar Empresas repete os 3 campos (`status`, `dadosObrigatoriosPreenchidos` e `optanteSimplesNacional`), sem descrever os valores de `status`. Incluir/Alterar traz só `optanteSimplesNacional`.

## Regra do regime (aviso ao salvar a regra)

- Fonte fora desta página: MOC 7.0 (NF-e), Anexo I, NT 2010/010. P. 99, regra N12-20: "Informado CST (id:N12) para CRT (id:C21) igual a 1", rejeição 590. P. 107, regra N12a-10: "Informado CSOSN (id:N12a) para CRT (id:C21) diferente de 1", rejeição 591. As duas são facultativas (a UF escolhe aplicar). P. 13, campo C21 (CRT): "1=Simples Nacional; 2=Simples Nacional, excesso sublimite de receita bruta; 3=Regime Normal".
- Ressalva: o aviso usa `optanteSimplesNacional`, que não separa o CRT 1 do CRT 2 (Simples com excesso de sublimite, p. 13, campo C21). Essa empresa usa CST e recebe o aviso à toa. A frase diz "pode recusar" e manda conferir com o contador.
- Sem `optanteSimplesNacional` na resposta, ou com outro tipo, não há aviso, mesmo com o padrão `true` do schema (ver "O que a doc NÃO diz"): a frase diz "A Nota Gateway diz que a empresa é do Simples Nacional", e a NG não disse.

## Onde vive no MOVA

- `src/lib/notagateway/client.ts`: `cadastroDaEmpresaNaNg` faz o `GET` (via `consultarEmpresa`) e devolve `cnpj`, `status`, `dadosObrigatoriosPreenchidos` e `optanteSimplesNacional`. `dadosDaEmpresaNaNg` (DANFE e carta) não recebe a situação.
- Tempo limite, o mesmo de 15 s da consulta de inutilização (`TEMPO_LIMITE_DA_CONSULTA_MS`): `cadastroDaEmpresaNaNg` tem, e `gravarNumeracaoNaNg` o põe no seu GET, no POST e na releitura (ver [ng-incluir-alterar-empresa.md](ng-incluir-alterar-empresa.md)). Sem resposta, `cadastroDaEmpresaNaNg` lança `TimeoutError`; a gravação trata o estouro ela mesma (o GET recusa sem POST, o POST e a releitura decidem entre `gravada` e `sem_resposta`). O painel do CNPJ dispara `cadastroDaEmpresaNaNg` ao abrir, e o Next despacha as Server Actions uma por vez por cliente (`node_modules/next/dist/docs/app/guides/server-actions.md`, "Sequential dispatch on the client"): sem limite, uma NG lenta seguraria o "Salvar" seguinte sem fim. `ufDaEmpresa`, `serieEUfDaEmpresaNaNg` e `dadosDaEmpresaNaNg` seguem sem limite: a emissão não muda. No estouro, cada uso mostra a frase fixa que já mostra para qualquer falha da NG: o salvar da credencial recusa e não grava nada, o da regra já gravou e volta sem o aviso de regime, e o painel mostra `FRASE_CADASTRO_NAO_LIDO`.
- `src/lib/notagateway/credencial.ts`: `salvarCredencial` confere o `cnpj` com o CNPJ do grupo e devolve o aviso de situação, da mesma consulta.
- `src/lib/notagateway/regra-fiscal.ts`: `salvarRegraFiscal` consulta a empresa depois de gravar, só se o CNPJ tem credencial, e devolve o aviso de regime.
- Numeração: `cadastroDaEmpresaNaNg` devolve também `numeracao: { Producao, Homologacao }`, cada um `{ serie, proximoNumero }` ou `null` (`numeracaoDaEmpresa`, `src/lib/notagateway/numeracao.ts`), lida da mesma consulta, sem chamada a mais. Essa leitura não escreve nada; quem grava a numeração é `gravarNumeracaoNaNg` (`POST /v2/empresas`, ver [ng-incluir-alterar-empresa.md](ng-incluir-alterar-empresa.md)).
- `src/lib/notagateway/situacao-na-ng.ts`, chamada por `situacaoNaNgAction` (`admin/notas-fiscais/actions.ts`): com o painel de um CNPJ que tem empresa aberto, o painel lê a NG e mostra o aviso de situação e "Simples Nacional na NG: Sim/Não" (`optanteSimplesNacional`; `null`, a NG não disse, não mostra a linha). É uma leitura por abertura do painel, outra quando a empresa é cadastrada ou trocada com o painel aberto e outra depois de cada gravação da numeração (detalhe na linha seguinte); a lista nunca chama a NG. Só `admin_geral` e `admin_socio`, com o grupo e o CNPJ conferidos no servidor. NG fora ou sem resposta: `FRASE_CADASTRO_NAO_LIDO`, e o resto do painel segue. A mesma leitura devolve `faltaNumeracao` (a NG não tem numeração no ambiente da credencial; falso sem credencial) e, só ao `admin_geral`, `numeracao` dos dois ambientes (`numeracao-banco.ts`): série e próximo número da NG, o maior número que o MOVA já usou na série (vendas e devoluções em qualquer situação, faixas inutilizadas pendentes ou autorizadas) e, em produção, o maior número por série do acervo do Bling (`nfe_bling_arquivo`: o CNPJ e a série saem da chave de 44 números, a Conta do grupo da linha). Erro do banco nessas consultas some com o dado, sem esconder o que a NG respondeu.
- Tela da numeração (`admin/notas-fiscais/components/numeracao-cnpj.tsx`, #628 PR12): o painel mostra os números dessa leitura ao `admin_geral`, em dois cartões, e lê a NG de novo, em silêncio, depois de cada gravação e depois da recusa que traz a numeração que a NG tem agora (uma `situacaoNaNgAction`, sem desmontar os cartões, para não apagar o que a pessoa digitou no outro cartão, na regra ou na credencial). Se a releitura falhar, ficam os números que a resposta devolveu. O topo do painel diz "Falta: numeração." para o `admin_geral` (o `atual` nulo do ambiente da credencial, já com o que ele gravou) e para o sócio (`faltaNumeracao`); lendo, leitura que falhou ou CNPJ sem empresa não é falta. O selo da lista e as faltas da emissão não mudam.
- `src/lib/notagateway/avisos-cadastro.ts`: as frases e as funções `avisoDaSituacao` e `avisoDoRegime`.
- Fora daqui: UF e séries (`ufDaEmpresa` e `serieEUfDaEmpresaNaNg` em `client.ts`), sem tempo limite.
- A prévia da NF (#843): `ufERegimeDaEmpresa` lê a UF e `optanteSimplesNacional` na mesma consulta, e a prévia devolve `regime` (`simples`, `normal` ou nulo quando a NG não diz) para a tela ordenar os códigos do ICMS e avisar CST ou CSOSN do outro regime. O servidor não confere regime: a nota sai.

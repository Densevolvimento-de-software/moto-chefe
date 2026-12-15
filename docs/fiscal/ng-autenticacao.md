# Autenticação na Nota Gateway (token da API)

## O que a doc diz

[Autenticação](https://docs.notagateway.com.br/v2/reference/autentica%C3%A7%C3%A3o) (`updatedAt` 2026-11-26): "A API utiliza um Token Básico para autenticação. Este token deve ser incluído no cabeçalho Authorization de cada requisição"; exemplo `Authorization: Basic <your-access-token>`. "O token é uma string segura e única, emitida para a sua aplicação"; a chave é vista e gerenciada no Dashboard da Nota Gateway. Lido em 12/12/2026. A etapa 3 da mesma página, "**3. Proteja o Token**: Armazene o token de forma segura, preferencialmente em variáveis de ambiente ou em um gerenciador de segredos, para evitar acessos não autorizados.", é o que apoia guardar o token na variável `NOTAGATEWAY_TOKEN` (#628).

## O que a doc NÃO diz

- **Formato do token** (tamanho, caracteres aceitos): a página diz só "string segura e única". O MOVA tira espaço e quebra de linha da variável `NOTAGATEWAY_TOKEN` e não confere o formato nem o tamanho (desde o #628 não há checagem ao salvar; token de API em header de autenticação é ASCII sem espaço, token68 da RFC 7235). Decisão: #126. A página aponta o artigo "como obter sua API Key" (https://atendimento.notagateway.com.br/kb/pt-br/article/222600).

## Onde vive no MOVA

- Header: `src/lib/notagateway/client.ts`, função `chamar` (`Authorization: Basic ${cfg.token}`), e `src/lib/notagateway/logo-ng.ts` (envio da logo). O token vem da variável `NOTAGATEWAY_TOKEN`, lida na chamada por `tokenDaNotaGateway` (`src/lib/notagateway/token.ts`) e normalizada em `src/lib/token-colado.ts` (a mesma do Mercado Pago, #51). Não é mais lido do banco (#628).
- Sem a variável, a emissão recusa com a frase de configuração do servidor (não é falta de cadastro) e nada é gravado nem consultado. No pedido de inutilização, a falta da variável grava o pedido como sem configuração, com a frase no motivo (`inutilizar.ts`, `recusar(STATUS_SEM_CONFIGURACAO, c.erro)`), como já acontecia com a falha de leitura.
- Não há gravação do token: o admin_geral salva só o id da empresa do CNPJ (`salvarCredencial` em `src/lib/notagateway/credencial.ts`). A coluna `notagateway_config.token` fica anulável até o PR19.
- Tela: `/admin/notas-fiscais` (`painel-cnpj.tsx`, o painel de cada CNPJ); não há campo de token, e `credencial-tela.ts` só diz se a empresa está cadastrada.

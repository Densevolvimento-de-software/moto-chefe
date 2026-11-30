# Avaliação de atendimento por venda

Data: 2026-11-30 · Pedido do Cesar · Status: rascunho para aprovação

## Intenção

Depois de cada venda de moto, o cliente avalia o atendimento que recebeu. O Cesar quer uma medida
curta e comparável do atendimento de cada vendedor (e, agrupando, de cada loja), para ter ciência
de como o cliente está sendo atendido e onde o time está fraco.

O MOVA **não envia nada**. Ele gera um link por venda; o Aux. Administrativo copia o link e manda
para o cliente pelo canal que quiser (WhatsApp, e-mail). O **vendedor nunca vê o link** da
venda — senão ele mesmo poderia responder ou escolher para quem mandar.

## Objetivos

- Um link público por venda, gerado sob demanda pelo Aux. Adm ou pelos sócios.
- O cliente abre sem login e responde **10 itens em escala de 1 a 5**, mais um comentário
  opcional, numa tela só. Responde uma vez.
- A nota da avaliação (média dos 10 itens) vai **inteira para o vendedor da venda**.
- Relatório para sócios e Aux. Adm: média por vendedor, por loja (agrupando as vendas da loja) e
  por item, taxa de resposta, comentários e cada resposta com cliente e venda.
- O vendedor vê as **próprias** médias, sem nome de cliente.

## Não-objetivos

- Envio automático (WhatsApp, e-mail, SMS) do link.
- Perguntas editáveis pela tela, outras pesquisas (oficina, pós-venda) ou construtor de pesquisas.
- Nota separada da loja: a loja aparece só como agrupamento das notas dos vendedores dela.
- Levar o cliente ao Google depois de responder (ver "Anti-objetivos").
- Avaliação de venda de peça/OS: só venda de moto (tabela `vendas`).

## Anti-objetivos (seria fracasso mesmo funcionando)

- O vendedor conseguir o link da própria venda — por tela, action, busca, log, histórico ou
  resposta de API.
- O vendedor conseguir ligar uma nota a um cliente (nome, CPF, número da venda, data exata).
- Uma Conta ver avaliação, link ou venda de outra Conta.
- Uma mesma venda receber duas respostas, ou alguém adivinhar o link de outra venda.
- Puxar para o Google só quem deu nota alta (proibido pelo Google; ver
  `docs/produto/avaliacoes-google.md`). Por isso esta pesquisa não termina no Google.

## O questionário (fixo, aprovado pelo Cesar)

Título: "Como foi seu atendimento com {primeiro nome do vendedor}?" com o nome da loja acima.

| # | Item |
|---|------|
| 1 | Fui bem recebido e tratado com atenção |
| 2 | Conhecia bem os modelos e os dados técnicos |
| 3 | Entendeu o que eu precisava |
| 4 | Explicou com clareza a garantia e os serviços do pós-venda |
| 5 | Na entrega técnica, explicou como funciona a moto e os cuidados que ela precisa |
| 6 | Loja limpa, organizada e agradável |
| 7 | Fui atendido sem demora |
| 8 | A moto foi entregue no prazo combinado |
| 9 | A moto foi entregue em perfeito estado |
| 10 | Eu indicaria esta loja para um amigo |

Escala 1 a 5 em cada item, todos obrigatórios. Comentário livre opcional (até 1.000 caracteres).
Nota da avaliação = média simples dos 10 itens, com uma casa decimal na tela.

## Abordagens consideradas

- **A) Avaliação própria do MOVA, 10 perguntas fixas no código — escolhida pelo Cesar.** Tabela
  nova com uma linha por venda; página pública no molde de `/avaliar/[codigo]`. Simples, rápida,
  médias saem direto das colunas. Trocar pergunta exige mudança no código.
- B) Construtor de pesquisas (perguntas cadastradas pela tela). Flexível, mas dobra o trabalho e
  quebra a comparação entre meses quando alguém troca uma pergunta. Ninguém precisa disso hoje.
- C) Formulário externo (Google Forms) com a venda pré-preenchida. Dados fora do MOVA, sem garantia
  de uma resposta por venda e sem como esconder o link do vendedor. Descartada.

## Desenho

### Dados

Tabela nova `avaliacoes_atendimento` (migração SQL à mão, próxima numeração após checar PRs
abertos; hoje a última é `0212`). Não há tabela que guarde a mesma coisa:
`documentos_assinatura` tem token e venda, mas é documento assinado (snapshot, hash, destino
obrigatórios); `avaliacoes_google_*` são dados do Google. O comentário da migração diz isso.

Colunas:

- `id uuid pk`
- `grupo_id uuid not null` → `grupos` (regra do repo: toda tabela nova tem grupo); `loja_id uuid
  not null` → `lojas`. Ambos copiados da venda no servidor.
- `venda_id uuid not null unique` → `vendas` — uma avaliação por venda.
- `codigo text not null unique` — o segredo do link.
- `gerado_por uuid not null` → `usuarios`; `gerado_em timestamptz not null default now()`.
- `respondida_em timestamptz null`.
- `nota_1 … nota_10 smallint null`, cada uma com `check (nota_n between 1 and 5)`, e um check que
  exige todas preenchidas quando `respondida_em` não é nulo.
- `comentario text null` com `check (char_length(comentario) <= 1000)`.

O vendedor **não** é copiado: a nota vai para o `vendas.vendedor_id` atual (se a venda for corrigida
para outro vendedor, a avaliação acompanha a correção).

Segue a 0187: sem `GRANT` para `anon`/`authenticated`, sem policy; o acesso é só pelo servidor.

### Código do link

Aleatório, sem relação com o número da venda. Usar ≥ 128 bits (`randomBytes(16)` em base64url,
22 caracteres) — o link vai por mensagem, não é digitado nem gravado em tag, então não há motivo
para o código curto das plaquinhas. Os tokens de assinatura repetem `randomBytes(32)…base64url`
inline em três lugares; extrair um gerador comum em `src/lib` e usar aqui (regra de não
duplicar). Até onde der, os três lugares antigos passam a usar o gerador — se aumentar demais o
PR, fica para uma issue à parte.

### Gerar o link (na venda)

- Onde: nova aba **"Avaliação"** no `DetalhesVendaDialog` (`vendas/components/detalhes-venda-dialog.tsx`),
  ao lado de Resumo / Pagamento / Assinatura / Histórico.
- Quem vê a aba e chama a action: `admin_geral`, `admin_socio`, `aux_adm` (contando
  `papeisExtras` via `temPapel`). Quem não tem esses papéis não vê a aba.
- **Quem é o vendedor da venda não vê nem gera o link daquela venda, mesmo sendo aux_adm.**
  (Chamada do Claude, proposta ao Cesar e não contestada: o Aux. Adm também vende.)
- Action `gerarLinkAvaliacaoAction(vendaId)`: checa login e papel no início; carrega a venda com
  `vendaEmQueAge` (escopo de Conta/loja no `where`); recusa se `usuario.id === venda.vendedorId`;
  se já existe linha para a venda, devolve a mesma; senão cria. `grupo_id`/`loja_id` saem da venda,
  `gerado_por` da sessão — nada vem do navegador além do `vendaId`.
- Estados na aba:
  - sem link → botão **"Gerar link de avaliação"**;
  - pendente → o link, botão **Copiar** e "Gerado por X em dd/mm";
  - respondida → data da resposta, nota média, as 10 notas e o comentário.
- O link não aparece na tabela de vendas, na busca, no histórico/log da venda nem em nenhuma
  resposta de action acessível ao vendedor. O log de ações registra "gerou link de avaliação"
  **sem** o código.

### A página do cliente

- Rota pública `/avaliacao/[codigo]` (página, não redirect). `/avaliar` já é das plaquinhas do
  Google. Incluir `avaliacao` na exclusão do matcher em `src/middleware.ts`.
- Mostra: nome da loja, "Como foi seu atendimento com {primeiro nome}?", os 10 itens com botões
  1–5 grandes (uso no celular), comentário opcional e **Enviar**. Nada de CPF, valor, modelo ou
  sobrenome. Marca/identidade: nome da loja/grupo vindo do banco, cores só pelas variáveis do
  `globals.css` (nada de marca MotoChefe escrita no código).
- Envio: action pública valida o código, as 10 notas (inteiros 1–5) e o comentário, e grava com
  `update … where codigo = $1 and respondida_em is null` — se não atualizou nenhuma linha, já foi
  respondida. Monta o update campo a campo.
- Código inexistente, venda apagada: mensagem neutra "Link inválido ou expirado".
- Já respondida: "Obrigado! Já recebemos sua avaliação."
- O link não expira enquanto não for respondido (chamada do Claude: uso único já basta).
- Dá para gerar link de qualquer venda existente, inclusive anteriores à funcionalidade (chamada
  do Claude).
- Abuso: o código de 128 bits torna adivinhar inviável; a escrita é única por venda. Não há
  limitador genérico no repo e não será criado aqui.

### Relatório (sócios e Aux. Adm)

- Tela nova **Gestão → "Avaliações de atendimento"** (`/admin/avaliacoes-atendimento`),
  registrada em `ITENS` de `src/lib/navegacao.ts` para `admin_geral`, `admin_socio`, `aux_adm`.
  Vale para o grupo ativo no seletor; Aux. Adm limitado às lojas que já pode ver hoje.
- Filtros: mês (padrão: mês atual) e loja (todas / uma).
- **O mês é o da data da venda** (chamada do Claude): assim "respondidas X de Y vendas" fecha com
  as vendas do mês, e a resposta que chega depois entra no mês certo.
- Blocos:
  1. Resumo: vendas do mês, links gerados (e % das vendas), respondidas e taxa (respondidas ÷
     vendas).
  2. Por vendedor: vendas, **vendas sem link**, nº de avaliações, nota média, pior item (média
     mais baixa). Vendas sem link aparecem em destaque.
  2b. **Vendas sem link no mês**: lista (venda nº, data, cliente, vendedor, loja) com atalho para
     abrir a venda e gerar o link. Regra combinada com o Cesar: **todo cliente recebe o link**;
     esta lista é a cobrança dessa regra, porque um link mandado só para quem ficou satisfeito
     distorce a nota e impede comparar vendedores.
  3. Por loja: o mesmo, agrupando as avaliações das vendas da loja.
  4. Média de cada um dos 10 itens.
  5. Respostas: data, venda nº, cliente, vendedor, loja, nota e comentário (admins veem o
     cliente; é para quem gere).
- Quem gera o link e vê o relatório: os papéis acima e quem `podeAgirNaLoja` já deixa agir na
  loja da venda (inclui `admin_rede` em grupo liberado, como no resto da venda). `fabrica` não
  entra. (Chamada do Claude: segue a regra de venda existente.)
- **Aux. Adm que também vende** (chamada do Claude, pelo anti-objetivo): nas linhas das vendas em
  que ele é o vendedor, o relatório esconde cliente, nº da venda e data, e a aba "Avaliação"
  daquela venda não aparece para ele. As notas dele entram nas médias normalmente.

### O que o vendedor vê

- Card **"Minha avaliação de atendimento"** no `/dashboard`, para quem tem papel `vendedor`
  (inclusive como função acumulada), com filtro de mês: nº de avaliações, nota média e média de
  cada item.
- Comentários: só o texto, sem data, venda, cliente ou loja, em ordem aleatória (chamada do
  Claude, proposta ao Cesar).
- **Mínimo de 3 avaliações no mês** para o card mostrar qualquer número ou comentário; abaixo
  disso aparece "Ainda poucas avaliações neste mês (N)". Com 1 avaliação a média seria a nota
  exata de um cliente que ele sabe quem é (chamada do Claude).
- Nunca há link, código ou nome de cliente na consulta que alimenta o card — a query só seleciona
  as notas e o comentário.

### Venda cancelada

"Cancelar venda" apaga a venda (`apagarVendaTx` em `src/lib/apagar-venda.ts`). A transação passa a
apagar a linha de `avaliacoes_atendimento` da venda antes do `DELETE` em `vendas` (chamada do
Claude: a avaliação de uma venda que deixou de existir sai das médias). FK sem cascade, seguindo o
padrão de tratar tudo explicitamente ali.

## Restrições do repositório

- Nasce de issue com o Luis (`LuisCarlos-SE`) como responsável; PR para `dev` com `Refs #N`.
- Commits e PR sem co-autoria de IA.
- Isolamento entre Contas: filtro de Conta no `where` de toda leitura; teste de banco provando que
  a Conta B não lê nem gera link para venda da Conta A.
- Teste de banco com pedido forjado: vendedor chamando `gerarLinkAvaliacaoAction` na própria venda
  recebe recusa; action pública com notas fora de 1–5, campos a mais ou segunda resposta não grava.
- Sem cor hardcoded; nada de `db:generate`/`db:migrate`; migração aplicada na produção no passo da
  release.
- Tela nova (página do cliente, aba na venda, relatório, card) só vai para o código com protótipo
  aprovado pelo Luis no desktop e no celular (`docs/agents/review.md`).
- Rota nova entra em `ITENS` (`navegacao.ts`); rodar `npm run e2e:acesso:local` antes da release.
- Testes novos entram na lista do `package.json` (`test` ou `test:db`).

## Quem tem a funcionalidade: só a MotoChefe (decisão do Cesar)

O MOVA atende outras Contas; esta avaliação é **só da MotoChefe**. Para não escrever nome de
cliente no código (regra #460), ela nasce **desligada para todo grupo** e é ligada grupo a grupo:

- Coluna nova `grupos.avaliacao_atendimento_ativa boolean not null default false`, no mesmo
  padrão de `aux_adm_pode_forcar_conciliacao` (migração 0203). Nenhuma migração liga grupo pelo
  nome: o Cesar liga nos grupos da MotoChefe pela tela.
- Onde liga: interruptor no topo de `/admin/avaliacoes-atendimento`, só para `admin_geral` e
  `admin_socio`, valendo para o grupo ativo (chamada do Claude).
- Desligado no grupo: a aba "Avaliação" não aparece nas vendas das lojas dele, a action de gerar
  recusa, o card do vendedor some, e o relatório mostra só o interruptor (para os sócios) — o
  item de menu continua visível aos sócios para eles poderem ligar.
- A checagem usa o grupo **da loja da venda**, não o grupo ativo da sessão.
- Link já gerado continua respondível se o grupo for desligado depois (chamada do Claude: o
  cliente já recebeu a mensagem).
- As 10 perguntas ficam fixas no código: são texto genérico de atendimento em loja de motos, e só
  aparecem em grupo ligado. Se outra Conta quiser a avaliação um dia, as perguntas passam para o
  banco por grupo — fora deste trabalho.

## O que fica para quem constrói

- Layout exato da aba, do card e do relatório, seguindo os componentes existentes.
- Divisão em PRs (sugestão: 1) migração + gerador de código + gerar link na venda + página
  pública; 2) relatório; 3) card do vendedor).

# 0027. Rede, grupo, loja e CNPJ: o grupo não tem CNPJ, a loja tem

- **Status:** Aceita
- **Data da decisão:** 2026-12-09
- **Fontes:** reunião de 2026-12-08 e decisões do Luis de 2026-12-09 (Handoff 01, "Estrutura
  organizacional e fiscal", fora do repo); ADRs [0018](0018-conta-acima-do-grupo.md),
  [0019](0019-admin-rede-acesso-entre-contas.md), [0022](0022-liberacao-gradual-por-grupo.md) e
  [0026](0026-grupo-com-varios-cnpjs-e-cd.md); migração `0227_cnpjs_grupo.sql` (#626, PR #642);
  spec #624
- **Revisa:** [0018](0018-conta-acima-do-grupo.md) (a Conta se chama Rede nas telas) e
  [0026](0026-grupo-com-varios-cnpjs-e-cd.md) (o CNPJ deixa de ser do grupo e vem com a loja)

## Contexto

O ADR-0026 separou o grupo do CNPJ: o grupo ganhou uma lista de CNPJs e cada loja aponta para um
deles. A migração 0227 (na produção desde 2026-12-09) só expandiu o banco: `grupos.cnpj` continua
obrigatório, e o código ainda lê o CNPJ e a configuração fiscal pelo grupo. Ficaram em aberto como
se cria um grupo (com um CNPJ obrigatório ou com um "tipo" de grupo) e se duas lojas podem estar no
mesmo CNPJ.

Na produção (2026-12-09: 28 grupos, 40 lojas, 28 CNPJs), 3 grupos vendem por um CNPJ só em várias
lojas (15 lojas no total), e há Redes com uma loja por CNPJ, de raízes iguais (matriz e filial) ou
diferentes. Nas telas, "Conta" também se confunde com conta bancária e conta a pagar.

## Decisão

A estrutura é **Rede → Grupo → Loja → CNPJ**.

- **Rede é a Conta** (ADR-0018): o cliente do MOVA, com um ou mais grupos; cada grupo é de uma Rede
  só. Não é um nível novo. O nome "Conta" vira "Rede" só nas telas, nos e-mails e nos documentos; no
  código e no banco continua `contas` e `conta_id`. O isolamento por Conta (ADR-0018) e o papel
  `admin_rede` (ADR-0019) não mudam.
- **O grupo não tem CNPJ.** É a operação (lojas, CD, estoque, equipe e listas) e é criado só com o
  nome. Não existe "tipo" de grupo. Um grupo pode juntar lojas de CNPJs com raízes iguais ou
  diferentes, e o CNPJ não decide em que grupo a loja fica.
- **A loja tem exatamente um CNPJ ativo**, informado no cadastro da loja: um CNPJ que o grupo já usa
  ou um novo. Lojas do mesmo grupo podem dividir o mesmo CNPJ.
- **O mesmo CNPJ não pode estar em dois grupos**, nem em duas Redes. A trava é do banco.
- **O CD é a exceção:** não tem CNPJ, não vende nem reserva (ADR-0026).
- **Uma loja fica em um grupo só.** Loja em dois grupos, ou em duas Redes, está fora.
- **Matriz e filial só importam para o fiscal** (o A1 da matriz serve à filial, ADR-0026). Não criam
  hierarquia nem permissão.
- **A NF de saída continua pelo CNPJ que comprou a moto** (CNPJ de entrada, #552 e ADR-0026), mesmo
  vendida em loja de outro CNPJ. O contrato e os documentos da venda saem no nome do CNPJ da loja
  que vendeu.
- **A visão continua por grupo** (ADR-0007 e ADR-0018): quem vê o grupo troca entre todas as lojas
  dele pelo filtro de lojas, qualquer que seja o CNPJ de cada loja.
- **CNPJ da loja** é o nome do conceito no negócio e nas telas (antes, "CNPJ do grupo"). No banco, é
  a tabela `cnpjs_grupo` (0227), e cada loja aponta para uma linha dela (`lojas.cnpj_grupo_id`).
  `grupos.cnpj` e os campos fiscais do grupo saem no fim (#636), depois de o código ler tudo pelo
  CNPJ.

## Por quê

- **O CNPJ é da loja** porque o fisco enxerga o estabelecimento; o grupo é como a Rede organiza a
  operação e não precisa bater com o fisco.
- **Lojas dividindo CNPJ:** é como Redes operam hoje. Exigir um CNPJ por loja pediria CNPJs de
  filial que o MOVA não tem, e que talvez nem existam, e pararia a migração.
- **CNPJ único entre grupos:** o mesmo CNPJ em dois grupos faria a credencial, o A1 e as buscas pelo
  CNPJ (conciliação, banco) acharem o grupo errado (#639).
- **Sem tipo de grupo:** com o CNPJ na loja, "grupo de um CNPJ" e "grupo de vários" são o mesmo
  grupo com lojas diferentes. Um tipo só criaria regra para mudar de tipo.
- **Rede só nas telas:** o nome tira a confusão com conta bancária e conta a pagar para quem usa, e
  as telas já o usam no papel "Admin de Rede". Trocar no código e no banco mexeria em dezenas de
  arquivos e em migrações já aplicadas, sem mudar nada para quem usa. A operadora de cartão Rede
  aparece só nas telas de maquininha e conciliação; nas frases, ela é a "operadora Rede".

## Alternativas descartadas

- **Um CNPJ próprio por loja, sem compartilhar** (texto inicial da regra): quebra os grupos que
  vendem por um CNPJ em várias lojas.
- **CNPJ por loja só para grupos com a Liberação gradual ligada:** regra condicional, só no app, sem
  trava no banco.
- **Tipo de grupo escolhido na criação, ou grupo que nasce com um CNPJ obrigatório:** ver "Por quê".
- **Rede como nível novo acima da Conta:** mexeria no isolamento por Conta (clientes, catálogos e
  usuários) sem necessidade atual.
- **Trocar "Conta" por "Rede" também no código e no banco.**
- **CD apontando para um CNPJ do grupo:** esse CNPJ não seria usado em nenhuma NF.

## Situação em 2026-12-09

- Banco: a 0227 já tem `cnpjs_grupo`, `lojas.cnpj_grupo_id` (CD sem CNPJ) e
  `motos.cnpj_entrada_id`, preenchidos na produção. Falta a trava de CNPJ único entre grupos; a
  produção não tem CNPJ repetido entre grupos (conferido em 2026-12-09), e nenhuma moto está sem
  CNPJ de entrada.
- Código: ainda lê o CNPJ e a configuração fiscal pelo grupo. A mudança segue as fatias da spec
  #624 (#626 a #637), atrás da Liberação gradual `grupo_varios_cnpjs` (exceção fiscal do ADR-0022,
  decidida no ADR-0026).
- Telas: o cadastro ainda pede o CNPJ no grupo, e "Conta" ainda aparece.
- Fora deste ADR (decidir depois): permissões por Rede, grupo e loja; transferência de loja entre
  grupos (loja que divide o CNPJ não leva o CNPJ junto); ciclo de vida das entidades; troca do CNPJ
  de uma loja preservando o histórico fiscal.

## Quando revisar

- Uma Rede precisar da mesma loja em dois grupos, ou de dois CNPJs ativos na mesma loja.
- O fisco ou a Nota Gateway exigir CNPJ próprio para cada loja.
- O mesmo dono com várias Redes precisar de administração comum entre elas.
- O CD precisar vender ou ter CNPJ.

-- Open Finance por conta (#634, ADR-0028): uma linha por conta do mcp.ai que a URL do grupo já trouxe. Só expande:
-- nenhum código lê nem grava esta tabela ainda, e nenhuma tela de hoje muda. As respostas do PIX e de Despesas
-- por conta entram nas próximas frentes.
-- Tabela própria, e não reuso de open_finance_contas_despesa (0202): o "Não" precisa de linha, a linha exige
-- inicio_em, e não há lugar para custo do PIX nem para quem respondeu.

-- A FK composta (grupo_id, conta_id) prova no banco que o grupo é da Conta da linha. Para isso grupos ganha
-- unique (id, conta_id), como cnpjs_grupo_id_grupo_key (0227). É constraint, não coluna: os select() de grupos não mudam.
alter table grupos add constraint grupos_id_conta_id_key unique (id, conta_id);

-- on delete cascade, como cnpjs_grupo (0227): grupo apagado leva as respostas, e as contas dele deixam de travar
-- as outras linhas. on update cascade: mover o grupo para outra Conta (#554) leva as linhas junto, na mesma transação,
-- porque as contas são do grupo, como o PIX e as despesas dele.
create table open_finance_contas (
  id                 uuid primary key default gen_random_uuid(),
  -- Conta da Rede, como em grupos. O id da conta no mcp.ai é conta_mcpai (texto), não este.
  conta_id           uuid not null references contas(id),
  grupo_id           uuid not null,
  conta_mcpai        text not null,
  banco              text not null,
  tipo               text not null,
  final              text,
  titular_documento  text,
  vista_em           timestamptz not null,
  ausente_desde      timestamptz,
  despesa            boolean not null default false,
  despesa_desde      date,
  pix                boolean not null default false,
  pix_custo_taxa     numeric(8,6) not null default 0,
  -- Conta que já está em dois grupos hoje: cada flag isenta só a sua trava (PIX ou Despesas).
  legado_pix         boolean not null default false,
  legado_despesa     boolean not null default false,
  respondido_em      timestamptz,
  respondido_por     uuid references usuarios(id) on delete set null,
  criado_em          timestamptz not null default now(),
  constraint open_finance_contas_grupo_conta_fkey foreign key (grupo_id, conta_id) references grupos (id, conta_id) on update cascade on delete cascade,
  constraint open_finance_contas_grupo_conta_mcpai_key unique (grupo_id, conta_mcpai),
  -- Nenhum espaço em branco (tab e quebra de linha também): o id do mcp.ai não passa pelo ID_VALIDO do PIX, e 'X' com tab
  -- no fim seria outro id para as travas abaixo. Vazio também recusa.
  constraint open_finance_contas_conta_mcpai_valido check (conta_mcpai <> '' and conta_mcpai !~ '[[:space:]]'),
  constraint open_finance_contas_tipo_check check (tipo in ('corrente', 'poupanca', 'cartao')),
  -- Últimos dígitos como o banco mostra, com dígito verificador; nunca o número inteiro.
  constraint open_finance_contas_final_check check (char_length(final) <= 8),
  -- CPF (11) ou CNPJ (14) só com números: o titular é o que compara com cnpjs_grupo na trava entre Redes.
  constraint open_finance_contas_titular_documento_check check (titular_documento ~ '^([0-9]{11}|[0-9]{14})$'),
  -- Fração, não percentual: 0,10 é o teto de 10%.
  constraint open_finance_contas_pix_custo_taxa_check check (pix_custo_taxa >= 0 and pix_custo_taxa <= 0.10),
  -- Regra da issue: conta nova fica fora do PIX e de Despesas até alguém responder.
  constraint open_finance_contas_resposta_check check (respondido_em is not null or (not pix and not despesa))
);

-- Trava entre grupos, cada uma por si. O id da conta no mcp.ai é global, então vale entre Contas também.
-- A conta legado sai só da trava da sua flag: a outra trava continua valendo para ela. Quem cobre o resto dela é o código.
create unique index open_finance_contas_conta_mcpai_despesa_key on open_finance_contas (conta_mcpai)
  where despesa and not legado_despesa;
create unique index open_finance_contas_conta_mcpai_pix_key on open_finance_contas (conta_mcpai)
  where pix and not legado_pix;

-- Sem GRANT nem policy: o app lê e grava pelo Drizzle. Mesmo padrão de open_finance_contas_despesa (0202) e cnpjs_grupo (0227).
alter table open_finance_contas enable row level security;

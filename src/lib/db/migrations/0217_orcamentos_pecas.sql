-- #424 (orçamento de peças, 3a): o orçamento gravado, com número próprio por grupo.
--
-- Por que 3 tabelas e não vendas_pecas ("Tabela também", AGENTS.md): vendas_pecas/vendas_pecas_itens têm
-- numero de numero_venda_seq (global), vendedor, forma e valor de pagamento NOT NULL e caixa automático, e a
-- venda alimenta caixa, DRE e estoque. Orçamento não é receita, não baixa estoque, tem número por grupo e some
-- em 7 dias; afrouxar cinco colunas da venda para guardar isso arriscaria a rotina das lojas.
--   orcamentos_pecas          1 linha por orçamento (tudo o que é 1:1 é coluna, inclusive o emitente congelado,
--                             para reabrir e reimprimir igual).
--   orcamentos_pecas_itens    1:N; o preço é o do momento (descricao e valor_unitario).
--   orcamentos_pecas_numeracao contador por grupo que só sobe. Não é max(numero)+1: a limpeza (3d) apaga
--                             orçamentos, e o número do último apagado voltaria a ser usado por outro cliente.
-- Os 7 dias contam de alterado_em (a edição recomeça o prazo): uma só data, sem coluna de prazo.
-- Sem GRANT e sem policy: o app lê e grava pelo Drizzle (a 0187 confere).

create table orcamentos_pecas_numeracao (
  grupo_id uuid primary key references grupos(id),
  ultimo   integer not null check (ultimo >= 1)
);

create table orcamentos_pecas (
  id             uuid primary key default gen_random_uuid(),
  grupo_id       uuid not null references grupos(id),
  loja_id        uuid not null references lojas(id),
  numero         integer not null check (numero >= 1),
  cliente_nome   text check (cliente_nome is null or char_length(cliente_nome) <= 120),
  razao_social   text not null,
  loja_nome      text not null,
  loja_endereco  text not null,
  criado_em      timestamptz not null default now(),
  criado_por     uuid not null references usuarios(id),
  alterado_em    timestamptz not null default now(),
  alterado_por   uuid not null references usuarios(id),
  constraint orcamentos_pecas_grupo_numero_key unique (grupo_id, numero),
  -- Alvo da chave composta dos itens: o item não aponta para orçamento de outro grupo.
  constraint orcamentos_pecas_id_grupo_key unique (id, grupo_id)
);

create table orcamentos_pecas_itens (
  id             uuid primary key default gen_random_uuid(),
  orcamento_id   uuid not null,
  grupo_id       uuid not null,
  peca_id        uuid not null references pecas_catalogo(id),
  posicao        integer not null check (posicao between 0 and 99),
  descricao      text not null,
  quantidade     integer not null check (quantidade between 1 and 9999),
  valor_unitario numeric(10,2) not null check (valor_unitario between 0 and 999999.99),
  constraint orcamentos_pecas_itens_orcamento_posicao_key unique (orcamento_id, posicao),
  constraint orcamentos_pecas_itens_orcamento_fkey
    foreign key (orcamento_id, grupo_id) references orcamentos_pecas(id, grupo_id) on delete cascade
);

alter table orcamentos_pecas_numeracao enable row level security;
alter table orcamentos_pecas enable row level security;
alter table orcamentos_pecas_itens enable row level security;

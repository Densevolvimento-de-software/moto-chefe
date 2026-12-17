-- Mensalidade por loja, contração (ADR-0028, #704). A 0256 pôs as travas por loja (uma cobrança por loja e competência, uma adesão por
-- loja, uma ficha por loja); aqui saem as três por grupo, que deixavam o grupo com uma ficha e uma cobrança por mês. Depois dela, um
-- grupo com várias lojas que pagam tem a ficha e a cobrança de cada uma, que é o que a junção (#637) deixa. O gatilho que preenche a
-- loja da cobrança gravada sem ela (grupo de uma loja só) continua: quem grava por grupo segue servido, e com 2+ lojas pagantes o
-- NOT NULL recusa. Limita a fila de consultas se uma transação aberta segurar uma dessas tabelas.
set local lock_timeout = '5s';

-- Conferência antes: sem as travas por loja, tirar as por grupo deixaria a cobrança duplicável. (A unique por loja e competência é
-- constraint e tem índice de mesmo nome; as outras duas são índices.)
do $$
declare faltam text;
begin
  select string_agg(t.nome, ', ' order by t.nome) into faltam
  from (values ('mensalidades_loja_competencia'), ('mensalidades_uma_adesao_por_loja'), ('adesoes_mova_loja_id_unico')) t(nome)
  where not exists (select 1 from pg_indexes i where i.indexname = t.nome and i.schemaname = current_schema());
  if faltam is not null then
    raise exception '0257: faltam as travas por loja da 0256 (%)', faltam;
  end if;
end $$;

alter table mensalidades drop constraint mensalidades_grupo_competencia;
drop index mensalidades_uma_adesao_por_grupo;
drop index adesoes_mova_grupo_id_unico;

-- As três que saíram eram os únicos índices começados por grupo_id nestas tabelas, e as consultas por grupo seguem (cobranças abertas do
-- layout a cada página, ligação das fichas, cron, vínculo da ficha ao grupo). Sem estes, viram varredura da tabela.
create index mensalidades_grupo_id_idx on mensalidades (grupo_id);
create index adesoes_mova_grupo_id_idx on adesoes_mova (grupo_id) where grupo_id is not null;

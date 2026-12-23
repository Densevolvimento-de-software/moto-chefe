-- Stubs do Supabase para aplicar o schema-baseline.sql num Postgres puro: o banco
-- descartável do job `validar` (.github/workflows/migracoes.yml). Nunca rode isto num
-- projeto Supabase, que já tem tudo abaixo de verdade.
--
-- Só o que o baseline e o app usam: os papéis do Supabase (policies `TO authenticated`),
-- `auth.uid()` (funções de permissão) e `auth.users`. Migração nova que mexa em `storage.*`
-- ou em tabelas do `auth` falha no CI até este arquivo ganhar o stub correspondente.

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;

-- Permissões que o Supabase dá por padrão aos seus papéis no schema public. Sem elas,
-- o teste de banco não enxerga o que um login acessa num projeto Supabase de verdade.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;

CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

-- Como no Supabase: o usuário vem das claims do JWT, que o teste define com set_config.
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid
$$;

-- Só as colunas que os testes de banco usam (e-mail em admin/usuarios, data de cadastro nos comunicados).
-- A troca de senha em admin/usuarios grava também encrypted_password e raw_user_meta_data, que não estão aqui.
CREATE TABLE auth.users (
  id                 uuid PRIMARY KEY,
  email              text,
  email_confirmed_at timestamptz,
  created_at         timestamptz,
  updated_at         timestamptz
);

-- Só as colunas que as migrações usam ao criar bucket (INSERT INTO storage.buckets ...).
CREATE SCHEMA storage;
CREATE TABLE storage.buckets (
  id                 text PRIMARY KEY,
  name               text NOT NULL,
  public             boolean DEFAULT false,
  file_size_limit    bigint,
  allowed_mime_types text[]
);

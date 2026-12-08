create or replace function crm.test_with_public_table()
returns boolean language sql stable security definer set row_security = off as $$
  select exists (select 1 from public.motos);
$$;

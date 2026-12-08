create or replace function crm.test_nonexistent()
returns boolean language sql stable security definer set row_security = off as $$
  select exists (select 1 from crm.nonexistent_table);
$$;

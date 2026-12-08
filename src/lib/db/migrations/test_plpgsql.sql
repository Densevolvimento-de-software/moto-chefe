create or replace function crm.test_plpgsql()
returns boolean language plpgsql stable security definer set row_security = off as $$
begin
  return exists (select 1 from crm.nonexistent_plpgsql);
end;
$$;

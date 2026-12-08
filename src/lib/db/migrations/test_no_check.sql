set check_function_bodies = off;

create or replace function crm.test_no_check()
returns boolean language sql stable security definer set row_security = off as $$
  select exists (select 1 from crm.no_check_table);
$$;

set check_function_bodies = on;

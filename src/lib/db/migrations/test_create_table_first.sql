create table if not exists crm.memberships_test (
  id uuid primary key,
  organization_id uuid,
  user_id uuid,
  role text
);

create or replace function crm.test_with_memberships_test()
returns boolean language sql stable security definer set row_security = off as $$
  select exists (select 1 from crm.memberships_test);
$$;

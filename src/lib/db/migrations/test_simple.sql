create or replace function crm.is_org_member_test(p_org uuid)
returns boolean language sql stable security definer set row_security = off as $$
  select true;
$$;

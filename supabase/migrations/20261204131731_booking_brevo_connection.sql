begin;
create table public.booking_brevo_connection(
 id boolean primary key default true check(id),
 key_fingerprint text,
 account_email text,
 account_name text,
 api_connected boolean not null default false,
 sender_verified boolean not null default false,
 domain_verified boolean not null default false,
 contact_count integer check(contact_count>=0),
 campaign_count integer check(campaign_count>=0),
 last_checked_at timestamptz,
 resource_errors jsonb not null default '[]' check(jsonb_typeof(resource_errors)='array'),
 error_code text,
 checked_by uuid references public.crm_user_roles(user_id)
);
insert into public.booking_brevo_connection(id) values(true);
alter table public.booking_brevo_connection enable row level security;
revoke all on public.booking_brevo_connection from public,anon,authenticated;
grant all on public.booking_brevo_connection to service_role;
comment on table public.booking_brevo_connection is 'Whitelisted Brevo connection health only. API credentials are stored exclusively in Edge Function secrets.';
commit;

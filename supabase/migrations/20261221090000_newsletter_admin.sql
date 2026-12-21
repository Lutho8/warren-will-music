-- Newsletter admin token (hash only) + Brevo double opt-in template id.
create table if not exists public.newsletter_admin_state(id int primary key default 1 check (id=1), token_hash text not null, doi_template_id int);
alter table public.newsletter_admin_state enable row level security;
revoke all on public.newsletter_admin_state from anon, authenticated;
do $$ declare t text:=encode(extensions.gen_random_bytes(32),'hex'); begin
 if exists(select 1 from vault.secrets where name='newsletter_admin_token') then update vault.secrets set secret=t where name='newsletter_admin_token';
 else perform vault.create_secret(t,'newsletter_admin_token','WarrenWill newsletter admin endpoint'); end if;
 insert into public.newsletter_admin_state(id,token_hash) values(1,encode(extensions.digest(t,'sha256'),'hex')) on conflict(id) do update set token_hash=excluded.token_hash;
end $$;
alter table public.newsletter_admin_state add column if not exists list_id int;

-- Customer nurture emails for website rental requests (confirm / checklist / thanks).
-- A random scheduler token lives in Vault; only its hash is stored. No service-role key in the HTTP queue.
create table if not exists public.rental_nurture_state(id int primary key default 1 check (id=1), token_hash text not null);
alter table public.rental_nurture_state enable row level security;
revoke all on public.rental_nurture_state from anon, authenticated;
create index if not exists equipment_bookings_source_idx on public.equipment_bookings ((rental_details->>'source'));
do $schedule$
declare job_token text:=encode(extensions.gen_random_bytes(32),'hex');
begin
 if exists(select 1 from vault.secrets where name='rental_nurture_token') then
  update vault.secrets set secret=job_token where name='rental_nurture_token';
 else
  perform vault.create_secret(job_token,'rental_nurture_token','Restricted equipment rental nurture scheduler');
 end if;
 insert into public.rental_nurture_state(id,token_hash) values(1,encode(extensions.digest(job_token,'sha256'),'hex'))
  on conflict(id) do update set token_hash=excluded.token_hash;
 if exists(select 1 from cron.job where jobname='rental-nurture') then perform cron.unschedule('rental-nurture'); end if;
 perform cron.schedule('rental-nurture','*/15 * * * *',$job$
 select net.http_post(url:='https://tqwaepvdsvyyfgtlurkm.supabase.co/functions/v1/equipment-rental',
 headers:=jsonb_build_object('Content-Type','application/json','x-rental-nurture-token',(select decrypted_secret from vault.decrypted_secrets where name='rental_nurture_token')),
 body:='{"action":"nurture_job"}'::jsonb,timeout_milliseconds:=60000);
 $job$);
end $schedule$;

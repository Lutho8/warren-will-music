-- Cookie-free visitor statistics: daily totals only. No IP address, visitor ID, user agent or timestamp is stored.
create table if not exists public.site_stats(
  day date not null, event text not null, page text not null, source text not null default '', campaign text not null default '',
  device text not null default '', detail text not null default '', hits integer not null default 0,
  primary key(day,event,page,source,campaign,device,detail));
alter table public.site_stats enable row level security;
revoke all on public.site_stats from anon, authenticated;
grant select,insert,update on public.site_stats to service_role;
create or replace function public.site_stats_hit(p_event text,p_page text,p_source text,p_campaign text,p_device text,p_detail text)
returns void language plpgsql set search_path='' as $$
declare d date := (now() at time zone 'Europe/Berlin')::date; s text := p_source; c text := p_campaign;
begin
  -- Free-text values are capped so junk traffic cannot grow the table without limit.
  if (select count(*) from public.site_stats where day=d) > 2000 then s := 'other'; c := ''; end if;
  insert into public.site_stats values(d,p_event,p_page,s,c,p_device,p_detail,1)
  on conflict(day,event,page,source,campaign,device,detail) do update set hits=public.site_stats.hits+1;
end $$;
revoke all on function public.site_stats_hit(text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.site_stats_hit(text,text,text,text,text,text) to service_role;

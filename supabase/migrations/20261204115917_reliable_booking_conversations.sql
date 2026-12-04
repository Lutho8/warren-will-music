-- Shared booking conversations remain server-only. No browser table grants.
begin;
alter table public.booking_mail_messages drop constraint booking_mail_messages_state_check;
alter table public.booking_mail_messages add constraint booking_mail_messages_state_check check(state in ('sending','sent','received','uncertain','failed','bounced'));
alter table public.booking_mail_messages add column attachment_warnings jsonb not null default '[]';
create index booking_mail_message_id on public.booking_mail_messages(message_id) where message_id is not null;
create unique index booking_mail_one_dispatch on public.booking_mail_messages(opportunity_id) where direction='outbound' and state in ('sending','uncertain');

create table public.booking_mail_sync_state(
 mailbox text primary key, uid_validity text, last_uid bigint not null default 0,
 lease_id uuid, lease_until timestamptz, last_started_at timestamptz, last_success_at timestamptz,
 last_error text, more_waiting boolean not null default false, job_token_hash text, schedule_enabled boolean not null default false
);
insert into public.booking_mail_sync_state(mailbox) values('booking@warrenwilliam.de');
create table public.booking_mail_processed(mailbox_key text primary key, message_id text, result text not null, created_at timestamptz not null default now());
create table public.booking_mail_unmatched(
 mailbox_key text primary key, sender text not null, subject text not null, received_at timestamptz not null,
 status text not null default 'pending' check(status in ('pending','linked','ignored')), opportunity_id uuid references public.opportunities(id)
);
create table public.booking_mail_checks(
 id uuid primary key, created_by uuid not null references public.crm_user_roles(user_id), created_at timestamptz not null default now(),
 state text not null check(state in ('sending','waiting','passed','uncertain','failed')), message_id text not null,
 received_at timestamptz, result jsonb not null default '{}'
);
alter table public.booking_mail_sync_state enable row level security;
alter table public.booking_mail_processed enable row level security;
alter table public.booking_mail_unmatched enable row level security;
alter table public.booking_mail_checks enable row level security;
revoke all on public.booking_mail_sync_state,public.booking_mail_processed,public.booking_mail_unmatched,public.booking_mail_checks from public,anon,authenticated;
grant all on public.booking_mail_sync_state,public.booking_mail_processed,public.booking_mail_unmatched,public.booking_mail_checks to service_role;

create function public.booking_mail_lease(token uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare s booking_mail_sync_state;
begin
 update booking_mail_sync_state set lease_id=token,lease_until=now()+interval '2 minutes',last_started_at=now()
 where mailbox='booking@warrenwilliam.de' and (lease_until is null or lease_until<now()) returning * into s;
 if s.mailbox is null then return jsonb_build_object('busy',true);end if;
 return to_jsonb(s)-'job_token_hash';
end $$;
revoke all on function public.booking_mail_lease(uuid) from public,anon,authenticated;
grant execute on function public.booking_mail_lease(uuid) to service_role;

create or replace function public.booking_mail_finish(p jsonb,actor uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare o opportunities;c contacts;iid uuid:=(p->>'id')::uuid;stamp timestamptz:=(p->>'created_at')::timestamptz;
 incoming boolean:=p->>'direction'='inbound';bounce boolean:=coalesce((p->>'bounce')::boolean,false);latest timestamptz;
begin
 if not exists(select 1 from crm_user_roles where user_id=actor and active and role in ('management','artist')) then raise exception 'Booking management access required.';end if;
 select x.* into o from opportunities x join contacts y on y.id=x.contact_id where x.id=(p->>'opportunity_id')::uuid and y.assigned_to='team' for update of x;
 if o.id is null then raise exception 'Shared prospect required.';end if;
 select * into c from contacts where id=o.contact_id;
 select max(created_at) into latest from interactions where contact_id=c.id and channel<>'dashboard';
 if incoming then
  if exists(select 1 from booking_mail_messages where mailbox_key=p->>'mailbox_key' or (message_id=p->>'message_id' and nullif(p->>'message_id','') is not null)) then return jsonb_build_object('duplicate',true);end if;
  insert into booking_mail_messages(id,opportunity_id,direction,sender,recipient,subject,body_text,state,message_id,reply_to_message_id,mailbox_key,attachment_ids,attachment_warnings,created_by,created_at)
  values(iid,o.id,'inbound',coalesce(nullif(p->>'sender',''),c.email),'booking@warrenwilliam.de',left(p->>'subject',300),left(p->>'body_text',30000),case when bounce then 'bounced' else 'received' end,p->>'message_id',p->>'reply_to_message_id',p->>'mailbox_key',array(select jsonb_array_elements_text(coalesce(p->'attachment_ids','[]'))::uuid),coalesce(p->'attachment_warnings','[]'),actor,stamp);
  if bounce then update booking_mail_messages set state='bounced',error_code='delivery_failed' where id=nullif(p->>'bounce_for_id','')::uuid and opportunity_id=o.id and direction='outbound';end if;
 else
  update booking_mail_messages set state='sent',message_id=p->>'message_id',sent_copy_saved=coalesce((p->>'sent_copy_saved')::boolean,false),error_code=null where id=iid and opportunity_id=o.id and state in ('sending','uncertain');
  if not found then raise exception 'Outgoing email claim missing.';end if;
 end if;
 insert into interactions(id,contact_id,channel,direction,summary,logged_by,created_at)
 values(iid,c.id,'email',case when incoming then 'inbound'::direction else 'outbound'::direction end,case when bounce then '[delivery failed] ' when incoming then '[reply received] ' else '[email sent] ' end||left(p->>'subject',250),'agent',stamp) on conflict(id) do nothing;
 update opportunities set last_touch=(select max(created_at) from interactions where contact_id=c.id and channel<>'dashboard') where id=o.id;
 -- Historical imports must not overwrite a newer conversation or its planned action.
 if latest is null or stamp>=latest then
  update opportunities set last_touch=stamp,
   pipeline_stage=case when do_not_contact or c.opt_out_at is not null or pipeline_stage in ('Do not contact','Not interested','Qualified') then pipeline_stage when incoming and not bounce then 'Replied' when bounce then pipeline_stage else 'Contacted' end,
   follow_up_date=case when do_not_contact or c.opt_out_at is not null or pipeline_stage in ('Do not contact','Not interested') then null when incoming then (now() at time zone 'Europe/Berlin')::date else nullif(p->>'follow_up_date','')::date end,
   next_step=case when bounce then 'Review delivery failure in Conversation; verify the address before retrying.' when incoming then 'Review the new reply in Conversation and agree the next booking step.' else 'Check for a reply, then follow up with a specific booking question.' end,updated_at=now() where id=o.id;
 end if;
 update booking_lead_research set version=version+1,updated_at=now() where opportunity_id=o.id;
 insert into crm_audit(actor,action,entity_id,details)values(actor::text,case when bounce then 'booking_email_bounced' when incoming then 'booking_email_received' else 'booking_email_sent' end,iid::text,jsonb_build_object('opportunity_id',o.id));
 return jsonb_build_object('id',iid);
end $$;

-- Explicit, versioned research updates never replace actual contacts, permissions,
-- drafts, pipeline stages or communication history with third-party CSV claims.
create function public.booking_research_merge(p jsonb,actor uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare r booking_lead_research;patch jsonb; k text;
begin
 if not exists(select 1 from crm_user_roles where user_id=actor and active and role in ('management','artist')) then raise exception 'Booking management access required.';end if;
 select x.* into r from booking_lead_research x join opportunities o on o.id=x.opportunity_id join contacts c on c.id=o.contact_id where x.opportunity_id=(p->>'opportunity_id')::uuid and c.assigned_to='team' for update of x;
 if r.opportunity_id is null then raise exception 'Shared prospect required.';end if;
 if r.version is distinct from (p->>'version')::integer then raise exception 'Prospect changed. Preview the research again.';end if;
 patch:='{}';
 foreach k in array array['programming_url','programming_evidence','contact_source_url','phone_source_url','address','region','route_note','checked_on'] loop
  if nullif(trim(p->'enrichment'->>k),'') is not null then patch:=patch||jsonb_build_object(k,p->'enrichment'->>k);end if;
 end loop;
 if patch ? 'checked_on' and (patch->>'checked_on')::date>(now() at time zone 'Europe/Berlin')::date then raise exception 'Research check cannot be in the future.';end if;
 update booking_lead_research set enrichment=enrichment||patch,version=version+1,updated_at=now() where opportunity_id=r.opportunity_id;
 insert into crm_audit(actor,action,entity_id,details) values(actor::text,'booking_research_merged',r.opportunity_id::text,jsonb_build_object('fields',array(select jsonb_object_keys(patch))));
 return jsonb_build_object('id',r.opportunity_id);
end $$;
revoke all on function public.booking_research_merge(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.booking_research_merge(jsonb,uuid) to service_role;
create or replace function public.booking_enrichment_save(p jsonb,actor uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare result jsonb; oid uuid; c contacts; e jsonb:=coalesce(p->'enrichment','{}'); field text; prior_email text; prior_phone text;
begin
 if jsonb_typeof(e)<>'object' or length(e::text)>24000 then raise exception 'Check research fields.'; end if;
 if coalesce(e->>'email_type','unknown') not in ('booking','general','events','unknown') or coalesce(e->>'booker_status','unconfirmed') not in ('unconfirmed','named_not_confirmed','confirmed') or coalesce(e->>'email_permission','unknown') not in ('unknown','invited','consent','existing_relationship') or coalesce(e->>'phone_basis','unknown') not in ('unknown','consent','existing_relationship','specific_business_reason') then raise exception 'Check contact classification.'; end if;
 foreach field in array array['programming_url','phone_source_url','contact_source_url','permission_source_url'] loop
  if nullif(e->>field,'') is not null and e->>field !~ '^https://' then raise exception 'Research sources must use HTTPS.'; end if;
 end loop;
 if coalesce(e->>'email_permission','unknown')<>'unknown' and length(trim(coalesce(e->>'permission_note','')))<5 then raise exception 'Record the email permission evidence.'; end if;
 if coalesce(e->>'phone_basis','unknown')<>'unknown' and length(trim(coalesce(e->>'phone_basis_note','')))<5 then raise exception 'Record why this business call is appropriate.'; end if;
 if nullif(e->>'checked_on','') is not null and ((e->>'checked_on')::date>(now() at time zone 'Europe/Berlin')::date) then raise exception 'Research check cannot be in the future.'; end if;
 if length(coalesce(p->>'phone',''))>40 or (nullif(p->>'phone','') is not null and (p->>'phone' !~ '^\+?[0-9 ()/-]{6,40}$' or nullif(e->>'phone_source_url','') is null)) then raise exception 'Add a published business phone and its source.'; end if;
 if coalesce(p->>'preferred_channel','') not in ('','email','phone','whatsapp','ig_dm','in_person') then raise exception 'Choose a contact channel.'; end if;
 if coalesce(trim(p->>'name'),'')='' or length(p->>'name')>120 then raise exception 'Contact or team name required.'; end if;
 foreach field in array array['draft_attachment_ids','reply_attachment_ids'] loop
 if e ? field then
  if jsonb_typeof(e->field)<>'array' or jsonb_array_length(e->field)>5 then raise exception 'Choose up to 5 saved attachments.';end if;
  if exists(select 1 from jsonb_array_elements_text(e->field) a(id) where not exists(select 1 from booking_media m where m.id=a.id::uuid and m.kind='file' and m.status='ready' and (m.opportunity_id is null or m.opportunity_id=nullif(p->>'opportunity_id','')::uuid))) then raise exception 'A saved attachment is unavailable for this lead. Select available files and save again.';end if;
 end if;
 end loop;
 if nullif(e->>'reply_to_id','') is not null and not exists(select 1 from booking_mail_messages where id=(e->>'reply_to_id')::uuid and opportunity_id=nullif(p->>'opportunity_id','')::uuid and direction='inbound' and state='received') then raise exception 'Reply must belong to this conversation.';end if;
 select existing.email,existing.phone_whatsapp into prior_email,prior_phone from contacts existing join opportunities opp on opp.contact_id=existing.id where opp.id=nullif(p->>'opportunity_id','')::uuid and existing.assigned_to='team';
 if nullif(p->>'opportunity_id','') is not null and lower(trim(coalesce(prior_email,''))) is distinct from lower(trim(coalesce(p->>'email',''))) then
  e:=e||jsonb_build_object('email_permission','unknown','permission_note','','permission_source_url','');
  p:=p||jsonb_build_object('verification_status','needs_review','contact_checked',false);
 end if;
 if nullif(p->>'opportunity_id','') is not null and coalesce(prior_phone,'') is distinct from coalesce(p->>'phone','') then e:=e||jsonb_build_object('phone_basis','unknown','phone_basis_note','');end if;
 result:=booking_acquisition_save(p||jsonb_build_object('action','lead_save'),actor);
 oid:=(result->>'id')::uuid;
 select x.* into c from contacts x join opportunities o on o.contact_id=x.id where o.id=oid and x.assigned_to='team';
 update contacts set name=trim(p->>'name'),phone_whatsapp=nullif(trim(p->>'phone'),''),preferred_channel=nullif(p->>'preferred_channel','')::channel,updated_at=now() where id=c.id;
 update booking_lead_research set enrichment=e where opportunity_id=oid;
 return result;
end $$;

create or replace function public.booking_enrichment_import(p jsonb,actor uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare row jsonb;created int:=0;skipped int:=0;updated int:=0;matches uuid[];oid uuid;
begin
 if not exists(select 1 from crm_user_roles where user_id=actor and active and role in ('management','artist')) then raise exception 'Booking management access required.';end if;
 if jsonb_typeof(p->'rows')<>'array' or jsonb_array_length(p->'rows') not between 1 and 50 then raise exception 'Import 1–50 reviewed rows.';end if;
 for row in select value from jsonb_array_elements(p->'rows') loop
  select array_agg(r.opportunity_id) into matches from booking_lead_research r join opportunities o on o.id=r.opportunity_id join contacts c on c.id=o.contact_id join venues v on v.id=o.venue_id
  where c.assigned_to='team' and ((nullif(trim(row->>'email'),'') is not null and lower(trim(c.email))=lower(trim(row->>'email'))) or (lower(trim(v.name))=lower(trim(row->>'company')) and lower(trim(coalesce(v.city,'')))=lower(trim(coalesce(row->>'city','')))));
  if cardinality(matches)>0 then
   if coalesce((p->>'update_existing')::boolean,false) then
    if cardinality(matches)<>1 or matches[1] is distinct from nullif(row->>'existing_id','')::uuid then raise exception 'Lead matching changed or is ambiguous. Preview the research again.';end if;
    perform booking_research_merge(jsonb_build_object('opportunity_id',matches[1],'version',row->'existing_version','enrichment',row->'enrichment'),actor);updated:=updated+1;
   else skipped:=skipped+1;end if;
   continue;
  end if;
  if nullif(row->>'existing_id','') is not null then raise exception 'Lead matching changed. Preview the research again.';end if;
  if nullif(trim(row->>'email'),'') is not null and exists(select 1 from contacts where lower(trim(email))=lower(trim(row->>'email'))) then skipped:=skipped+1;continue;end if;
  row:=row||jsonb_build_object('enrichment',coalesce(row->'enrichment','{}')||jsonb_build_object('email_permission','unknown','permission_note','','permission_source_url','','phone_basis','unknown','phone_basis_note','','booker_status','unconfirmed'));
  perform booking_enrichment_save(row||jsonb_build_object('version',0,'verification_status','needs_review','contact_checked',false,'owner_user_id',actor),actor);created:=created+1;
 end loop;
 return jsonb_build_object('created',created,'updated',updated,'skipped',skipped);
end $$;

-- Production scheduler. Its random token is restricted to inbox sync and fixed-mailbox health checks;
-- no service-role credential is placed in the HTTP queue or exposed to clients.
-- BEGIN PRODUCTION SCHEDULER
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
do $schedule$
declare job_token text:=encode(extensions.gen_random_bytes(32),'hex');secret_id uuid;
begin
 select vault.create_secret(job_token,'booking_inbox_sync_token','Restricted booking inbox scheduler') into secret_id;
 update public.booking_mail_sync_state set job_token_hash=encode(extensions.digest(job_token,'sha256'),'hex'),schedule_enabled=true where mailbox='booking@warrenwilliam.de';
 perform cron.schedule('booking-inbox-sync','*/5 * * * *',$job$
 select net.http_post(url:='https://tqwaepvdsvyyfgtlurkm.supabase.co/functions/v1/booking-mail',
 headers:=jsonb_build_object('Content-Type','application/json','x-booking-sync-token',(select decrypted_secret from vault.decrypted_secrets where name='booking_inbox_sync_token')),
 body:='{"action":"sync_job"}'::jsonb,timeout_milliseconds:=60000);
 $job$);
end $schedule$;
revoke all on net.http_request_queue,net._http_response from public,anon,authenticated;
-- END PRODUCTION SCHEDULER

commit;

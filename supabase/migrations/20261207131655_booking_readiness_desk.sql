-- Booking readiness is separate from contact history. Nothing here dispatches mail.
begin;
create table public.booking_offers(
 id uuid primary key default gen_random_uuid(), name text not null check(length(trim(name)) between 1 and 120),
 format text not null default '' check(length(format)<=500), genres text not null default '' check(length(genres)<=300),
 available_dates date[] not null default '{}', fee_guidance text not null default '' check(length(fee_guidance)<=500),
 technical_notes text not null default '' check(length(technical_notes)<=1000),
 press_kit_url text not null default 'https://www.warrenwill.net/epk.html', music_url text not null default '',
 clip_url text not null default '', status text not null default 'draft' check(status in ('draft','approved')),
 version integer not null default 1, approved_by uuid references public.crm_user_roles(user_id), approved_at timestamptz,
 updated_at timestamptz not null default now()
);
insert into public.booking_offers(name,genres,music_url) values
 ('Bar / hotel evening','House · Afro House · Indie Dance','https://soundcloud.com/warrenwillmusic/afro-house-graf-rumford'),
 ('Club warm-up / support','House · Tech House · Indie Dance','https://soundcloud.com/warrenwillmusic/signature-sound-mix');
create table public.booking_lead_plans(
 opportunity_id uuid primary key references public.opportunities(id),
 programme_status text not null default 'unknown' check(programme_status in ('unknown','confirmed','not_fit')),
 programme_note text not null default '' check(length(programme_note)<=1000), programme_url text not null default '',
 route_status text not null default 'unknown' check(route_status in ('unknown','named_booker','invited_submission')),
 route_note text not null default '' check(length(route_note)<=1000), route_url text not null default '',
 offer_id uuid references public.booking_offers(id),
 marketing_consent boolean not null default false, marketing_note text not null default '' check(length(marketing_note)<=1000),
 version integer not null default 1, updated_at timestamptz not null default now(), updated_by uuid references public.crm_user_roles(user_id)
);
create table public.booking_draft_reviews(
 opportunity_id uuid primary key references public.opportunities(id), snapshot text not null,
 reviewed_by uuid not null references public.crm_user_roles(user_id), reviewed_at timestamptz not null default now()
);
create table public.booking_brevo_drafts(
 id uuid primary key default gen_random_uuid(), opportunity_id uuid not null references public.opportunities(id),
 snapshot text not null, provider_id bigint unique, state text not null check(state in ('creating','draft','uncertain','failed')),
 error_code text, created_by uuid not null references public.crm_user_roles(user_id), created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(), unique(opportunity_id,snapshot)
);
create index booking_lead_plans_offer_idx on public.booking_lead_plans(offer_id);
create index booking_draft_reviews_actor_idx on public.booking_draft_reviews(reviewed_by);
create index booking_brevo_drafts_actor_idx on public.booking_brevo_drafts(created_by);
create index booking_offers_approver_idx on public.booking_offers(approved_by);
create index booking_lead_plans_actor_idx on public.booking_lead_plans(updated_by);
alter table public.booking_offers enable row level security;
alter table public.booking_lead_plans enable row level security;
alter table public.booking_draft_reviews enable row level security;
alter table public.booking_brevo_drafts enable row level security;
revoke all on public.booking_offers,public.booking_lead_plans,public.booking_draft_reviews,public.booking_brevo_drafts from public,anon,authenticated;
grant all on public.booking_offers,public.booking_lead_plans,public.booking_draft_reviews,public.booking_brevo_drafts to service_role;

-- A review binds recipient, complete saved draft/attachments, research, plan and offer.
-- md5 is an internal equality token, never an authentication credential.
create function public.booking_desk_snapshot(lead_id uuid) returns text language sql stable security invoker set search_path=public as $$
 select md5(jsonb_build_object('research',to_jsonb(r),'contact',jsonb_build_object('email',c.email,'opt_out',c.opt_out_at,'workspace',c.assigned_to),
  'opportunity',jsonb_build_object('stage',o.pipeline_stage,'stop',o.do_not_contact,'next',o.next_step,'due',o.follow_up_date),
  'plan',to_jsonb(p),'offer',to_jsonb(f))::text)
 from booking_lead_research r join opportunities o on o.id=r.opportunity_id join contacts c on c.id=o.contact_id
 left join booking_lead_plans p on p.opportunity_id=r.opportunity_id left join booking_offers f on f.id=p.offer_id
 where r.opportunity_id=lead_id and c.assigned_to='team'
$$;
create function public.booking_desk_gaps(lead_id uuid) returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare r record; gaps jsonb:='[]';
begin
 select b.*,c.email,c.opt_out_at,c.assigned_to,o.do_not_contact,o.pipeline_stage,o.follow_up_date,o.next_step,
 p.programme_status,p.programme_note,p.programme_url,p.route_status,p.route_note,p.route_url,p.offer_id,
 f.status offer_status,f.available_dates,f.format,f.fee_guidance,f.technical_notes,f.clip_url,
 exists(select 1 from gigs g where g.opportunity_id=o.id and g.booking_status='confirmed') booked
 into r from booking_lead_research b join opportunities o on o.id=b.opportunity_id join contacts c on c.id=o.contact_id
 left join booking_lead_plans p on p.opportunity_id=o.id left join booking_offers f on f.id=p.offer_id where b.opportunity_id=lead_id and c.assigned_to='team';
 if not found then return '["Shared lead unavailable"]'::jsonb; end if;
 if r.opt_out_at is not null or r.do_not_contact or r.pipeline_stage in ('Do not contact','Not interested') or r.verification_status='rejected' then gaps:=gaps||'"Outreach stopped"'::jsonb; end if;
 if r.booked then gaps:=gaps||'"Already booked — use the existing conversation for rebooking"'::jsonb; end if;
 if r.verification_status<>'verified' or coalesce(r.email,'')!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then gaps:=gaps||'"Verify the published business email"'::jsonb; end if;
 if r.owner_user_id is null or not exists(select 1 from crm_user_roles where user_id=r.owner_user_id and active and role in ('management','artist')) then gaps:=gaps||'"Assign an active booking owner"'::jsonb; end if;
 if r.follow_up_date is null or length(trim(coalesce(r.next_step,'')))<3 then gaps:=gaps||'"Set a next action and review date"'::jsonb; end if;
 if coalesce(r.programme_status,'unknown')<>'confirmed' then gaps:=gaps||'"Confirm a matching DJ programme"'::jsonb; end if;
 if not ((r.route_status='named_booker' and r.enrichment->>'booker_status'='confirmed' and length(trim(coalesce(r.enrichment->>'booker_contact_name','')))>0)
  or (r.route_status='invited_submission' and r.route_url~'^https://' and length(trim(r.route_note))>=10)) then gaps:=gaps||'"Confirm the booker or an invited artist submission route"'::jsonb; end if;
 if coalesce(r.enrichment->>'email_permission','unknown') not in ('invited','consent','existing_relationship') or length(trim(coalesce(r.enrichment->>'permission_note','')))<3 then gaps:=gaps||'"Document the email outreach basis"'::jsonb; end if;
 if r.offer_id is null or r.offer_status<>'approved' then gaps:=gaps||'"Warren must approve the booking offer"'::jsonb;
 elsif not exists(select 1 from unnest(r.available_dates) d where d>=(now() at time zone 'Europe/Berlin')::date) then gaps:=gaps||'"Refresh the offer’s availability"'::jsonb; end if;
 if length(trim(coalesce(r.enrichment->>'email_subject','')))<3 or length(trim(coalesce(r.enrichment->>'email_draft','')))<20 then gaps:=gaps||'"Save a personalised email draft"'::jsonb; end if;
 return gaps;
end $$;

create function public.booking_desk(p jsonb,actor uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare a text:=p->>'action'; target_id uuid; r booking_lead_research; f booking_offers; plan booking_lead_plans; draft booking_brevo_drafts;
 result jsonb; token text; gaps jsonb; dates date[]; artist boolean; owner_id uuid;
begin
 if not exists(select 1 from crm_user_roles where user_id=actor and active and role in ('management','artist')) then raise exception 'Booking management access required.'; end if;
 select role='artist' into artist from crm_user_roles where user_id=actor and active;
 if a='list' then
  result:=booking_enrichment_list(actor,(now() at time zone 'Europe/Berlin')::date-365,(now() at time zone 'Europe/Berlin')::date+1);
  select jsonb_agg(l||jsonb_build_object('plan',coalesce(to_jsonb(pl),'{}'),'gaps',booking_desk_gaps((l->>'opportunity_id')::uuid),
   'snapshot',booking_desk_snapshot((l->>'opportunity_id')::uuid),
   'review_current',exists(select 1 from booking_draft_reviews v where v.opportunity_id=(l->>'opportunity_id')::uuid and v.snapshot=booking_desk_snapshot(v.opportunity_id)),
   'last_inbound',(select max(created_at) from booking_mail_messages m where m.opportunity_id=(l->>'opportunity_id')::uuid and m.direction='inbound' and m.state='received'),
   'last_outbound',(select max(created_at) from booking_mail_messages m where m.opportunity_id=(l->>'opportunity_id')::uuid and m.direction='outbound' and m.state='sent'),
   'brevo_drafts',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object('current',d.snapshot=booking_desk_snapshot(d.opportunity_id))) from booking_brevo_drafts d where d.opportunity_id=(l->>'opportunity_id')::uuid),'[]')))
   into result from jsonb_array_elements(result->'leads') l left join booking_lead_plans pl on pl.opportunity_id=(l->>'opportunity_id')::uuid;
  return jsonb_build_object('actor',actor,'can_approve_offer',artist,'leads',coalesce(result,'[]'),
   'offers',(select coalesce(jsonb_agg(to_jsonb(o) order by name),'[]') from booking_offers o),
   'members',(select coalesce(jsonb_agg(jsonb_build_object('id',user_id,'name',display_name)),'[]') from crm_user_roles where active and role in ('artist','management')),'sending_enabled',false);
 end if;
 target_id:=(p->>'id')::uuid;
 if a in ('offer_save','offer_approve') then
  select * into f from booking_offers where booking_offers.id=target_id for update;
  if not found or f.version<>(p->>'version')::integer then raise exception 'Offer changed. Reopen it before saving.'; end if;
  if a='offer_approve' then
   if not artist then raise exception 'Warren must approve his availability, fee guidance and featured clip.'; end if;
   if length(trim(f.format))<3 or length(trim(f.genres))<3 or length(trim(f.fee_guidance))<3 or length(trim(f.technical_notes))<3
    or f.music_url!~'^https://' or f.clip_url!~'^https://' or f.press_kit_url!~'^https://'
    or cardinality(f.available_dates)<1 or exists(select 1 from unnest(f.available_dates) d where d<(now() at time zone 'Europe/Berlin')::date) then raise exception 'Complete the format, future dates, fees, technical needs and proof links first.'; end if;
   update booking_offers set status='approved',approved_by=actor,approved_at=now(),version=version+1,updated_at=now() where booking_offers.id=target_id;
  else
   if jsonb_typeof(p->'available_dates')<>'array' or jsonb_array_length(p->'available_dates')>12 then raise exception 'Choose up to 12 actual available dates.'; end if;
   select coalesce(array_agg(distinct d::date),'{}') into dates from jsonb_array_elements_text(p->'available_dates') d;
   if exists(select 1 from unnest(dates) d where d<(now() at time zone 'Europe/Berlin')::date) then raise exception 'Available dates must be today or later.'; end if;
   if coalesce(p->>'press_kit_url','')!~'^https://' or (coalesce(p->>'music_url','')<>'' and p->>'music_url'!~'^https://') or (coalesce(p->>'clip_url','')<>'' and p->>'clip_url'!~'^https://') then raise exception 'Use HTTPS proof links.'; end if;
   update booking_offers set name=trim(p->>'name'),format=trim(p->>'format'),genres=trim(p->>'genres'),available_dates=dates,
    fee_guidance=trim(p->>'fee_guidance'),technical_notes=trim(p->>'technical_notes'),press_kit_url=p->>'press_kit_url',music_url=p->>'music_url',clip_url=p->>'clip_url',
    status='draft',approved_by=null,approved_at=null,version=version+1,updated_at=now() where booking_offers.id=target_id;
  end if;
 else
  select b.* into r from booking_lead_research b join opportunities o on o.id=b.opportunity_id join contacts c on c.id=o.contact_id where b.opportunity_id=target_id and c.assigned_to='team' for update of b;
  if not found then raise exception 'Shared prospect no longer available.'; end if;
  if a='lead_plan' then
   if r.version<>(p->>'version')::integer then raise exception 'Lead changed. Reopen it before saving.'; end if;
   select * into plan from booking_lead_plans where opportunity_id=target_id for update;
   if coalesce(plan.version,0)<>(p->>'plan_version')::integer then raise exception 'Plan changed. Reopen it before saving.'; end if;
   owner_id:=(p->>'owner_user_id')::uuid;
   if not exists(select 1 from crm_user_roles where user_id=owner_id and active and role in ('management','artist')) then raise exception 'Choose an active booking owner.'; end if;
   if length(trim(coalesce(p->>'next_step','')))<3 or length(p->>'next_step')>500 or (p->>'follow_up_date')::date is null then raise exception 'Add a next action and review date.'; end if;
   if p->>'programme_status'='confirmed' and (length(trim(coalesce(p->>'programme_note','')))<10 or coalesce(p->>'programme_url','')!~'^https://') then raise exception 'Add evidence of a matching DJ programme.'; end if;
   if p->>'route_status'='invited_submission' and (length(trim(coalesce(p->>'route_note','')))<10 or coalesce(p->>'route_url','')!~'^https://') then raise exception 'Record the actual artist submission invitation and source.'; end if;
   if (p->>'marketing_consent')::boolean and length(trim(coalesce(p->>'marketing_note','')))<15 then raise exception 'Record who explicitly agreed to marketing, when and for what.'; end if;
   insert into booking_lead_plans(opportunity_id,programme_status,programme_note,programme_url,route_status,route_note,route_url,offer_id,marketing_consent,marketing_note,version,updated_by)
    values(target_id,p->>'programme_status',p->>'programme_note',p->>'programme_url',p->>'route_status',p->>'route_note',p->>'route_url',nullif(p->>'offer_id','')::uuid,(p->>'marketing_consent')::boolean,p->>'marketing_note',coalesce(plan.version,0)+1,actor)
    on conflict(opportunity_id) do update set programme_status=excluded.programme_status,programme_note=excluded.programme_note,programme_url=excluded.programme_url,
    route_status=excluded.route_status,route_note=excluded.route_note,route_url=excluded.route_url,offer_id=excluded.offer_id,marketing_consent=excluded.marketing_consent,marketing_note=excluded.marketing_note,version=excluded.version,updated_at=now(),updated_by=actor;
   update booking_lead_research set owner_user_id=owner_id,version=version+1,updated_at=now() where opportunity_id=target_id;
   update opportunities set next_step=trim(p->>'next_step'),follow_up_date=(p->>'follow_up_date')::date,updated_at=now() where opportunities.id=target_id;
  elsif a in ('approve_draft','brevo_claim') then
   token:=booking_desk_snapshot(target_id); gaps:=booking_desk_gaps(target_id);
   if token is distinct from p->>'snapshot' then raise exception 'Draft or booking details changed. Review the current version.'; end if;
   if jsonb_array_length(gaps)>0 then raise exception 'Complete booking readiness before reviewing the pitch: %',gaps; end if;
   if a='approve_draft' then
    if (p->>'reviewed')::boolean is distinct from true then raise exception 'Read the recipient, saved email and offer before approving.'; end if;
    insert into booking_draft_reviews(opportunity_id,snapshot,reviewed_by) values(target_id,token,actor) on conflict(opportunity_id) do update set snapshot=excluded.snapshot,reviewed_by=excluded.reviewed_by,reviewed_at=now();
   else
    if not exists(select 1 from booking_draft_reviews where opportunity_id=target_id and snapshot=token) then raise exception 'Review the exact saved draft first.'; end if;
    insert into booking_brevo_drafts(opportunity_id,snapshot,state,created_by) values(target_id,token,'creating',actor) on conflict(opportunity_id,snapshot) do nothing returning * into draft;
    if not found then select * into draft from booking_brevo_drafts where opportunity_id=target_id and snapshot=token for update;
     if p->>'retry'='true' and draft.state='failed' then
      update booking_brevo_drafts set state='creating',error_code=null,updated_at=now() where booking_brevo_drafts.id=draft.id returning * into draft;
      return jsonb_build_object('claimed',true,'draft',to_jsonb(draft),'lead',jsonb_build_object('subject',r.enrichment->>'email_subject','body',r.enrichment->>'email_draft','attachments',coalesce(r.enrichment->'draft_attachment_ids','[]')));
     end if;
     return jsonb_build_object('claimed',false,'draft',to_jsonb(draft)); end if;
    return jsonb_build_object('claimed',true,'draft',to_jsonb(draft),'lead',(select jsonb_build_object('company',v.name,'subject',r.enrichment->>'email_subject','body',r.enrichment->>'email_draft','attachments',coalesce(r.enrichment->'draft_attachment_ids','[]')) from opportunities o left join venues v on v.id=o.venue_id where o.id=target_id));
   end if;
  elsif a='brevo_finish' then
   update booking_brevo_drafts set state=p->>'state',provider_id=(p->>'provider_id')::bigint,error_code=p->>'error_code',updated_at=now()
    where booking_brevo_drafts.id=(p->>'draft_id')::uuid and opportunity_id=target_id and state in ('creating','uncertain') and snapshot=p->>'snapshot' returning * into draft;
   if not found then raise exception 'Draft claim unavailable. Refresh the booking desk.'; end if;
  else raise exception 'Unknown booking desk action.';
  end if;
 end if;
 insert into crm_audit(actor,action,entity_id,details) values(actor::text,'booking_desk_'||a,target_id::text,jsonb_build_object('sent',false));
 return jsonb_build_object('saved',true,'sent',false);
end $$;
revoke all on function public.booking_desk_snapshot(uuid),public.booking_desk_gaps(uuid),public.booking_desk(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.booking_desk_snapshot(uuid),public.booking_desk_gaps(uuid),public.booking_desk(jsonb,uuid) to service_role;
-- First pitches must match their approved saved draft. Actual conversations retain
-- the existing per-message review flow, including alternate bookers replying in-thread.
create function public.booking_pitch_send_review(p jsonb,actor uuid) returns boolean
language plpgsql security invoker set search_path=public as $$
declare l record; parent record; token text; saved_ids jsonb; selected_ids jsonb;
begin
 if not exists(select 1 from crm_user_roles where user_id=actor and active and role in ('management','artist')) then raise exception 'Booking management access required.'; end if;
 select r.*,c.email into l from booking_lead_research r join opportunities o on o.id=r.opportunity_id join contacts c on c.id=o.contact_id where r.opportunity_id=(p->>'opportunity_id')::uuid and c.assigned_to='team';
 if not found then raise exception 'Shared prospect required.'; end if;
 if nullif(p->>'reply_to_id','') is not null then
  select * into parent from booking_mail_messages where id=(p->>'reply_to_id')::uuid and opportunity_id=l.opportunity_id and direction='inbound' and state='received';
  if found and lower(parent.sender)=lower(p->>'to') then return true; end if;
 end if;
 if exists(select 1 from booking_mail_messages m where m.opportunity_id=l.opportunity_id and ((m.direction='outbound' and m.state='sent' and lower(m.recipient)=lower(l.email)) or (m.direction='inbound' and m.state='received' and lower(m.sender)=lower(l.email)))) then return true; end if;
 token:=booking_desk_snapshot(l.opportunity_id);
 if jsonb_array_length(booking_desk_gaps(l.opportunity_id))>0 or not exists(select 1 from booking_draft_reviews where opportunity_id=l.opportunity_id and snapshot=token) then raise exception 'First pitch needs booking readiness and an approved saved draft. Open Gig acquisition → Booking desk → Review pitch.'; end if;
 select coalesce(jsonb_agg(x order by x),'[]') into saved_ids from jsonb_array_elements(coalesce(l.enrichment->'draft_attachment_ids','[]')) x;
 select coalesce(jsonb_agg(x order by x),'[]') into selected_ids from jsonb_array_elements(coalesce(p->'attachment_ids','[]')) x;
 if lower(p->>'to') is distinct from lower(l.email) or trim(p->>'subject') is distinct from trim(l.enrichment->>'email_subject') or trim(p->>'body') is distinct from trim(l.enrichment->>'email_draft') or saved_ids<>selected_ids then raise exception 'Email changed after pitch approval. Save the draft and review it again in the Booking desk.'; end if;
 return true;
end $$;
revoke all on function public.booking_pitch_send_review(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.booking_pitch_send_review(jsonb,uuid) to service_role;
commit;

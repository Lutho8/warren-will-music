begin;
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
   next_step=case when bounce then 'Review the delivery failure in Conversation. Resolve the recipient rejection before retrying.' when incoming then 'Review the new reply in Conversation and agree the next booking step.' else 'Check for a reply, then follow up with a specific booking question.' end,updated_at=now() where id=o.id;
 end if;
 update booking_lead_research set version=version+1,updated_at=now(),verification_status=case when bounce then 'needs_review' else verification_status end,verified_at=case when bounce then null else verified_at end where opportunity_id=o.id;
 insert into crm_audit(actor,action,entity_id,details)values(actor::text,case when bounce then 'booking_email_bounced' when incoming then 'booking_email_received' else 'booking_email_sent' end,iid::text,jsonb_build_object('opportunity_id',o.id));
 return jsonb_build_object('id',iid);
end $$;


-- Existing failed deliveries also leave the ready-to-send queue.
update public.booking_lead_research r set verification_status='needs_review',verified_at=null,version=version+1,updated_at=now() where exists(select 1 from public.booking_mail_messages m where m.opportunity_id=r.opportunity_id and m.direction='outbound' and m.state='bounced' and not exists(select 1 from public.booking_mail_messages newer where newer.opportunity_id=m.opportunity_id and newer.direction='outbound' and newer.created_at>m.created_at));
commit;

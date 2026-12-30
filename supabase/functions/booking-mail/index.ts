import {createClient} from 'jsr:@supabase/supabase-js@2.57.4';
import {crmIdentity} from '../_shared/crm-identity.ts';
import {Buffer} from 'node:buffer';
const MAILBOX='booking@warrenwilliam.de';
const cors={'Access-Control-Allow-Origin':'https://www.warrenwill.net','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
const reply=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,'Content-Type':'application/json'}});
const ok=(r:any)=>{if(r.error)throw Error(r.error.message);return r.data;};
const uid=(s:unknown)=>/^[0-9a-f-]{36}$/i.test(String(s));
const email=(s:unknown)=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s));
function visualPitch(text: string) {
 const sets: Record<string, string> = {
  'Mnml Tech House: https://youtu.be/Dud1rcGPxf4': 'Mnml Tech House',
  'Club-Set: https://youtu.be/QiioCBgiZJw': 'Club / Tech House',
 };
 const paragraphs = text.trim().replace(/\r\n/g, '\n').split(/\n\n+/);
 if (paragraphs.filter(line => Object.hasOwn(sets, line)).length !== 1) throw Error('Visual pitch requires one supported Warren Will set.');
 const content = paragraphs.map(line => {
  if (Object.hasOwn(sets, line)) {
   const url = line.split(' ').pop();
   const label = sets[line];
   return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#1c1920;color:#fff;margin:16px 0"><tr><td width="100"><a href="${url}"><img alt="Warren Will im Club" src="https://www.warrenwill.net/assets/gig-club-front.jpg" width="100" height="177" style="display:block;border:0"></a></td><td style="padding:16px;font-family:Arial,sans-serif"><strong style="font-size:23px;color:white">Warren Will</strong><br><span style="color:#e9dfed">${label}</span><br><br><a href="${url}" style="color:#fff0af;font-weight:bold;text-decoration:underline">Set auf YouTube ansehen ↗</a></td></tr></table>`;
  }
  const escaped = line.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>');
  return `<p style="margin:0 0 15px">${escaped}</p>`;
 });
 return `<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:20px;background:white;color:#25222a"><div style="max-width:540px;font:16px/1.5 Arial,sans-serif">${content.join('')}</div></body></html>`;
}
function businessDays(now=new Date()){const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin'}).format(now);const d=new Date(day+'T12:00:00Z');let n=3;while(n){d.setUTCDate(d.getUTCDate()+1);if(d.getUTCDay()!==0&&d.getUTCDay()!==6)n--;}return d.toISOString().slice(0,10);}
async function libraries(){const [{default:nodemailer},{ImapFlow},{simpleParser},{htmlToText}]=await Promise.all([import('npm:nodemailer@10.6.0'),import('npm:imapflow@2.12.1'),import('npm:mailparser@3.14.5'),import('npm:html-to-text@10.0.1')]);return {nodemailer,ImapFlow,simpleParser,htmlToText};}
function imap(ImapFlow:any,password:string){return new ImapFlow({host:'imap.ionos.de',port:993,secure:true,auth:{user:MAILBOX,pass:password},logger:false,socketTimeout:25000,connectionTimeout:15000,tls:{minVersion:'TLSv1.2'}});}
function smtp(nodemailer:any,password:string){return nodemailer.createTransport({host:'smtp.ionos.de',port:465,secure:true,auth:{user:MAILBOX,pass:password},connectionTimeout:15000,greetingTimeout:15000,socketTimeout:25000,tls:{minVersion:'TLSv1.2'}});}
const MIME_TYPES=new Set(['application/pdf','image/jpeg','image/png','image/webp','audio/mpeg','audio/wav','audio/x-wav','audio/ogg','audio/mp4','video/mp4','video/webm','video/quicktime','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation']);
const messageIds=(value:any)=>String(Array.isArray(value)?value.join(' '):value||'').match(/<[^<>\s]+>/g)||[];
function matchConversation(parsed:any,known:any[],messages:any[]){
 const refs=[...messageIds(parsed.inReplyTo),...messageIds(parsed.references)];
 // A DSN must identify one of our actual sent messages. Never infer a bounce
 // from a prospect's email appearing in arbitrary message text.
 const bounce=parsed.headers?.get?.('content-type')?.value==='multipart/report'||/^(mailer-daemon|postmaster)@/i.test(parsed.from?.value?.[0]?.address||'');
 if(bounce){
  const report=(parsed.attachments||[]).filter((a:any)=>['message/rfc822','message/delivery-status','text/rfc822-headers'].includes(a.contentType)).map((a:any)=>a.content.toString()).join('\n');
  refs.push(...messageIds(report));
  for(const line of String(parsed.text||'').split('\n'))if(/^\s*(?:original-)?message-id:/i.test(line))refs.push(...messageIds(line));
 }
 const related=messages.filter(m=>m.message_id&&refs.includes(m.message_id));
 const opportunities=[...new Set(related.map(m=>m.opportunity_id))];
 if(opportunities.length===1){const lead=known.find(l=>l.opportunity_id===opportunities[0]);if(lead)return {lead,bounce,bounceFor:related.find(m=>m.direction==='outbound')?.id};}
 if(bounce)return null;
 const sender=parsed.from?.value?.[0]?.address?.toLowerCase();
 const exact=known.filter(l=>l.email?.toLowerCase()===sender||messages.some(m=>m.opportunity_id===l.opportunity_id&&m.direction==='inbound'&&m.sender?.toLowerCase()===sender));
 return exact.length===1?{lead:exact[0],bounce:false}:null;
}
// Parsing a large source exceeds the worker's memory, which used to stall the sync on that message.
const FULL_PARSE_LIMIT=5*1048576;
const leafParts=(node:any):any[]=>node?.childNodes?.length?node.childNodes.flatMap(leafParts):node?[node]:[];
async function largeMessageText(client:any,id:number,structure:any,htmlToText:any){
 const parts=leafParts(structure),pick=(type:string)=>parts.find((p:any)=>p.type===type&&p.disposition!=='attachment'),part=pick('text/plain')||pick('text/html');
 if(!part)return '';
 const {content}=await client.download(String(id),part.part||'1',{uid:true,maxBytes:400000}),chunks:Uint8Array[]=[];for await(const chunk of content)chunks.push(chunk);
 const text=Buffer.concat(chunks).toString('utf8');
 return part.type==='text/html'?htmlToText(text,{wordwrap:false,limits:{maxDepth:100}}):text;
}
async function syncMailbox(sb:any,actor:string,b:any,password:string,known:any[],lib:any){
 const started=Date.now(),token=crypto.randomUUID(),lease=ok(await sb.rpc('booking_mail_lease',{token}));
 if(lease.busy)return {ok:true,busy:true,imported:0,message:'Inbox synchronization is already running. Refresh shortly.'};
 const client=imap(lib.ImapFlow,password);let imported=0,lastUid=Number(lease.last_uid||0),validity=lease.uid_validity,more=false;
 try{
  await client.connect();const box=await client.mailboxOpen('INBOX',{readOnly:true});
  const currentValidity=String(box.uidValidity);if(validity!==currentValidity)lastUid=0;validity=currentValidity;
  const sent=ok(await sb.from('booking_mail_messages').select('id,opportunity_id,direction,message_id,sender').order('created_at',{ascending:false}).limit(10000));
  let ids:number[]=[];
  if(b.action==='link_message'){
   if(!known.some(l=>l.opportunity_id===b.opportunity_id))throw Error('Shared prospect required.');
   const pending=ok(await sb.from('booking_mail_unmatched').select('*').eq('mailbox_key',b.mailbox_key).eq('status','pending').single());
   const parts=pending.mailbox_key.split(':');if(parts[1]!==validity)throw Error('Mailbox identifiers changed. Refresh and review this message in IONOS.');ids=[Number(parts[2])];
  }else{
   const found=await client.search({since:new Date(Date.now()-30*86400000),...(lastUid?{uid:`${lastUid+1}:*`}:{})},{uid:true});
   ids=(found||[]).filter((id:number)=>id>lastUid).sort((a:number,z:number)=>a-z);more=ids.length>25;ids=ids.slice(0,25);
  }
  for(const id of ids){
   if(Date.now()-started>40000&&b.action!=='link_message'){more=true;break;}
   const key=`INBOX:${validity}:${id}`;
   if(b.action!=='link_message'&&ok(await sb.from('booking_mail_processed').select('mailbox_key').eq('mailbox_key',key).maybeSingle())){lastUid=id;continue;}
   const meta=await client.fetchOne(id,{uid:true,envelope:true,size:true,internalDate:true,bodyStructure:true},{uid:true});
   if(!meta){if(b.action==='link_message')throw Error('Message moved or was removed. Review it in IONOS.');lastUid=Math.max(lastUid,id);continue;}
   const envelope=meta.envelope||{},sender=String(envelope.from?.[0]?.address||'').toLowerCase();
   let parsed:any={subject:envelope.subject,messageId:envelope.messageId,inReplyTo:envelope.inReplyTo,from:{value:[{address:sender}]},text:'Message exceeds CRM import size. Open the full message in IONOS.',attachments:[]};
   if(meta.size>FULL_PARSE_LIMIT){const text=await largeMessageText(client,id,meta.bodyStructure,lib.htmlToText);if(text.trim())parsed.text=text;}
   else{const full=await client.fetchOne(id,{source:true},{uid:true});if(!full?.source)throw Error('Could not fetch a mailbox message.');parsed=await lib.simpleParser(full.source,{skipHtmlToText:false,skipTextToHtml:true,skipImageLinks:true,keepDeliveryStatus:true});}
   const mid=parsed.messageId||envelope.messageId;
   const isTest=sender===MAILBOX&&/\[WW CRM self-test [0-9a-f-]{36}\]/i.test(parsed.subject||'');
   let match=b.action==='link_message'?{lead:known.find(l=>l.opportunity_id===b.opportunity_id),bounce:false}:matchConversation(parsed,known,sent);
   const duplicate=!!(mid&&ok(await sb.from('booking_mail_messages').select('id').eq('message_id',mid).maybeSingle()));if(duplicate){if(b.action==='link_message')throw Error('This message already belongs to a CRM conversation. Refresh before linking.');match=null;}
   if(isTest)match=null;
   if(match){
    const attachmentIds:string[]=[],warnings:string[]=[],paths:string[]=[];let bytes=0;
    if(meta.size>FULL_PARSE_LIMIT)warnings.push('Message is larger than 5 MB. Open IONOS for its attachments.');
    try{
     for(const a of parsed.attachments||[]){
      if(['message/rfc822','message/delivery-status','text/rfc822-headers'].includes(a.contentType)&&match.bounce)continue;
      const filename=String(a.filename||'attachment').replace(/[^\p{L}\p{N}._ -]/gu,'_').slice(0,180),size=a.size??a.content.length;
      if(!MIME_TYPES.has(a.contentType)){warnings.push(`${filename}: unsupported file type; available in IONOS.`);continue;}
      if(attachmentIds.length>=5||bytes+size>10*1048576){warnings.push(`${filename}: email attachment limit reached; available in IONOS.`);continue;}
      const aid=crypto.randomUUID(),path=`${aid}/${filename}`;
      const upload=await sb.storage.from('booking-media').upload(path,a.content,{contentType:a.contentType,upsert:false});
      if(upload.error){warnings.push(`${filename}: download from IONOS; CRM upload failed.`);continue;}
      const saved=await sb.from('booking_media').insert({id:aid,title:filename,kind:'file',provider:'file',status:'ready',storage_path:path,filename,mime_type:a.contentType,size_bytes:size,opportunity_id:match.lead.opportunity_id,created_by:actor});
      if(saved.error){await sb.storage.from('booking-media').remove([path]);warnings.push(`${filename}: download from IONOS; CRM save failed.`);continue;}
      paths.push(path);attachmentIds.push(aid);bytes+=size;
     }
     const stamp=meta.internalDate&&new Date(meta.internalDate).getTime()<=Date.now()?new Date(meta.internalDate).toISOString():new Date().toISOString();
     const result=ok(await sb.rpc('booking_mail_finish',{actor,p:{id:crypto.randomUUID(),opportunity_id:match.lead.opportunity_id,direction:'inbound',sender:parsed.from?.value?.[0]?.address||sender,subject:String(parsed.subject||'(No subject)'),body_text:String(parsed.text||(typeof parsed.html==='string'?lib.htmlToText(parsed.html.slice(0,500000),{wordwrap:false,limits:{maxDepth:100}}):'')||'[No readable text; open in IONOS.]').slice(0,30000),message_id:mid||null,reply_to_message_id:parsed.inReplyTo||null,mailbox_key:key,attachment_ids:attachmentIds,attachment_warnings:warnings,created_at:stamp,bounce:match.bounce,bounce_for_id:match.bounceFor}}));
     if(!result.duplicate)imported++;
     else {for(const aid of attachmentIds)ok(await sb.from('booking_media').delete().eq('id',aid));if(paths.length)await sb.storage.from('booking-media').remove(paths);}
    }catch(e){for(const aid of attachmentIds)await sb.from('booking_media').delete().eq('id',aid);if(paths.length)await sb.storage.from('booking-media').remove(paths);throw e;}
    if(b.action==='link_message')ok(await sb.from('booking_mail_unmatched').update({status:'linked',opportunity_id:match.lead.opportunity_id}).eq('mailbox_key',key));
   }else if(!isTest&&!duplicate&&sender&&sender!==MAILBOX){
    // Only envelope metadata is exposed to the mailbox owner/admin for review.
    // Unmatched bodies and attachments never appear in the shared CRM.
    ok(await sb.from('booking_mail_unmatched').upsert({mailbox_key:key,sender,subject:String(parsed.subject||'(No subject)').slice(0,300),received_at:new Date(meta.internalDate||Date.now()).toISOString()},{onConflict:'mailbox_key',ignoreDuplicates:true}));
   }
   ok(await sb.from('booking_mail_processed').upsert({mailbox_key:key,message_id:mid||null,result:isTest?'test':match?'matched':'unmatched'},{onConflict:'mailbox_key'}));
   if(b.action!=='link_message')lastUid=id;
  }
  ok(await sb.from('booking_mail_sync_state').update({uid_validity:validity,last_uid:lastUid,last_success_at:new Date().toISOString(),last_error:null,more_waiting:more,lease_id:null,lease_until:null}).eq('mailbox',MAILBOX).eq('lease_id',token));
  return {ok:true,imported,more_waiting:more};
 }catch(e){await sb.from('booking_mail_sync_state').update({last_error:'Inbox sync incomplete. Refresh or verify the mailbox connection.',lease_id:null,lease_until:null}).eq('mailbox',MAILBOX).eq('lease_id',token);throw e;
 }finally{await client.logout().catch(()=>{});}
}
async function mailboxTest(sb:any,actor:string,b:any,password:string,lib:any){
 if(!uid(b.id))throw Error('Mailbox test identifier required.');
 const messageId=`<ww-check-${b.id}@warrenwilliam.de>`,subject=`[WW CRM self-test ${b.id}]`;
 const files=[{filename:'crm-check.pdf',content:Buffer.from('JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAzMDAgMTQ0XSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA0IDAgUiA+PiA+PiAvQ29udGVudHMgNSAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iago1IDAgb2JqCjw8IC9MZW5ndGggNjAgPj4Kc3RyZWFtCkJUIC9GMSAxMiBUZiAyMCAxMDAgVGQgKFdhcnJlbiBXaWxsIENSTSBtYWlsYm94IGNoZWNrKSBUaiBFVAplbmRzdHJlYW0KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDAwMDAwIG4gCjAwMDAwMDAxMTUgMDAwMDAgbiAKMDAwMDAwMDI0MSAwMDAwMCBuIAowMDAwMDAwMzExIDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNiAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKNDIxCiUlRU9GCg==','base64'),contentType:'application/pdf'},{filename:'crm-check.docx',content:Buffer.from('UEsDBBQAAAAIANJohF26d6ScywAAAFMBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbJWQvVLDQAyEX+XmWiYnQ0HB2E4BtEDBC2jOsn3D/c1JCeHtkRNIQUcp7Wq/HfX7U4rmSI1DyYO9dZ3dj/37VyU2qmQe7CpSHwDYr5SQXamUVZlLSyg6tgUq+g9cCO667h58yUJZdrJl2LF/ohkPUczzSdcXSqPI1jxejBtrsFhrDB5FdTjm6Q9l90Nwenn28Boq36jBwti/av0WJjJv2OQFk8bBZ2kTTMUfkiLcZvwXr8xz8HS939JqK56YQ15SdFclYci/PeD8tvEbUEsDBBQAAAAIANJohF1fM5VSlQAAAAcBAAALAAAAX3JlbHMvLnJlbHONzzsOwjAMBuCrRD5AnTIwoKZdWLoiLhAlblPRPOSE1+3JwEARA6N///osd8PDr+JGnJcYFLSNhKHvTrTqUoPslpRFbYSswJWSDojZOPI6NzFRqJspsteljjxj0uaiZ8KdlHvkTwO2phitAh5tC+L8TPSPHadpMXSM5uoplB8nvhpV1jxTUXCPbNG+46aygH2Hmxf7F1BLAwQUAAAACADSaIRdw8sXUpYAAADIAAAAEQAAAHdvcmQvZG9jdW1lbnQueG1sRY69EsIgEIRfheEBctHCgslPYW1jkxoJJozAMcdp9O2FWNh8Ozt7s3vd+A5evCxlh7GXh6aV49BtakbzDDayKHHMauvlypwUQDarDTo3mGws2R0paC6WFtiQ5kRobM4uLsHDsW1PELSLslbecP5UTRVUwcOkiWwUk/NenK8XoZm1WffhsmMeTQf1rJJ2pp2/Kvi/OXwBUEsBAhQDFAAAAAgA0miEXbp3pJzLAAAAUwEAABMAAAAAAAAAAAAAAIABAAAAAFtDb250ZW50X1R5cGVzXS54bWxQSwECFAMUAAAACADSaIRdXzOVUpUAAAAHAQAACwAAAAAAAAAAAAAAgAH8AAAAX3JlbHMvLnJlbHNQSwECFAMUAAAACADSaIRdw8sXUpYAAADIAAAAEQAAAAAAAAAAAAAAgAG6AQAAd29yZC9kb2N1bWVudC54bWxQSwUGAAAAAAMAAwC5AAAAfwIAAAAA','base64'),contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}];
 if(b.action==='test_send'){
  const existing=ok(await sb.from('booking_mail_checks').select('id,state').eq('id',b.id).maybeSingle());if(existing)return {ok:true,check:existing};
  ok(await sb.from('booking_mail_checks').insert({id:b.id,created_by:actor,state:'sending',message_id:messageId}));
  const transport=smtp(lib.nodemailer,password);
  try{
   const sent=await transport.sendMail({from:`Warren Will Booking <${MAILBOX}>`,to:MAILBOX,subject,text:'Internal CRM mailbox test. No prospect or campaign activity is created.',messageId,attachments:files,disableFileAccess:true,disableUrlAccess:true});
   if(!sent.accepted?.some((x:any)=>String(x).toLowerCase()===MAILBOX))throw Error('Test was not accepted.');
   ok(await sb.from('booking_mail_checks').update({state:'waiting'}).eq('id',b.id));return {ok:true,check:{id:b.id,state:'waiting'}};
  }catch{await sb.from('booking_mail_checks').update({state:'uncertain'}).eq('id',b.id);throw Error('Test send result is uncertain. Check IONOS before creating another test.');}finally{transport.close();}
 }
 const check=ok(await sb.from('booking_mail_checks').select('*').eq('id',b.id).single());if(check.state==='passed')return {ok:true,check};
 const client=imap(lib.ImapFlow,password);try{
  await client.connect();await client.mailboxOpen('INBOX',{readOnly:true});const ids=await client.search({header:{'Message-ID':messageId}},{uid:true});
  if(!ids?.length)return {ok:true,check:{id:b.id,state:check.state},message:'Test not received yet. Check again shortly.'};
  const full=await client.fetchOne(ids[ids.length-1],{source:true,internalDate:true},{uid:true});if(!full?.source)throw Error('Test message could not be fetched.');
  const parsed=await lib.simpleParser(full.source);const valid=parsed.from?.value?.[0]?.address?.toLowerCase()===MAILBOX&&parsed.to?.value?.some((x:any)=>x.address?.toLowerCase()===MAILBOX)&&parsed.messageId===messageId&&files.every(f=>parsed.attachments.some((a:any)=>a.filename===f.filename&&a.content.equals(f.content)));
  const result={smtp_accepted:true,imap_received:true,attachments_preserved:valid,attachment_count:parsed.attachments.length};
  ok(await sb.from('booking_mail_checks').update({state:valid?'passed':'failed',received_at:new Date().toISOString(),result}).eq('id',b.id));
  return {ok:true,check:{id:b.id,state:valid?'passed':'failed',result}};
 }finally{await client.logout().catch(()=>{});}
}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});if(req.method!=='POST')return reply({ok:false,error:'Method not allowed.'},405);
 const sb=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 try{
  const b=await req.json();
  let identity;
  if(req.headers.has('x-warren-pipeline-key')){
   if(!['verify','test_send','test_check','send','send_contact','reconcile_send'].includes(b.action)){
    return reply({ok:false,error:'Action outside the booking send scope.'},403);
   }
   const key=req.headers.get('x-warren-pipeline-key')||'';
   const expected=Deno.env.get('WARREN_WILL_BUZZ_SEND_KEY_SHA256')||'';
   const actor=Deno.env.get('WARREN_WILL_BUZZ_SEND_ACTOR')||'';
   if(!/^[a-f0-9]{64}$/.test(expected)||!uid(actor)){
    return reply({ok:false,error:'Buzz booking send is not configured.'},503);
   }
   if(!/^[a-f0-9]{64}$/.test(key)){
    return reply({ok:false,error:'Invalid integration credential.'},401);
   }
   const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)));
   const configured=expected.match(/../g)!.map(value=>parseInt(value,16));
   if(bytes.reduce((difference,value,index)=>difference|(value^configured[index]),0)!==0){
    return reply({ok:false,error:'Invalid integration credential.'},401);
   }
   const authorization=await sb.rpc('warren_will_buzz_mailbox_authorized',{p_digest:expected});
   if(authorization.error)return reply({ok:false,error:'Mailbox authorization is unavailable.'},503);
   if(authorization.data!==true)return reply({ok:false,error:'Invalid integration credential.'},401);
   const assignment=await sb.from('crm_user_roles').select('role,scopes').eq('user_id',actor).eq('active',true).maybeSingle();
   if(assignment.error)return reply({ok:false,error:'Booking role lookup is unavailable.'},503);
   const role=assignment.data;
   if(role?.role!=='artist'&&(role?.role!=='management'||!Array.isArray(role.scopes)||!role.scopes.includes('warren'))){
    return reply({ok:false,error:'An active Warren Will booking role is required.'},403);
   }
   identity={actor,role:'team',owner:false,isAdmin:false};
  }else if(b.action==='sync_job'){
   const token=req.headers.get('x-booking-sync-token')||'';
   const hash=token?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))).map(x=>x.toString(16).padStart(2,'0')).join(''):'';
   const state=ok(await sb.from('booking_mail_sync_state').select('job_token_hash').eq('mailbox',MAILBOX).single());
   if(!hash||hash!==state.job_token_hash)return reply({ok:false,error:'Invalid scheduler credential.'},401);
   const owner=ok(await sb.from('crm_user_roles').select('user_id').eq('role','artist').eq('active',true).limit(1).single());
   identity={actor:owner.user_id,role:'client',owner:true,isAdmin:false};
  }else identity=await crmIdentity(req,sb);if(!identity)return reply({ok:false,error:'Please sign in again.'},401);if(!['team','client'].includes(identity.role))return reply({ok:false,error:'Booking management access required.'},403);
  const password=Deno.env.get('BOOKING_MAILBOX_PASSWORD')||'';
  async function leads(){return ok(await sb.rpc('booking_enrichment_list',{actor:identity.actor,period_start:new Date().toISOString().slice(0,7)+'-01',period_end:new Date(new Date().getUTCFullYear()+1,0,1).toISOString().slice(0,10)})).leads;}
  if(b.action==='status'){
   const health=ok(await sb.from('booking_mail_sync_state').select('last_success_at,last_started_at,last_error,more_waiting,schedule_enabled').eq('mailbox',MAILBOX).single());
   const checks=ok(await sb.from('booking_mail_checks').select('id,state,created_at,received_at,result').order('created_at',{ascending:false}).limit(1));
   const unmatched=identity.owner||identity.isAdmin?ok(await sb.from('booking_mail_unmatched').select('mailbox_key,sender,subject,received_at').eq('status','pending').order('received_at',{ascending:false}).limit(50)):[];
   return reply({ok:true,mailbox:MAILBOX,configured:!!password,missing:password?[]:['BOOKING_MAILBOX_PASSWORD'],health,check:checks[0]||null,unmatched});
  }
  if(b.action==='messages'){if(!uid(b.opportunity_id))throw Error('Choose a shared prospect.');if(!(await leads()).some((l:any)=>l.opportunity_id===b.opportunity_id))throw Error('Shared prospect required.');return reply({ok:true,messages:ok(await sb.from('booking_mail_messages').select('id,direction,sender,recipient,subject,body_text,state,message_id,reply_to_message_id,attachment_ids,attachment_warnings,created_at,sent_copy_saved,error_code').eq('opportunity_id',b.opportunity_id).order('created_at',{ascending:false}).limit(100))});}
  if(!password)return reply({ok:false,error:'Mailbox connection pending. Add BOOKING_MAILBOX_PASSWORD in Supabase Edge Function secrets for booking@warrenwilliam.de. Passwords are never entered in task comments.'},409);
  const {nodemailer,ImapFlow,simpleParser,htmlToText}=await libraries();
  // Maintenance credentials can check this fixed mailbox, never choose a recipient.
  if(b.action==='sync_job'&&b.mailbox_check===true){
   if(!['send','check'].includes(b.phase))throw Error('Choose a mailbox check phase.');
   return reply(await mailboxTest(sb,identity.actor,{id:b.id,action:b.phase==='send'?'test_send':'test_check'},password,{nodemailer,ImapFlow,simpleParser}));
  }
  if(b.action==='verify'){
   const client=imap(ImapFlow,password),transport=smtp(nodemailer,password);try{await transport.verify();await client.connect();await client.mailboxOpen('INBOX',{readOnly:true});return reply({ok:true,smtp_verified:true,imap_verified:true,mailbox:MAILBOX});}catch{return reply({ok:false,error:'IONOS sign-in or connection failed. Verify the mailbox password and IMAP/SMTP access.'},409);}finally{transport.close();await client.logout().catch(()=>{});}
  }
  // Owner decision 2026-12-30: mail may go to this mailbox or anyone it has already corresponded with.
  // Opt-outs still apply, and shared leads use 'send' so their CRM history stays complete.
  if(b.action==='send_contact'){
   const to=String(b.to||'').trim().toLowerCase();if(!uid(b.id)||!/^[^\s@<>,;:"()]+@[^\s@<>,;:"()]+\.[^\s@<>,;:"()]+$/.test(to)||typeof b.subject!=='string'||!b.subject.trim()||b.subject.length>250||/[\r\n]/.test(b.subject)||typeof b.body!=='string'||!b.body.trim()||b.body.length>6000||!Array.isArray(b.files)||b.files.length>5)throw Error('Check the recipient, subject, text and files.');
   if(to!==MAILBOX){
    const known=(await leads()).filter((l:any)=>String(l.email||'').toLowerCase()===to);
    const contacts=ok(await sb.from('contacts').select('email,opt_out_at,opportunities(do_not_contact,pipeline_stage)').ilike('email',to.replace(/[\\%_]/g,'\\$&')));
    if(known.some((l:any)=>l.suppressed)||contacts.some((c:any)=>c.opt_out_at||(c.opportunities||[]).some((o:any)=>o.do_not_contact||['Do not contact','Not interested'].includes(o.pipeline_stage))))throw Error('This contact opted out or declined. Nothing was sent.');
    if(known.length)throw Error('This is a shared lead. Use the CRM send so the conversation is recorded.');
   }
   const attachments=b.files.map((f:any)=>{const content=Buffer.from(String(f?.content||''),'base64');if(!/^[\w.-]{1,120}\.pdf$/.test(String(f?.filename))||content.subarray(0,5).toString()!=='%PDF-')throw Error('Only PDF files can be attached.');return {filename:f.filename,content,contentType:'application/pdf'};});
   const messageId=`<ww-contact-${b.id}@warrenwilliam.de>`,client=imap(ImapFlow,password),transport=smtp(nodemailer,password);
   try{
    await client.connect();const boxes=await client.list(),folder=boxes.find((x:any)=>x.specialUse==='\\Sent');if(!folder)throw Error('Sent folder unavailable. Nothing was sent.');
    for(const path of [folder.path,'INBOX']){await client.mailboxOpen(path,{readOnly:true});if((await client.search({header:{'Message-ID':messageId}},{uid:true}))?.length)return reply({ok:true,existing:true});}
    let correspondent=to===MAILBOX;
    const others=boxes.filter((x:any)=>x.path!=='INBOX'&&x.path!==folder.path&&!['\\Junk','\\Trash','\\Drafts'].includes(x.specialUse)).map((x:any)=>x.path);
    for(const path of ['INBOX',folder.path,...others]){
     if(correspondent)break;
     await client.mailboxOpen(path,{readOnly:true});
     const ids=await client.search({or:[{from:to},{to},{cc:to}]},{uid:true});
     // IMAP matches substrings, so confirm the exact address.
     for(const id of (ids||[]).slice(-10).reverse()){const e=(await client.fetchOne(id,{envelope:true},{uid:true}))?.envelope;if([...(e?.from||[]),...(e?.to||[]),...(e?.cc||[])].some((x:any)=>x.address?.toLowerCase()===to)){correspondent=true;break;}}
    }
    if(!correspondent)throw Error('This address is not in the Warren Will mailbox. Nothing was sent.');
    if(b.dry_run===true)return reply({ok:true,dry_run:true,to});
    const message=await nodemailer.createTransport({streamTransport:true,buffer:true,newline:'windows'}).sendMail({from:`Warren Will Booking <${MAILBOX}>`,to,subject:b.subject,text:b.body,attachments,messageId,disableFileAccess:true,disableUrlAccess:true});
    const sent=await transport.sendMail({envelope:{from:MAILBOX,to:[to]},raw:message.message});if(!sent.accepted?.length)throw Error('The mail server did not accept the email.');
    let saved=false;try{await client.append(folder.path,message.message,['\\Seen']);saved=true;}catch{}
    return reply({ok:true,smtp_accepted:true,sent_copy_saved:saved});
   }finally{transport.close();await client.logout().catch(()=>{});}
  }
  if(b.action==='reconcile_send'){
   if(!uid(b.id))throw Error('Choose an email to check.');
   const message=ok(await sb.from('booking_mail_messages').select('*').eq('id',b.id).single());
   if(!(await leads()).some((l:any)=>l.opportunity_id===message.opportunity_id)||message.direction!=='outbound')throw Error('Shared conversation required.');
   if(!['sending','uncertain'].includes(message.state))return reply({ok:true,confirmed:message.state==='sent'});
   if(Date.now()-Date.parse(message.created_at)<120000)throw Error('This send may still be running. Wait two minutes before checking its result.');
   const client=imap(ImapFlow,password);try{
    await client.connect();const boxes=await client.list(),folder=boxes.find((x:any)=>x.specialUse==='\\Sent');if(!folder)throw Error('Sent folder unavailable. Review the result in IONOS.');
    await client.mailboxOpen(folder.path,{readOnly:true});const messageId=message.message_id||`<ww-${message.id}@warrenwilliam.de>`;
    const ids=await client.search({header:{'Message-ID':messageId}},{uid:true});if(!ids?.length)return reply({ok:true,confirmed:false,message:'No Sent-folder proof found. Keep this email paused and check IONOS or provider delivery logs before retrying.'});
    const full=await client.fetchOne(ids[ids.length-1],{source:true},{uid:true});const parsed=await simpleParser(full.source);
    if(parsed.messageId!==messageId||!parsed.to?.value?.some((x:any)=>x.address?.toLowerCase()===message.recipient.toLowerCase())||parsed.from?.value?.[0]?.address?.toLowerCase()!==MAILBOX||String(parsed.text||'').trim()!==message.body_text.trim())throw Error('Sent copy does not match this email. Review it in IONOS.');
    ok(await sb.rpc('booking_mail_finish',{actor:identity.actor,p:{id:message.id,opportunity_id:message.opportunity_id,direction:'outbound',subject:message.subject,message_id:messageId,created_at:message.created_at,follow_up_date:businessDays(new Date(message.created_at)),sent_copy_saved:true}}));return reply({ok:true,confirmed:true,message:'Matching Sent copy found. The CRM record is confirmed; nothing was sent again.'});
   }finally{await client.logout().catch(()=>{});}
  }
  if(b.action==='send'){
   if(!uid(b.id)||!uid(b.opportunity_id)||!email(b.to)||!String(b.subject||'').trim()||String(b.subject).length>250||/[\r\n]/.test(b.subject)||!String(b.body||'').trim()||String(b.body).length>6000||b.reviewed!==true||!Array.isArray(b.attachment_ids)||b.attachment_ids.length>5||b.attachment_ids.some((id:unknown)=>!uid(id)))throw Error('Review the recipient, subject, text and selected attachments.');
   const lead=(await leads()).find((l:any)=>l.opportunity_id===b.opportunity_id);if(!lead)throw Error('Shared prospect required.');
   const existing=ok(await sb.from('booking_mail_messages').select('id,state,opportunity_id,recipient').eq('id',b.id).maybeSingle());if(existing){if(existing.opportunity_id!==lead.opportunity_id||existing.recipient!==b.to)throw Error('Email identifier already belongs to another conversation.');return reply({ok:true,existing:true,message:existing});}
   let recipient=lead.email;
   if(b.reply_to_id){const parent=ok(await sb.from('booking_mail_messages').select('direction,sender,state').eq('id',b.reply_to_id).eq('opportunity_id',lead.opportunity_id).single());if(parent.direction!=='inbound'||parent.state!=='received')throw Error('Choose a received reply from this conversation.');recipient=parent.sender;}
   // Owner decision 2026-12-20: no verification, outreach-basis or draft-review gate. Opt-outs, lead version and recipient checks still apply.
   if(lead.suppressed||recipient!==b.to||lead.version!==b.version)throw Error('Refresh this lead and confirm the business email before sending.');
   // First emails to a new contact carry a plain way to opt out.
   const earlier=ok(await sb.from('booking_mail_messages').select('id').eq('opportunity_id',lead.opportunity_id).in('state',['sent','received']).limit(1));
   const first=!b.reply_to_id&&!earlier.length;
   if(first&&!/Stopp|“stop”/.test(b.body))b.body=b.body.trimEnd()+'\n\n'+(/\b(und|für|ich|euch|wir)\b/i.test(b.body)?'Keine weiteren Mails von uns? Antworte einfach mit „Stopp“.':'Don’t want any more emails from us? Just reply “stop”.');
   const attachments=[];let total=0;
   for(const id of [...new Set(b.attachment_ids)]){const a=ok(await sb.from('booking_media').select('*').eq('id',id).eq('status','ready').eq('kind','file').single());if(a.opportunity_id&&a.opportunity_id!==lead.opportunity_id)throw Error('Attachment belongs to another lead.');total+=a.size_bytes;if(total>10*1024*1024)throw Error('Keep email attachments under 10 MB in total; use YouTube or SoundCloud links for large media.');const file=ok(await sb.storage.from('booking-media').download(a.storage_path));attachments.push({filename:a.filename,content:Buffer.from(await file.arrayBuffer()),contentType:a.mime_type});}
   let replyMessage:string|undefined;if(b.reply_to_id){const parent=ok(await sb.from('booking_mail_messages').select('message_id').eq('id',b.reply_to_id).eq('opportunity_id',lead.opportunity_id).single());replyMessage=/^<[^<>\r\n ]+>$/.test(parent.message_id||'')?parent.message_id:undefined;}
   const generator=nodemailer.createTransport({streamTransport:true,buffer:true,newline:'windows'}),compiled=await generator.sendMail({from:`Warren Will Booking <${MAILBOX}>`,replyTo:MAILBOX,to:recipient,subject:b.subject,text:b.body,html:b.layout==="warren_club_photo"?visualPitch(b.body):undefined,inReplyTo:replyMessage,references:replyMessage,attachments,headers:first?{'List-Unsubscribe':`<mailto:${MAILBOX}?subject=Stopp>`}:undefined,disableFileAccess:true,disableUrlAccess:true,messageId:`<ww-${b.id}@warrenwilliam.de>`});
   const claim=await sb.from('booking_mail_messages').insert({id:b.id,opportunity_id:lead.opportunity_id,direction:'outbound',sender:MAILBOX,recipient,subject:b.subject,body_text:b.body,state:'sending',message_id:compiled.messageId,reply_to_message_id:replyMessage||null,attachment_ids:b.attachment_ids,created_by:identity.actor});if(claim.error){if(claim.error.code==='23505')throw Error('Another email for this lead is sending or needs its delivery result checked. Refresh the conversation before trying again.');throw Error('Could not reserve the email. Nothing was sent.');}
   const transport=smtp(nodemailer,password);let accepted=false,savedCopy=false;
   try{
    const fresh=(await leads()).find((l:any)=>l.opportunity_id===lead.opportunity_id);if(!fresh||fresh.suppressed||fresh.email!==lead.email||fresh.version!==b.version)throw Error('lead_changed');
    const sent=await transport.sendMail({envelope:{from:MAILBOX,to:[recipient]},raw:compiled.message});accepted=sent.accepted?.some((x:any)=>String(x).toLowerCase()===recipient.toLowerCase())===true;if(!accepted)throw Error('smtp_not_accepted');
    const client=imap(ImapFlow,password);try{await client.connect();const boxes=await client.list(),folder=boxes.find((x:any)=>x.specialUse==='\\Sent');if(folder){await client.append(folder.path,compiled.message,['\\Seen']);savedCopy=true;}}catch{}finally{await client.logout().catch(()=>{});}
    ok(await sb.rpc('booking_mail_finish',{actor:identity.actor,p:{id:b.id,opportunity_id:lead.opportunity_id,direction:'outbound',subject:b.subject,message_id:compiled.messageId,created_at:new Date().toISOString(),follow_up_date:businessDays(),sent_copy_saved:savedCopy}}));
    return reply({ok:true,message:{id:b.id,state:'sent',smtp_accepted:true,sent_copy_saved:savedCopy}});
   }catch(e){const beforeSend=e instanceof Error&&e.message==='lead_changed';await sb.from('booking_mail_messages').update({state:beforeSend?'failed':'uncertain',error_code:beforeSend?'lead_changed':accepted?'sent_logging_incomplete':'smtp_result_uncertain'}).eq('id',b.id).eq('state','sending');return reply({ok:false,error:beforeSend?'Lead changed. Nothing was sent. Refresh before reviewing again.':'The delivery result needs checking in IONOS Sent before retrying. This email will not be sent again automatically.'},409);}finally{transport.close();}
  }
  if(b.action==='test_send'||b.action==='test_check')return reply(await mailboxTest(sb,identity.actor,b,password,{nodemailer,ImapFlow,simpleParser}));
  if(b.action==='sync'||b.action==='sync_job'||b.action==='link_message'){
   if(b.action==='link_message'&&!(identity.owner||identity.isAdmin))throw Error('Mailbox owner or administrator access required.');
   return reply(await syncMailbox(sb,identity.actor,b,password,await leads(),{ImapFlow,simpleParser,htmlToText}));
  }
  if(b.action==='ignore_message'){
   if(!(identity.owner||identity.isAdmin))throw Error('Mailbox owner or administrator access required.');
   ok(await sb.from('booking_mail_unmatched').update({status:'ignored'}).eq('mailbox_key',b.mailbox_key).eq('status','pending'));
   return reply({ok:true});
  }
  throw Error('Unknown mailbox action.');
 }catch(e){return reply({ok:false,error:e instanceof Error?e.message:'Could not complete the mailbox action.'},400);}
});

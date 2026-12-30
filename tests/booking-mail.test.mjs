import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {randomUUID,webcrypto,createHash} from 'node:crypto';
import nodemailer from 'nodemailer';
import {simpleParser} from 'mailparser';
import {htmlToText} from 'html-to-text';

const ACTOR=randomUUID(),LEAD=randomUUID(),FILE=randomUUID();
const source=stripTypeScriptTypes(fs.readFileSync(new URL('../supabase/functions/booking-mail/index.ts',import.meta.url),'utf8').replace(/^import .*\n/gm,'').replace(/^async function libraries\(\).*$/m,'async function libraries(){return fixtures;}'));
function mailbox(options={}){
 const lead={opportunity_id:LEAD,email:'booker@example.test',version:4,verification_status:'verified',enrichment:{email_permission:'invited',permission_note:'Published invitation for artist applications'},...options.lead};
 const records=[...(options.records||[])],state=[{mailbox:'booking@warrenwilliam.de',last_uid:0,uid_validity:'9',job_token_hash:options.jobToken?createHash('sha256').update(options.jobToken).digest('hex'):null}],processed=[],unmatched=[],checks=[],media=[{id:FILE,kind:'file',status:'ready',filename:'press-kit.pdf',storage_path:'test/press-kit.pdf',mime_type:'application/pdf',size_bytes:12,...options.file}],wire=[],uploads=[],opens=[],calls=[];
 let handler,listCalls=0;
 function query(table){let operation='select',values,filters=[],one=false;
  const q={select(){return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},in(k,v){filters.push(r=>v.includes(r[k]));return q;},ilike(k,v){filters.push(r=>String(r[k]).toLowerCase()===v.replace(/\\(.)/g,'$1').toLowerCase());return q;},order(){return q;},limit(){return q;},maybeSingle(){one=true;return q;},single(){one=true;return q;},insert(p){operation='insert';values=p;return q;},upsert(p){operation='upsert';values=p;return q;},delete(){operation='delete';return q;},update(p){operation='update';values=p;return q;},then(resolve,reject){try{
   const rows=({booking_media:media,booking_mail_messages:records,booking_mail_sync_state:state,booking_mail_processed:processed,booking_mail_unmatched:unmatched,booking_mail_checks:checks,contacts:options.contacts||[],crm_user_roles:[{user_id:ACTOR,role:'artist',active:true}]})[table]||[],matched=rows.filter(r=>filters.every(f=>f(r)));let data,error=null;
   if(operation==='insert'){if(rows.some(r=>r.id===values.id))error={code:'23505'};else {rows.push({...values});data=values;}}
   else if(operation==='upsert'){const key=values.mailbox_key?'mailbox_key':'id';const old=rows.find(r=>r[key]===values[key]);if(old)Object.assign(old,values);else rows.push({...values});data=values;}
   else if(operation==='delete'){for(const row of matched)rows.splice(rows.indexOf(row),1);data=matched;}
   else if(operation==='update'){matched.forEach(r=>Object.assign(r,values));data=matched;}
   else data=one?(matched[0]||null):matched;
   return Promise.resolve({data,error}).then(resolve,reject);
  }catch(e){return Promise.reject(e).then(resolve,reject);}}};return q;
 }
 const sb={from:query,rpc:async(name,args)=>{
  calls.push({name,args});if(name==='warren_will_buzz_mailbox_authorized')return {data:options.buzzAuthorized===true,error:null};if(name==='booking_pitch_send_review')return options.pitchReviewFailure?{error:{message:'First pitch needs booking readiness and an approved saved draft.'}}:{data:true,error:null};if(name==='booking_mail_lease'){if(options.busy)return {data:{busy:true},error:null};state[0].lease_id=args.token;return {data:{...state[0]},error:null};}if(name==='booking_enrichment_list'){listCalls++;if(options.changeBeforeSend&&listCalls===2)lead.version++;return {data:{leads:[lead]},error:null};}
  if(options.finishFailure)return {data:null,error:{message:'Test persistence failure'}};
  const p=args.p;if(p.direction==='outbound'){Object.assign(records.find(r=>r.id===p.id),{state:'sent',sent_copy_saved:p.sent_copy_saved,message_id:p.message_id});lead.version++;return {data:{id:p.id},error:null};}
  if(records.some(r=>r.mailbox_key===p.mailbox_key))return {data:{duplicate:true},error:null};records.push({...p,state:'received'});return {data:{id:p.id},error:null};
 },storage:{from:()=>({download:async()=>({data:new Blob(['PDF contents']),error:null}),upload:async(path,content)=>{uploads.push({path,content});return {data:{},error:null};},remove:async()=>({data:{},error:null})})}};
 class FakeImap{
  async connect(){if(options.imapFailure)throw Error('mock IMAP unavailable');}
  async mailboxOpen(folder,settings){opens.push({folder,settings});return {uidValidity:options.validity||9};}
  async list(){return [{specialUse:'\\Sent',path:'Sent'}];}
  async append(folder,content,flags){calls.push({append:{folder,content,flags}});}
  async logout(){}
  async search(q){if(options.contactMail&&q?.header)return [];return options.incoming?.map((_,i)=>i+1)||[];}
  async fetchOne(id,fields){const item=options.incoming[id-1];return fields.source?{source:item.raw||Buffer.from('From: unrelated@example.test\r\nTo: booking@warrenwilliam.de\r\nSubject: Unknown\r\n\r\nPrivate message')}:item.meta;}
 }
 const fixtures={simpleParser,htmlToText,ImapFlow:FakeImap,nodemailer:{createTransport:config=>{
  if(config.streamTransport)return nodemailer.createTransport(config);
  assert.equal(config.host,'smtp.ionos.de');assert.equal(config.port,465);assert.equal(config.secure,true);
  return {verify:async()=>{if(options.smtpFailure)throw Error('Mock SMTP refused');},close(){},sendMail:async payload=>{wire.push(payload);if(options.smtpFailure)throw Error('Mock uncertain SMTP');return {accepted:options.rejectRecipient?[]:payload.envelope?.to||['booking@warrenwilliam.de']};}};
 }}};
 const ctx={Request,Response,URL,Blob,Buffer,Date,Intl,Set,Number,String,JSON,Error,crypto:{randomUUID,subtle:webcrypto.subtle},TextEncoder,fixtures,createClient:()=>sb,crmIdentity:async()=>options.unauthenticated?null:({actor:ACTOR,role:'team',isAdmin:options.admin??true}),Deno:{serve:f=>handler=f,env:{get:k=>k==='BOOKING_MAILBOX_PASSWORD'?'test-placeholder-never-a-live-password':options.env?.[k]||''}}};
 vm.createContext(ctx);vm.runInContext(source,ctx);
 const send={action:'send',id:randomUUID(),opportunity_id:LEAD,version:4,to:lead.email,subject:'Music for your venue',body:'Hello, here is our reviewed booking pitch.',reviewed:true,attachment_ids:[FILE]};
 return {lead,records,state,processed,unmatched,checks,wire,uploads,opens,calls,ctx,send,request:async(body,headers={})=>{const r=await handler(new Request('https://example.test',{method:'POST',headers,body:JSON.stringify(body)}));return {status:r.status,body:await r.json()};}};
}

const OPT_OUT=/\n\n(Keine weiteren Mails von uns\? Antworte einfach mit „Stopp“\.|Don’t want any more emails from us\? Just reply “stop”\.)$/;
test('SMTP MIME round-trip preserves text and attachments; retry with old lead version never resends',async()=>{
 const m=mailbox();const result=await m.request(m.send);assert.equal(result.body.ok,true);assert.equal(result.body.message.sent_copy_saved,true);assert.equal(m.wire.length,1);
 const parsed=await simpleParser(m.wire[0].raw);assert.equal(parsed.from.value[0].address,'booking@warrenwilliam.de');assert.equal(parsed.to.value[0].address,m.lead.email);assert.equal(parsed.subject,m.send.subject);assert.equal(parsed.text.trim().replace(OPT_OUT,''),m.send.body);assert.equal(parsed.attachments[0].filename,'press-kit.pdf');assert.equal(parsed.attachments[0].content.toString(),'PDF contents');assert.equal(m.records[0].state,'sent');
 assert.equal((await m.request(m.send)).body.existing,true);assert.equal(m.wire.length,1);
 assert.equal((await m.request({...m.send,to:'another@example.test'})).body.ok,false);assert.equal(m.wire.length,1);
});
test('Opt-outs, attachment ownership and size are checked before SMTP; outreach basis and verification no longer block',async()=>{
 for(const options of [{lead:{suppressed:true}},{file:{opportunity_id:randomUUID()}},{file:{size_bytes:11*1048576}}]){const m=mailbox(options);assert.equal((await m.request(m.send)).body.ok,false);assert.equal(m.wire.length,0);}
 const m=mailbox();for(const patch of [{reviewed:false},{subject:'Injected\r\nBcc: other@example.test'},{attachment_ids:Array(6).fill(FILE)},{body:'a'.repeat(6001)}])assert.equal((await m.request({...m.send,...patch})).body.ok,false);assert.equal(m.wire.length,0);
});
test('Concurrent prospect change prevents dispatch and uncertain SMTP results cannot auto-retry',async()=>{
 const changed=mailbox({changeBeforeSend:true});assert.equal((await changed.request(changed.send)).status,409);assert.equal(changed.wire.length,0);assert.equal(changed.records[0].state,'failed');
 for(const options of [{smtpFailure:true},{finishFailure:true}]){const m=mailbox(options);assert.equal((await m.request(m.send)).status,409);assert.equal(m.records[0].state,'uncertain');assert.equal((await m.request(m.send)).body.existing,true);assert.equal(m.wire.length,1);}
});
test('Sent-copy failure remains distinguishable from SMTP failure; connection errors are actionable',async()=>{
 const m=mailbox({imapFailure:true});const r=await m.request(m.send);assert.equal(r.body.ok,true);assert.equal(r.body.message.sent_copy_saved,false);assert.equal(m.records[0].state,'sent');
 assert.equal((await m.request({action:'verify'})).status,409);const good=mailbox();assert.equal((await good.request({action:'verify'})).body.imap_verified,true);assert.equal(good.opens[0].folder,'INBOX');assert.equal(good.opens[0].settings.readOnly,true);
});
test('Inbox imports HTML-only replies and attachments as plain text, leaves mailbox unchanged and deduplicates',async()=>{
 const raw=(await nodemailer.createTransport({streamTransport:true,buffer:true}).sendMail({from:'booker@example.test',to:'booking@warrenwilliam.de',subject:'Re: Artist booking',html:'<p>Thank you. <strong>Can you play Friday?</strong></p><script>alert(1)</script>',attachments:[{filename:'offer.pdf',content:Buffer.from('PDF offer'),contentType:'application/pdf'}]})).message;
 const incoming=[{raw,meta:{size:raw.length,internalDate:new Date('2026-11-17T09:00:00Z'),envelope:{from:[{address:'booker@example.test'}]}}},{meta:{size:20,envelope:{from:[{address:'unrelated@example.test'}]}}},{meta:{size:20}}];
 const m=mailbox({incoming});let r=await m.request({action:'sync'});assert.equal(r.body.ok,true);assert.equal(r.body.imported,1);assert.match(m.records[0].body_text,/Can you play Friday/);assert.ok(!m.records[0].body_text.includes('<strong>'));assert.equal(m.records[0].attachment_ids.length,1);assert.equal(m.uploads.length,1);assert.equal((await m.request({action:'sync'})).body.imported,0);assert.equal(m.records.length,1);assert.equal(m.uploads.length,1);assert.ok(m.opens.every(o=>o.settings.readOnly));
});
test('Follow-up scheduling uses the Berlin calendar across midnight and weekends',()=>{
 const m=mailbox();assert.equal(m.ctx.businessDays(new Date('2026-11-19T23:30:00Z')),'2026-11-25');assert.equal(m.ctx.businessDays(new Date('2026-11-20T08:00:00Z')),'2026-11-25');
});

test('Replies from another booker match message references and reply goes to that booker',async()=>{
 const parent={id:randomUUID(),opportunity_id:LEAD,direction:'outbound',message_id:'<original@warrenwilliam.de>',state:'sent'};
 const raw=(await nodemailer.createTransport({streamTransport:true,buffer:true}).sendMail({from:'music-director@example.test',to:'booking@warrenwilliam.de',subject:'Re: Artist booking',text:'Please discuss available dates with me.',references:parent.message_id})).message;
 const m=mailbox({records:[parent],incoming:[{raw,meta:{size:raw.length,envelope:{from:[{address:'music-director@example.test'}]},internalDate:new Date()}}]});
 assert.equal((await m.request({action:'sync'})).body.imported,1);const received=m.records.find(r=>r.direction==='inbound');assert.equal(received.sender,'music-director@example.test');assert.equal(m.ctx.matchConversation({from:{value:[{address:received.sender}]}},[m.lead],m.records).lead.opportunity_id,LEAD);
 const reply=await m.request({...m.send,id:randomUUID(),to:received.sender,reply_to_id:received.id});assert.equal(reply.body.ok,true);assert.equal(m.wire[0].envelope.to.join(','),'music-director@example.test');const parsed=await simpleParser(m.wire[0].raw);assert.equal(parsed.inReplyTo,received.message_id);
 assert.equal((await m.request({...m.send,id:randomUUID(),to:'unreviewed@example.test',reply_to_id:received.id})).body.ok,false);
});
test('Mailbox cursor processes all pages without a fifty-lead limit or changing read flags',async()=>{
 const incoming=await Promise.all(Array.from({length:56},async(_,i)=>{const raw=(await nodemailer.createTransport({streamTransport:true,buffer:true}).sendMail({from:'booker@example.test',to:'booking@warrenwilliam.de',subject:'Reply '+i,text:'A real reply in an isolated test.'})).message;return {raw,meta:{size:raw.length,internalDate:new Date(),envelope:{from:[{address:'booker@example.test'}]}}};}));
 const m=mailbox({incoming});assert.equal((await m.request({action:'sync'})).body.imported,25);assert.equal(m.state[0].last_uid,25);assert.equal(m.state[0].more_waiting,true);assert.equal((await m.request({action:'sync'})).body.imported,25);assert.equal((await m.request({action:'sync'})).body.imported,6);assert.equal(m.records.length,56);assert.equal((await m.request({action:'sync'})).body.imported,0);assert.ok(m.opens.every(x=>x.settings.readOnly));
 const busy=mailbox({busy:true});assert.equal((await busy.request({action:'sync'})).body.busy,true);assert.equal(busy.opens.length,0);
});
test('Ten MB files survive MIME expansion; DOCX and unsupported attachment warnings are retained',async()=>{
 const raw=(await nodemailer.createTransport({streamTransport:true,buffer:true}).sendMail({from:'booker@example.test',to:'booking@warrenwilliam.de',subject:'Contract',text:'Please see the files.',attachments:[{filename:'contract.docx',content:Buffer.alloc(10*1048576,65),contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'},{filename:'unsafe.exe',content:'blocked',contentType:'application/octet-stream'}]})).message;
 assert.ok(raw.length>12*1048576);const m=mailbox({incoming:[{raw,meta:{size:raw.length,envelope:{from:[{address:'booker@example.test'}]}}}]});assert.equal((await m.request({action:'sync'})).body.imported,1);assert.equal(m.records[0].body_text.trim(),'Please see the files.');assert.equal(m.records[0].attachment_ids.length,1);assert.match(m.records[0].attachment_warnings[0],/unsafe.exe: unsupported/);
});
test('Delivery reports only match our actual outbound identifiers; private unmatched content is not shared',async()=>{
 const m=mailbox();const match=m.ctx.matchConversation({from:{value:[{address:'mailer-daemon@example.test'}]},headers:new Map([['content-type',{value:'multipart/report'}]]),attachments:[{contentType:'message/rfc822',content:Buffer.from('Message-ID: <outbound@warrenwilliam.de>')} ]},[m.lead],[{id:FILE,opportunity_id:LEAD,direction:'outbound',message_id:'<outbound@warrenwilliam.de>'}]);assert.equal(match.lead.opportunity_id,LEAD);assert.equal(match.bounce,true);assert.equal(match.bounceFor,FILE);
 assert.equal(m.ctx.matchConversation({from:{value:[{address:'postmaster@example.test'}]},text:'booker@example.test'},[m.lead],[]),null);
 const raw=(await nodemailer.createTransport({streamTransport:true,buffer:true}).sendMail({from:'unrelated@example.test',to:'booking@warrenwilliam.de',subject:'Owner review only',text:'PRIVATE BODY'})).message;
 const unknown=mailbox({admin:false,incoming:[{raw,meta:{size:raw.length,envelope:{from:[{address:'unrelated@example.test'}]},internalDate:new Date()}}]});assert.equal((await unknown.request({action:'sync'})).body.imported,0);assert.equal(unknown.records.length,0);assert.equal(unknown.unmatched.length,1);assert.ok(!JSON.stringify(unknown.unmatched).includes('PRIVATE BODY'));assert.equal((await unknown.request({action:'status'})).body.unmatched.length,0);assert.equal((await unknown.request({action:'link_message',mailbox_key:unknown.unmatched[0].mailbox_key,opportunity_id:LEAD})).body.ok,false);
});
test('An internal self-test sends only to the booking mailbox and never writes prospect interactions',async()=>{
 const m=mailbox(),id=randomUUID();const result=await m.request({action:'test_send',id,to:'unrelated@example.test'});assert.equal(result.body.check.state,'waiting');assert.equal(m.wire.length,1);assert.equal(m.wire[0].to,'booking@warrenwilliam.de');assert.equal(m.wire[0].attachments.map(x=>x.filename).join(','),'crm-check.pdf,crm-check.docx');assert.equal(m.records.length,0);assert.equal(m.calls.some(c=>c.name==='booking_mail_finish'),false);assert.equal((await m.request({action:'test_send',id})).body.check.state,'waiting');assert.equal(m.wire.length,1);
});
test('Uncertain sends reconcile against the actual Sent copy without sending a second email',async()=>{
 const id=randomUUID(),mid=`<ww-${id}@warrenwilliam.de>`,body='Reviewed booking question.';
 const raw=(await nodemailer.createTransport({streamTransport:true,buffer:true}).sendMail({from:'booking@warrenwilliam.de',to:'booker@example.test',subject:'Booking',text:body,messageId:mid})).message;
 const record={id,opportunity_id:LEAD,direction:'outbound',state:'uncertain',sender:'booking@warrenwilliam.de',recipient:'booker@example.test',subject:'Booking',body_text:body,message_id:mid,created_at:'2026-11-20T10:00:00Z'};
 const m=mailbox({records:[record],incoming:[{raw,meta:{size:raw.length}}]});assert.equal((await m.request({action:'reconcile_send',id})).body.confirmed,true);assert.equal(m.records[0].state,'sent');assert.equal(m.wire.length,0);assert.equal((await m.request({action:'reconcile_send',id})).body.confirmed,true);assert.ok(m.opens.every(x=>x.settings.readOnly));
 const absent=mailbox({records:[{...record,state:'uncertain'}]});assert.equal((await absent.request({action:'reconcile_send',id})).body.confirmed,false);assert.equal(absent.records[0].state,'uncertain');assert.equal(absent.wire.length,0);
});

test('Maintenance authentication permits only sync and a fixed-recipient mailbox check',async()=>{
 const token='isolated-test-token',m=mailbox({jobToken:token,unauthenticated:true}),id=randomUUID();
 assert.equal((await m.request({action:'sync_job',mailbox_check:true,phase:'send',id})).status,401);
 const result=await m.request({action:'sync_job',mailbox_check:true,phase:'send',id,to:'booker@example.test'},{'x-booking-sync-token':token});assert.equal(result.body.ok,true);assert.equal(m.wire[0].to,'booking@warrenwilliam.de');assert.equal(m.records.length,0);
 assert.equal((await m.request({...m.send},{'x-booking-sync-token':token})).status,401);
});

test('Unverified lead without outreach basis or approved draft is sent when the recipient matches',async()=>{const x=mailbox({lead:{verification_status:'needs_review',enrichment:{}},pitchReviewFailure:true});const r=await x.request({...x.send,attachment_ids:[]});assert.equal(r.body.ok,true);assert.equal(x.wire.length,1);assert.equal(x.calls.some(c=>c.name==='booking_pitch_send_review'),false);});

test('Buzz send is opt-in, checks the current integration grant and reuses CRM send validation',async()=>{
 const key='a'.repeat(64);
 const digest=createHash('sha256').update(key).digest('hex');
 const env={WARREN_WILL_BUZZ_SEND_KEY_SHA256:digest,WARREN_WILL_BUZZ_SEND_ACTOR:ACTOR};
 const headers={'x-warren-pipeline-key':key};
 for(const options of [{},{env,buzzAuthorized:false},{env:{...env,WARREN_WILL_BUZZ_SEND_ACTOR:randomUUID()},buzzAuthorized:true}]){
  const m=mailbox(options);
  assert.ok((await m.request(m.send,headers)).status>=400);
  assert.equal(m.wire.length,0);
 }
 const m=mailbox({env,buzzAuthorized:true,unauthenticated:true});
 assert.equal((await m.request(m.send,{'x-warren-pipeline-key':'b'.repeat(64)})).status,401);
 assert.equal((await m.request({action:'sync'},headers)).status,403);
 assert.equal((await m.request({action:'status'},headers)).status,403);
 assert.equal((await m.request({...m.send,to:'different@example.test'},headers)).body.ok,false);
 assert.equal(m.wire.length,0);
 assert.equal((await m.request(m.send,headers)).body.message.smtp_accepted,true);
 assert.equal(m.records[0].created_by,ACTOR);
 assert.equal((await m.request(m.send,headers)).body.existing,true);
 assert.equal(m.wire.length,1);
});

test('Warren club-photo layout adds an escaped HTML part while keeping the reviewed text unchanged',async()=>{
 const m=mailbox();const body='Hallo <Team> & Co,\n\nMnml Tech House: https://youtu.be/Dud1rcGPxf4\n\nWäre das ein Sound für euer nächstes Warm-up?';
 const r=await m.request({...m.send,body,attachment_ids:[],layout:'warren_club_photo'});assert.equal(r.body.ok,true);
 const parsed=await simpleParser(m.wire[0].raw);assert.equal(parsed.text.trim().replace(OPT_OUT,''),body);assert.match(parsed.text,OPT_OUT);
 assert.match(parsed.html,/gig-club-front\.jpg/);assert.match(parsed.html,/href="https:\/\/youtu\.be\/Dud1rcGPxf4"/);assert.match(parsed.html,/Hallo &lt;Team&gt; &amp; Co/);assert.doesNotMatch(parsed.html,/<Team>/);
 const plain=mailbox();await plain.request({...plain.send,attachment_ids:[]});assert.equal((await simpleParser(plain.wire[0].raw)).html,false);
 const bad=mailbox();const refused=await bad.request({...bad.send,attachment_ids:[],layout:'warren_club_photo'});assert.equal(refused.body.ok,false);assert.equal(bad.wire.length,0);
});

test('Contact mail reaches only exact mailbox correspondents and respects opt-outs and shared leads',async()=>{
 const known='anna@example.test',incoming=[{meta:{envelope:{from:[{address:known}],to:[{address:'booking@warrenwilliam.de'}]}}}];
 const mail=to=>({action:'send_contact',id:randomUUID(),to,subject:'Hello',body:'Hello there',files:[]});
 const m=mailbox({contactMail:true,incoming});
 assert.equal((await m.request(mail(known))).body.ok,true);assert.equal(JSON.stringify(m.wire[0].envelope.to),JSON.stringify([known]));
 for(const bad of ['anna@example.tes','stranger@example.test','a@example.test,b@example.test',m.lead.email])assert.equal((await m.request(mail(bad))).body.ok,false);
 assert.equal(m.wire.length,1);
 for(const contact of [{email:known,opt_out_at:'2026-01-01'},{email:known,opportunities:[{pipeline_stage:'Not interested'}]}]){
  const blocked=mailbox({contactMail:true,incoming,contacts:[contact]});assert.equal((await blocked.request(mail(known))).body.ok,false);assert.equal(blocked.wire.length,0);
 }
});

test('Only the first email to a contact carries the opt-out line and header',async()=>{
 const first=mailbox();await first.request({...first.send,body:'Hallo, passt Warren für euch?'});let mail=await simpleParser(first.wire[0].raw);
 assert.match(mail.text,/„Stopp“/);assert.match(String(first.wire[0].raw),/List-Unsubscribe: <mailto:booking@/);assert.match(first.records[0].body_text,/„Stopp“/);
 const later=mailbox({records:[{id:randomUUID(),opportunity_id:LEAD,direction:'outbound',state:'sent'}]});await later.request(later.send);
 assert.doesNotMatch(String(later.wire[0].raw),/List-Unsubscribe/);
});

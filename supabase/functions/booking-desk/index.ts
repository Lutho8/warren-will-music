import {createClient} from 'jsr:@supabase/supabase-js@2.57.4';
import {crmIdentity} from '../_shared/crm-identity.ts';

const MAILBOX='booking@warrenwilliam.de',DOMAIN='warrenwilliam.de';
const cors={'Access-Control-Allow-Origin':'https://www.warrenwill.net','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{...cors,'Content-Type':'application/json'}});
const uuid=(x:unknown)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(x));
const https=(x:string)=>{try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}};
const ok=(r:any)=>{if(r.error)throw Error(r.error.message);return r.data;};
const text=(v:any,max:number)=>{if(typeof v!=='string'||v.length>max)throw Error('Check the booking details and field lengths.');return v.trim();};
const E=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function emailHtml(body:string){
 let html='',cursor=0;
 for(const match of body.matchAll(/https:\/\/[^\s<>]+/g)){
  const start=match.index!,raw=match[0],url=raw.replace(/[.,;!?)]+$/,'');
  html+=E(body.slice(cursor,start));
  html+=https(url)?'<a href="'+E(url)+'">'+E(url)+'</a>':E(url);
  html+=E(raw.slice(url.length));cursor=start+raw.length;
 }
 return html+E(body.slice(cursor));
}
class ProviderError extends Error {code:string;uncertain:boolean;constructor(code:string,uncertain=false){super(code);this.code=code;this.uncertain=uncertain;}}
// Fixed paths only. No contact imports, list updates, scheduling or send endpoint.
async function provider(path:string,key:string,body?:any){
 try{
  const r=await fetch('https://api.brevo.com/v3'+path,{method:body?'POST':'GET',headers:{'api-key':key,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw new ProviderError(r.status===401?'invalid_key':r.status===403?'write_permission_required':r.status===429?'rate_limited':'provider_rejected',!!body&&r.status>=500);
  return await r.json();
 }catch(e){if(e instanceof ProviderError)throw e;throw new ProviderError('provider_unavailable',!!body);}
}
async function verifiedKey(sb:any){
 const key=Deno.env.get('BREVO_API_KEY')||'';if(!key)throw Error('The secure Brevo key is missing.');
 const row=ok(await sb.from('booking_brevo_connection').select('account_email').eq('id',true).single());
 if(!row.account_email)throw Error('Verify the Brevo account in Brevo connection first.');
 const account=await provider('/account',key);
 if(String(account.email||'').toLowerCase()!==row.account_email.toLowerCase())throw Error('The Brevo key belongs to a different account.');
 const [senders,domain]=await Promise.all([provider('/senders?domain='+DOMAIN,key),provider('/senders/domains/'+DOMAIN,key)]);
 if(!senders.senders?.some((s:any)=>s.email?.toLowerCase()===MAILBOX&&s.active===true)||domain.domain!==DOMAIN||domain.authenticated!==true||domain.verified!==true)throw Error('Verify the booking sender and authenticate its domain before creating a draft.');
 return key;
}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 if(req.method!=='POST')return reply({ok:false,error:'Method not allowed.'},405);
 const sb=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 try{
  const identity=await crmIdentity(req,sb);if(!identity)return reply({ok:false,error:'Please sign in again.'},401);
  if(!['team','client'].includes(identity.role))return reply({ok:false,error:'Booking management access required.'},403);
  const b=await req.json(),rpc=async(p:any)=>ok(await sb.rpc('booking_desk',{p,actor:identity.actor}));
  if(b.action==='list')return reply({ok:true,...await rpc({action:'list'}),can_create_brevo:identity.owner||identity.isAdmin===true});
  if(!uuid(b.id))throw Error('Reopen the booking offer or lead.');
  let p:any={action:b.action,id:b.id};
  if(['offer_save','offer_approve','lead_plan'].includes(b.action)){
   if(!Number.isSafeInteger(b.version)||b.version<1)throw Error('Refresh the current version.');p.version=b.version;
  }
  if(b.action==='offer_save'){
   const limits:Record<string,number>={name:120,format:500,genres:300,fee_guidance:500,technical_notes:1000,press_kit_url:1000,music_url:1000,clip_url:1000};
   for(const [name,limit] of Object.entries(limits)){p[name]=text(b[name],limit);if(name.endsWith('_url')&&p[name]&&!https(p[name]))throw Error('Use HTTPS links without embedded credentials.');}
   if(!p.name||!p.press_kit_url||!Array.isArray(b.available_dates)||b.available_dates.length>12||b.available_dates.some((d:any)=>typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)))throw Error('Add a name, press kit and valid available dates.');p.available_dates=b.available_dates;
  }else if(b.action==='offer_approve'){
   if(!identity.owner)return reply({ok:false,error:'Warren must approve the booking offer.'},403);
  }else if(b.action==='lead_plan'){
   if(!Number.isSafeInteger(b.plan_version)||b.plan_version<0||!uuid(b.owner_user_id)||!/^\d{4}-\d{2}-\d{2}$/.test(b.follow_up_date)||!['unknown','confirmed','not_fit'].includes(b.programme_status)||!['unknown','named_booker','invited_submission'].includes(b.route_status)||typeof b.marketing_consent!=='boolean'||b.offer_id&&!uuid(b.offer_id))throw Error('Check the owner, review date, programme and contact route.');
   for(const name of ['programme_note','programme_url','route_note','route_url','marketing_note','next_step']){p[name]=text(b[name],name==='next_step'?500:1000);if(name.endsWith('_url')&&p[name]&&!https(p[name]))throw Error('Use HTTPS evidence links.');}
   Object.assign(p,{plan_version:b.plan_version,owner_user_id:b.owner_user_id,follow_up_date:b.follow_up_date,programme_status:b.programme_status,route_status:b.route_status,offer_id:b.offer_id||null,marketing_consent:b.marketing_consent});
  }else if(b.action==='approve_draft'){
   if(!/^[a-f0-9]{32}$/.test(b.snapshot)||b.reviewed!==true)throw Error('Read the recipient, saved email and offer, then confirm the review.');Object.assign(p,{snapshot:b.snapshot,reviewed:true});
  }else if(['brevo_create','brevo_retry','brevo_reconcile'].includes(b.action)){
   if(!(identity.owner||identity.isAdmin))return reply({ok:false,error:'The artist or CRM administrator creates provider drafts.'},403);
   if(!/^[a-f0-9]{32}$/.test(b.snapshot))throw Error('Review the current saved draft.');
   const desk=await rpc({action:'list'}),lead=desk.leads.find((l:any)=>l.opportunity_id===b.id);
   if(!lead||lead.snapshot!==b.snapshot)throw Error('Draft changed. Reopen and review it.');
   if((lead.enrichment?.draft_attachment_ids||[]).length)throw Error('Use the press-kit link for a Brevo content draft. Keep saved attachments in the one-to-one mailbox workflow.');
   const key=await verifiedKey(sb);
   let claim:any;
   if(['brevo_create','brevo_retry'].includes(b.action)){
    claim=await rpc({action:'brevo_claim',id:b.id,snapshot:b.snapshot,retry:b.action==='brevo_retry'});
    if(!claim.claimed)return reply({ok:true,draft:claim.draft,message:claim.draft.state==='draft'?'This reviewed version already has a Brevo draft.':'A draft attempt already exists. Check its outcome before retrying.',sent:0,imported:0});
   }else{
    const draft=lead.brevo_drafts.find((d:any)=>d.snapshot===b.snapshot&&['creating','uncertain'].includes(d.state));
    if(!draft)throw Error('There is no uncertain draft to reconcile.');claim={draft};
   }
   const draft=claim.draft,name='WW Booking '+draft.id;
   const finish=async(state:string,provider_id:number|null,error_code:string|null)=>rpc({action:'brevo_finish',id:b.id,snapshot:b.snapshot,draft_id:draft.id,state,provider_id,error_code});
   if(b.action==='brevo_reconcile'){
    for(let offset=0;offset<1000;offset+=100){
     const page=await provider('/emailCampaigns?limit=100&offset='+offset,key),matches=(page.campaigns||[]).filter((c:any)=>c.name===name);
     if(matches.length>1)throw Error('Multiple matching provider drafts need manual review in Brevo.');
     if(matches.length===1){const c=await provider('/emailCampaigns/'+matches[0].id,key);if(c.status!=='draft'||(c.recipients?.lists||[]).length||(c.recipients?.segments||[]).length||c.scheduledAt)throw Error('The provider campaign was changed. Review it in Brevo before continuing.');await finish('draft',c.id,null);return reply({ok:true,message:'Existing Brevo content draft found. No duplicate was created.',sent:0,imported:0});}
     if((page.campaigns||[]).length<100)break;
    }
    return reply({ok:true,message:'No matching draft found in the checked campaigns. Keep this attempt on hold and inspect Brevo; no retry was made.',sent:0,imported:0});
   }
   try{
    const body=claim.lead.body;
    const created=await provider('/emailCampaigns',key,{name,sender:{name:'Lutho · Warren Will Booking',email:MAILBOX},replyTo:MAILBOX,subject:claim.lead.subject,type:'classic',tag:'WW booking draft',
     htmlContent:'<!doctype html><html lang="de"><body><div style="font:16px/1.6 Arial,sans-serif;white-space:pre-wrap">'+emailHtml(body)+'</div><p><a href="{{ unsubscribe }}">Abmelden</a></p></body></html>'});
    if(!Number.isSafeInteger(created.id)||created.id<1)throw new ProviderError('incomplete_provider_response',true);
    const stored=await provider('/emailCampaigns/'+created.id,key);
    if(stored.status!=='draft'||(stored.recipients?.lists||[]).length||(stored.recipients?.segments||[]).length||stored.scheduledAt)throw new ProviderError('provider_draft_changed',true);
    await finish('draft',created.id,null);
    return reply({ok:true,message:'Brevo content draft created without recipients or a send schedule. No contacts imported.',provider_id:created.id,sent:0,imported:0});
   }catch(e){
    const code=e instanceof ProviderError?e.code:'save_outcome_uncertain';
    await finish(e instanceof ProviderError&&!e.uncertain?'failed':'uncertain',null,code);
    throw Error(code==='write_permission_required'?'Brevo denied campaign creation. The key needs Email campaigns Write permission; no access was changed.':code==='invalid_key'?'Brevo rejected its saved key. No campaign was sent.':'Draft creation did not finish reliably. Check the attempt in the booking desk before retrying.');
   }
  }else throw Error('Unknown booking desk action.');
  return reply({ok:true,...await rpc(p)});
 }catch(e){return reply({ok:false,error:e instanceof ProviderError?'Brevo could not complete the check. Try again later.':e instanceof Error?e.message:'Could not save booking details.'},400);}
});

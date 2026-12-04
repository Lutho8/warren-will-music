import {createClient} from 'jsr:@supabase/supabase-js@2.57.4';
import {crmIdentity} from '../_shared/crm-identity.ts';

const MAILBOX='booking@warrenwilliam.de',DOMAIN='warrenwilliam.de';
const cors={'Access-Control-Allow-Origin':'https://www.warrenwill.net','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{...cors,'Content-Type':'application/json'}});
const ok=(result:any)=>{if(result.error)throw Error('Could not save the connection check. Try again.');return result.data;};
async function fingerprint(key:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)))).map(x=>x.toString(16).padStart(2,'0')).join('');}
class ProviderError extends Error {code:string;constructor(code:string){super(code);this.code=code;}}
// Every provider call in this release is GET. There is no recipient import,
// campaign creation, dispatch, key-management or arbitrary URL proxy endpoint.
async function brevoGet(path:string,key:string,allowMissing=false){
 try{
  const response=await fetch('https://api.brevo.com/v3'+path,{method:'GET',headers:{'api-key':key,Accept:'application/json'},signal:AbortSignal.timeout(12000),redirect:'error'});
  if(allowMissing&&response.status===404)return null;
  if(!response.ok)throw new ProviderError(response.status===401?'invalid_key':response.status===403?'access_denied':response.status===429?'rate_limited':'provider_unavailable');
  return await response.json();
 }catch(error){if(error instanceof ProviderError)throw error;throw new ProviderError('provider_unavailable');}
}
function candidates(leads:any[]){
 return leads.map(lead=>{
  const reasons=[];
  if(lead.suppressed||['Do not contact','Not interested'].includes(lead.pipeline_stage))reasons.push('Contact paused or opted out');
  if(Number(lead.confirmed_gigs)>0)reasons.push('Already booked — review separately for rebooking');
  if(lead.verification_status!=='verified')reasons.push('Business contact needs review');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email||''))reasons.push('Business email missing');
  if(!['invited','consent','existing_relationship'].includes(lead.enrichment?.email_permission)||!lead.enrichment?.permission_note?.trim())reasons.push('Email outreach basis needs review');
  return {opportunity_id:lead.opportunity_id,company:lead.company,review_candidate:reasons.length===0,reasons};
 });
}
function visibleState(row:any,keyPresent:boolean,keyMatches:boolean,canVerify:boolean){
 const age=Date.now()-Date.parse(row.last_checked_at||'');
 const fresh=Number.isFinite(age)&&age>=0&&age<86400000;
 const current=keyPresent&&keyMatches&&fresh;
 return {configured:keyPresent,api_connected:current&&row.api_connected===true,sender_verified:current&&row.sender_verified===true,domain_verified:current&&row.domain_verified===true,
  ready:current&&row.api_connected===true&&row.sender_verified===true&&row.domain_verified===true&&!(row.resource_errors||[]).length,
  needs_check:keyPresent&&(!keyMatches||!fresh),account_name:current?row.account_name:null,account_email:current&&canVerify?row.account_email:null,
  contact_count:current?row.contact_count:null,campaign_count:current?row.campaign_count:null,last_checked_at:current?row.last_checked_at:null,
  resource_errors:current?row.resource_errors||[]:[],error_code:current?row.error_code:null,can_verify:canVerify,mailbox:MAILBOX,domain:DOMAIN,mode:'read_only',sending_enabled:false};
}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 if(req.method!=='POST')return reply({ok:false,error:'Method not allowed.'},405);
 const sb=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 try{
  const identity=await crmIdentity(req,sb);if(!identity)return reply({ok:false,error:'Please sign in again.'},401);
  if(!['team','client'].includes(identity.role))return reply({ok:false,error:'Booking management access required.'},403);
  const body=await req.json();if(!['status','verify','preview'].includes(body.action))return reply({ok:false,error:'This connection supports checks and audience review only. No campaign was sent.'},400);
  const canVerify=identity.owner||identity.isAdmin===true;
  if(body.action==='preview'){
   const now=new Date(),month=now.toISOString().slice(0,7)+'-01',end=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1)).toISOString().slice(0,10);
   const leads=ok(await sb.rpc('booking_enrichment_list',{actor:identity.actor,period_start:month,period_end:end})).leads;
   return reply({ok:true,leads:candidates(leads),imported:0,sent:0});
  }
  const key=Deno.env.get('BREVO_API_KEY')||'',digest=key?await fingerprint(key):'';
  let row=ok(await sb.from('booking_brevo_connection').select('*').eq('id',true).single());
  if(body.action==='status')return reply({ok:true,...visibleState(row,!!key,row.key_fingerprint===digest,canVerify)});
  if(!canVerify)return reply({ok:false,error:'The artist or CRM administrator must verify this connection.'},403);
  if(!key)return reply({ok:false,error:'Save BREVO_API_KEY in the project’s Edge Function secrets, then check the connection. Never paste it into a CRM comment or chat.',code:'missing_key'},409);
  try{
   const account=await brevoGet('/account',key);
   if(!account?.email)throw new ProviderError('invalid_account_response');
   if(row.account_email&&row.account_email.toLowerCase()!==String(account.email).toLowerCase())throw new ProviderError('account_mismatch');
   const resources=[['senders','/senders?domain='+DOMAIN],['domain','/senders/domains/'+DOMAIN],['contacts','/contacts?limit=1&offset=0'],['campaigns','/emailCampaigns?limit=1&offset=0']];
   const results=await Promise.allSettled(resources.map(([name,path])=>brevoGet(path,key,name==='domain')));
   const values:any={},errors:any[]=[];
   for(let i=0;i<results.length;i++){
    const result=results[i];if(result.status==='fulfilled')values[resources[i][0]]=result.value;
    else errors.push({resource:resources[i][0],code:result.reason instanceof ProviderError?result.reason.code:'provider_unavailable'});
   }
   row={id:true,key_fingerprint:digest,account_email:String(account.email).slice(0,250),account_name:String(account.companyName||[account.firstName,account.lastName].filter(Boolean).join(' ')||'Brevo account').slice(0,200),api_connected:true,
    sender_verified:values.senders?.senders?.some((sender:any)=>String(sender.email).toLowerCase()===MAILBOX&&sender.active===true)===true,
    domain_verified:values.domain?.domain===DOMAIN&&values.domain?.verified===true&&values.domain?.authenticated===true,
    contact_count:Number.isSafeInteger(values.contacts?.count)?values.contacts.count:null,campaign_count:Number.isSafeInteger(values.campaigns?.count)?values.campaigns.count:null,
    last_checked_at:new Date().toISOString(),resource_errors:errors,error_code:null,checked_by:identity.actor};
   ok(await sb.from('booking_brevo_connection').update(row).eq('id',true));
   ok(await sb.from('crm_audit').insert({actor:identity.actor,action:'booking_brevo_verified',entity_id:'brevo',details:{sender_verified:row.sender_verified,domain_verified:row.domain_verified,resource_error_count:errors.length}}));
   return reply({ok:true,...visibleState(row,true,true,canVerify)});
  }catch(error){
   if(!(error instanceof ProviderError))throw error;
   ok(await sb.from('booking_brevo_connection').update({key_fingerprint:digest,api_connected:false,sender_verified:false,domain_verified:false,contact_count:null,campaign_count:null,error_code:error.code,resource_errors:[],last_checked_at:new Date().toISOString(),checked_by:identity.actor}).eq('id',true));
   const errors:Record<string,string>={invalid_key:'Brevo did not accept the API key. Check its expiry and save the correct key securely.',access_denied:'Brevo denied account access. Check the restricted key’s Account Read permission and API IP-security settings.',rate_limited:'Brevo is rate-limiting checks. Try again later.',account_mismatch:'This key belongs to a different Brevo account. Restore the key for the connected Warren Will account.',invalid_account_response:'Brevo returned an incomplete account response.',provider_unavailable:'Brevo could not be reached. Keep the current email workflow and try the connection check later.'};
   return reply({ok:false,error:errors[error.code]||errors.provider_unavailable,code:error.code},409);
  }
 }catch{return reply({ok:false,error:'The Brevo check could not finish. No campaign was sent. Try again.'},400);}
});

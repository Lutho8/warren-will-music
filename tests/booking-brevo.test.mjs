import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {webcrypto,createHash,randomUUID} from 'node:crypto';
const code=stripTypeScriptTypes(fs.readFileSync(new URL('../supabase/functions/booking-brevo/index.ts',import.meta.url),'utf8').replace(/^import .*\n/gm,''));
const ACTOR=randomUUID(),KEY='isolated-placeholder-not-a-live-key';
function app(options={}){
 let handler;const calls=[],writes=[],row={id:true,resource_errors:[],...options.row};
 const providers={
  '/account':{email:'artist@example.test',companyName:'Warren Will',marketingAutomation:{key:'PRIVATE_TRACKING_TOKEN'},address:{street:'PRIVATE_ADDRESS'}},
  '/senders?domain=warrenwilliam.de':{senders:[{active:true,email:'booking@warrenwilliam.de'}]},
  '/senders/domains/warrenwilliam.de':{domain:'warrenwilliam.de',verified:true,authenticated:true},
  '/contacts?limit=1&offset=0':{count:186,contacts:[{email:'PRIVATE_FAN_ADDRESS@example.test',attributes:{}}]},
  '/emailCampaigns?limit=1&offset=0':{count:28,campaigns:[{htmlContent:'PRIVATE_CAMPAIGN_CONTENT'}]},...options.providers
 };
 const sb={from:table=>{let update;const q={select(){return q;},eq(){return q;},single:async()=>({data:{...row},error:null}),update(value){update=value;return q;},insert:async(value)=>{writes.push({table,value});return {data:value,error:null};},then(resolve,reject){Object.assign(row,update);writes.push({table,value:update});return Promise.resolve({data:row,error:null}).then(resolve,reject);}};return q;},rpc:async()=>({data:{leads:options.leads||[]},error:null})};
 const context={Request,Response,URL,AbortSignal,TextEncoder,crypto:webcrypto,Date,Intl,createClient:()=>sb,crmIdentity:async()=>options.identity===undefined?{actor:ACTOR,role:'team',isAdmin:true}:options.identity,
  fetch:async(url,init)=>{calls.push({url,init});const path=url.replace('https://api.brevo.com/v3','');const response=options.responses?.[path];return new Response(JSON.stringify(response?.body??providers[path]),{status:response?.status||200,headers:{'Content-Type':'application/json'}});},
  Deno:{serve:fn=>handler=fn,env:{get:name=>name==='BREVO_API_KEY'?(options.noKey?'':KEY):''}}
 };
 vm.createContext(context);vm.runInContext(code,context);
 return {calls,writes,row,context,request:async body=>{const response=await handler(new Request('https://example.test',{method:'POST',body:JSON.stringify(body)}));return {status:response.status,body:await response.json()};}};
}
test('Brevo connection requires booking identity and setup checks require owner/admin',async()=>{
 for(const [identity,status] of [[null,401],[{actor:ACTOR,role:'social'},403]]){const x=app({identity});assert.equal((await x.request({action:'status'})).status,status);assert.equal(x.calls.length,0);}
 const team=app({identity:{actor:ACTOR,role:'team',isAdmin:false}});assert.equal((await team.request({action:'verify'})).status,403);assert.equal(team.calls.length,0);assert.equal((await team.request({action:'status'})).body.can_verify,false);
});
test('Missing or rotated credentials never appear connected and never enter the response',async()=>{
 const missing=app({noKey:true,row:{api_connected:true,sender_verified:true,domain_verified:true}});const status=await missing.request({action:'status'});assert.equal(status.body.configured,false);assert.equal(status.body.api_connected,false);assert.equal((await missing.request({action:'verify'})).body.code,'missing_key');assert.equal(missing.calls.length,0);
 const rotated=app({row:{key_fingerprint:'old-hash',api_connected:true}});assert.equal((await rotated.request({action:'status'})).body.needs_check,true);assert.equal(rotated.calls.length,0);const stale=app({row:{key_fingerprint:createHash('sha256').update(KEY).digest('hex'),api_connected:true,last_checked_at:'2026-01-01T10:00:00Z'}});assert.equal((await stale.request({action:'status'})).body.needs_check,true);assert.equal((await stale.request({action:'status'})).body.api_connected,false);
});
test('Verified connection uses fixed GET endpoints and stores only approved health fields',async()=>{
 const x=app(),result=await x.request({action:'verify'});assert.equal(result.body.ok,true);assert.equal(result.body.ready,true);assert.equal(result.body.contact_count,186);assert.equal(result.body.campaign_count,28);assert.equal(result.body.sending_enabled,false);assert.equal(x.calls.length,5);assert.ok(x.calls.every(call=>call.init.method==='GET'&&call.url.startsWith('https://api.brevo.com/v3/')));assert.ok(x.calls.every(call=>call.init.headers['api-key']===KEY));
 const serialized=JSON.stringify({response:result.body,writes:x.writes});for(const privateValue of [KEY,'PRIVATE_TRACKING_TOKEN','PRIVATE_ADDRESS','PRIVATE_FAN_ADDRESS','PRIVATE_CAMPAIGN_CONTENT'])assert.ok(!serialized.includes(privateValue));assert.equal((await x.request({action:'status'})).body.ready,true);
});
test('Domain and sender readiness require explicit verified states',async()=>{
 for(const providers of [{'/senders?domain=warrenwilliam.de':{senders:[{active:false,email:'booking@warrenwilliam.de'}]}},{'/senders/domains/warrenwilliam.de':{domain:'warrenwilliam.de',verified:true,authenticated:false}},{'/senders/domains/warrenwilliam.de':{domain:'other.example',verified:true,authenticated:true}}]){const x=app({providers}),result=await x.request({action:'verify'});assert.equal(result.body.api_connected,true);assert.equal(result.body.ready,false);}
 const absent=app({responses:{'/senders/domains/warrenwilliam.de':{status:404,body:{message:'missing'}}}});assert.equal((await absent.request({action:'verify'})).body.domain_verified,false);
});
test('Provider errors are actionable, sanitized and cannot leave old success visible',async()=>{
 for(const [status,expected] of [[401,'invalid_key'],[403,'access_denied'],[429,'rate_limited'],[500,'provider_unavailable']]){const x=app({row:{api_connected:true},responses:{'/account':{status,body:{message:KEY}}}});const result=await x.request({action:'verify'});assert.equal(result.body.code,expected);assert.ok(!JSON.stringify(result.body).includes(KEY));assert.equal(x.row.api_connected,false);assert.equal(x.calls.length,1);}
 const partial=app({responses:{'/contacts?limit=1&offset=0':{status:403,body:{message:KEY}}}});const result=await partial.request({action:'verify'});assert.equal(result.body.api_connected,true);assert.equal(result.body.ready,false);assert.equal(result.body.resource_errors[0].resource,'contacts');assert.equal(result.body.contact_count,null);
});
test('An already connected account cannot silently be replaced by another account',async()=>{
 const x=app({row:{account_email:'expected@example.test'}});assert.equal((await x.request({action:'verify'})).body.code,'account_mismatch');assert.equal(x.calls.length,1);assert.equal(x.row.account_email,'expected@example.test');
});
test('Audience preview preserves opt-outs, missing email and existing gigs without importing; contact review and outreach basis no longer block',async()=>{
 const base={opportunity_id:randomUUID(),company:'Public venue',verification_status:'verified',email:'booking@example.test',enrichment:{email_permission:'invited',permission_note:'Published artist applications invited'}};
 const x=app({leads:[base,{...base,suppressed:true},{...base,confirmed_gigs:1},{...base,verification_status:'needs_review'},{...base,email:''},{...base,enrichment:{email_permission:'unknown'}}]});const result=await x.request({action:'preview'});assert.equal(result.body.leads.filter(lead=>lead.review_candidate).length,3);assert.equal(result.body.imported,0);assert.equal(result.body.sent,0);assert.equal(x.calls.length,0);assert.equal(x.writes.length,0);
});
test('Unsupported actions cannot import, send or proxy arbitrary URLs',async()=>{
 const x=app();for(const action of ['send','sendNow','import','set_key','webhook','request'])assert.equal((await x.request({action,url:'https://evil.example',api_key:KEY})).status,400);assert.equal(x.calls.length,0);assert.equal(x.writes.length,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const ID='11111111-1111-4111-8111-111111111111',DRAFT='22222222-2222-4222-8222-222222222222',SNAP='a'.repeat(32);
const source=stripTypeScriptTypes(read('supabase/functions/booking-desk/index.ts').replace(/^import .*\n/gm,''));
function edge({identity={actor:ID,role:'team',isAdmin:true},failure,existing=false,uncertain=false}={}){
 let handler,claimed=existing;const requests=[],writes=[],calls=[];
 const lead={opportunity_id:ID,snapshot:SNAP,enrichment:{},brevo_drafts:uncertain?[{id:DRAFT,state:'uncertain',snapshot:SNAP}]:[]};
 const db={from:()=>({select:()=>({eq:()=>({single:async()=>({data:{account_email:'owner@example.test'}})})})}),rpc:async(name,args)=>{calls.push({name,args});const p=args.p;if(p.action==='list')return {data:{leads:[lead]}};if(p.action==='brevo_claim'){if(failure==='review')return {error:{message:'Review the exact saved draft first.'}};const claim={claimed:!claimed,draft:{id:DRAFT,state:claimed?'creating':'creating'},lead:{subject:'Reviewed subject',body:'Hello <script>bad()</script>\nA saved venue-specific pitch.'}};claimed=true;return {data:claim};}writes.push(p);return {data:{saved:true}};}};
 const fetch=async(url,options)=>{requests.push({url,options});const path=url.replace('https://api.brevo.com/v3','');if(options.method==='POST'){if(failure==='timeout')throw Error('sensitive network details');if(failure==='forbidden')return new Response('{}',{status:403});return Response.json({id:123});}if(path==='/account')return Response.json({email:failure==='account'?'wrong@example.test':'owner@example.test'});if(path.startsWith('/senders?'))return Response.json({senders:[{email:'booking@warrenwilliam.de',active:true}]});if(path.startsWith('/senders/domains/'))return Response.json({domain:'warrenwilliam.de',authenticated:true,verified:true});if(path.startsWith('/emailCampaigns?'))return Response.json({campaigns:[{id:123,name:'WW Booking '+DRAFT}]});if(path==='/emailCampaigns/123')return Response.json({id:123,name:'WW Booking '+DRAFT,status:'draft',recipients:{lists:[]}});throw Error('Unexpected provider path');};
 const ctx={Request,Response,URL,Date,AbortSignal,crypto,fetch,crmIdentity:async()=>identity,createClient:()=>db,Deno:{serve:f=>handler=f,env:{get:n=>n==='BREVO_API_KEY'?'server-only-secret':''}}};vm.createContext(ctx);vm.runInContext(source,ctx);
 return {requests,writes,calls,request:async body=>{const r=await handler(new Request('https://example.test',{method:'POST',body:JSON.stringify(body)}));return {status:r.status,body:await r.json()};}};
}
test('Desk authenticates booking roles and ignores caller-provided actor IDs',async()=>{
 for(const [identity,status]of[[null,401],[{role:'social'},403]]){const x=edge({identity});assert.equal((await x.request({action:'list'})).status,status);assert.equal(x.calls.length,0);}
 const x=edge();await x.request({action:'list',actor:DRAFT});assert.equal(x.calls[0].args.actor,ID);
 assert.equal((await x.request({action:'send',id:ID})).status,400);assert.equal(x.requests.length,0);
 assert.equal((await x.request({action:'brevo_finish',id:ID})).status,400);
 assert.equal((await x.request({action:'offer_approve',id:ID,version:1})).status,403);
});
test('Brevo copies exact reviewed content without recipients, schedule, imports or dispatch',async()=>{
 const x=edge(),r=await x.request({action:'brevo_create',id:ID,snapshot:SNAP,recipients:[{email:'unreviewed@example.test'}],scheduledAt:'2099-01-01'});
 assert.equal(r.status,200);assert.equal(r.body.sent,0);assert.equal(r.body.imported,0);
 const posts=x.requests.filter(r=>r.options.method==='POST');assert.equal(posts.length,1);assert.equal(posts[0].url,'https://api.brevo.com/v3/emailCampaigns');
 const body=JSON.parse(posts[0].options.body);assert.equal(body.subject,'Reviewed subject');assert.equal(body.replyTo,'booking@warrenwilliam.de');assert.equal(body.recipients,undefined);assert.equal(body.scheduledAt,undefined);assert.match(body.htmlContent,/&lt;script&gt;/);assert.ok(!body.htmlContent.includes('<script>'));
 await x.request({action:'brevo_create',id:ID,snapshot:SNAP});assert.equal(x.requests.filter(r=>r.options.method==='POST').length,1);assert.equal(x.writes.at(-1).state,'draft');
});
test('Unreviewed or mismatched-account requests never POST to Brevo',async()=>{
 for(const failure of ['review','account']){const x=edge({failure});assert.equal((await x.request({action:'brevo_create',id:ID,snapshot:SNAP})).status,400);assert.equal(x.requests.filter(r=>r.options.method==='POST').length,0);}
 const x=edge({identity:{actor:ID,role:'team'}});assert.equal((await x.request({action:'brevo_create',id:ID,snapshot:SNAP})).status,403);assert.equal(x.requests.length,0);
});
test('Ambiguous provider outcomes stay on hold; reconciliation only reads and never retries creation',async()=>{
 const x=edge({failure:'timeout'}),r=await x.request({action:'brevo_create',id:ID,snapshot:SNAP});assert.equal(r.status,400);assert.equal(x.writes.at(-1).state,'uncertain');assert.ok(!JSON.stringify(r).includes('server-only-secret'));
 await x.request({action:'brevo_create',id:ID,snapshot:SNAP});assert.equal(x.requests.filter(r=>r.options.method==='POST').length,1);
 const y=edge({uncertain:true});assert.equal((await y.request({action:'brevo_reconcile',id:ID,snapshot:SNAP})).status,200);assert.equal(y.requests.filter(r=>r.options.method==='POST').length,0);assert.equal(y.writes.at(-1).provider_id,123);
 const z=edge({failure:'forbidden'});assert.match((await z.request({action:'brevo_create',id:ID,snapshot:SNAP})).body.error,/Write permission/);assert.equal(z.writes.at(-1).state,'failed');
});
test('Readiness queue prioritises actual replies and warm follow-ups over cold volume',()=>{
 const context={window:{},Intl,Date,URL};vm.createContext(context);vm.runInContext(read('booking-desk.js'),context);const u=context.window.WWBookingDeskUtils;
 const leads=[{company:'Cold',fit_score:100,follow_up_date:'2099-01-01',owner_user_id:ID,next_step:'Research'},{company:'Warm',fit_score:50,last_outbound:'2026-11-01',follow_up_date:'2026-11-02'},{company:'Reply',fit_score:10,last_inbound:'2026-11-03',last_outbound:'2026-11-01'},{company:'Stopped',suppressed:true,last_inbound:'2026-11-04'}];
 assert.deepEqual(Array.from(u.ordered(leads),l=>l.company),['Reply','Warm','Cold','Stopped']);assert.equal(u.link('javascript:alert(1)'), '');assert.equal(u.link('https://user:password@example.test'),'');
});

function deskUi(fetch){
 const handlers={},message={textContent:''},dialog={open:false,innerHTML:'',addEventListener:(n,f)=>handlers[n]=f,showModal(){this.open=true;},close(){this.open=false;},querySelector:q=>q==='form'?null:message};
 const context={window:{artistAuthHeaders:()=>({Authorization:'test-token'})},document:{createElement:()=>dialog,body:{append(){}}},fetch,navigator:{onLine:true},Intl,Date,URL};
 vm.createContext(context);vm.runInContext(read('booking-desk.js'),context);return {tools:context.window.WWBookingDesk,dialog,handlers,message};
}
const uiData={leads:[{opportunity_id:ID,company:'<script>Venue</script>',name:'Buyer',fit_score:50,gaps:['Confirm a matching DJ programme'],plan:{},enrichment:{},brevo_drafts:[]}],offers:[],members:[],actor:ID};
test('New-user desk shows a guided next action and escapes venue data',async()=>{
 const x=deskUi(async()=>({ok:true,json:async()=>({ok:true,...uiData})}));await x.tools.open({});assert.match(x.dialog.innerHTML,/Start with replies and warm follow-ups/);assert.match(x.dialog.innerHTML,/Plan & qualify/);assert.match(x.dialog.innerHTML,/&lt;script&gt;Venue/);assert.ok(!x.dialog.innerHTML.includes('<script>Venue'));
 await x.handlers.click({target:{closest:()=>({dataset:{desk:'review',id:ID}})}});assert.match(x.dialog.innerHTML,/Confirm a matching DJ programme/);assert.match(x.dialog.innerHTML,/type="submit" disabled/);assert.match(x.dialog.innerHTML,/administrator creates Brevo drafts/);
});
test('Leaving the desk discards late responses and clears lead details',async()=>{
 let finish;const pending=new Promise(resolve=>finish=resolve),x=deskUi(()=>pending);const opening=x.tools.open({});x.tools.hide();finish({ok:true,json:async()=>({ok:true,...uiData})});await opening;assert.equal(x.dialog.open,false);assert.equal(x.dialog.innerHTML,'');
});

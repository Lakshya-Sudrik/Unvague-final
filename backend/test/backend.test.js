const test=require('node:test');
const assert=require('node:assert/strict');
const {createApp}=require('../src/app');
const {local,cloud}=require('../src/store');
const {analyze}=require('../src/ai');
const {extract,summarize}=require('../src/analysis');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const request='Build a modern website for my business ASAP.';
const field=(b,c)=>b.requirements.find(r=>r.category===c);
function api(t,config={},store=local(':memory:')){
 const app=createApp(config,store);
 const server=app.listen(0,'127.0.0.1');
 t.after(()=>{server.close();app.locals.close()});
 return async(route,method='GET',data,headers={})=>{
  if(!server.listening)await require('node:events').once(server,'listening');
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+route,{method,headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
  return {code:res.status,data:res.headers.get('content-type')?.includes('json')?await res.json():await res.text()};
 };
}
test('vague request retains original evidence and questions',()=>{
 const b=summarize(extract(request));
 assert.equal(b.original_request,request);
 assert.equal(b.deliverable,'website');
 assert.equal(field(b,'style').status,'Unclear');
 assert.equal(field(b,'deadline').source_quote,'ASAP');
 assert.equal(field(b,'budget').source_quote,null);
 assert.equal(b.questions[0].priority,'High');
 assert.equal(b.needs_clarification,true);
});
test('explicit facts and checklist',()=>{
 const b=summarize(extract('Build a five-page website with a contact form for ₹15,000 by 2027-02-10.'));
 assert.equal(field(b,'budget').status,'Confirmed');
 assert.equal(field(b,'deadline').status,'Confirmed');
 assert.equal(b.checklist.length,2);
});
test('conflicts and negation need review',()=>{
 const b=extract('No checkout. Budget ₹10000 or ₹20000.');
 assert.equal(field(b,'scope').status,'Unclear');
 assert.equal(field(b,'budget').conflict,true);
});
test('AI suggestions need exact evidence and review',async()=>{
 const b=await analyze(request,{OPENAI_MODEL:'mock',OPENAI_API_KEY:'mock'},async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({items:[
 {category:'scope',quote:'checkout',unclear:false},{category:'scope',quote:'website',unclear:false}]})}}]})}));
 assert.equal(b.mode,'hybrid');assert.equal(b.suggestions.length,1);
 assert.equal(field(b,'scope').status,'Unclear');
});
test('AI timeout falls back to rules',async()=>{
 const b=await analyze(request,{OPENAI_API_KEY:'mock',OPENAI_MODEL:'mock'},async()=>{throw Error('offline')});
 assert.equal(b.mode,'rules');assert.ok(b.warning);
});
test('request safeguards and preview without saving',async t=>{
  const call=api(t);
  assert.equal((await call('health')).code,200);
  assert.equal((await call('health','GET',undefined,{origin:'https://invalid.example'})).code,403);
  for(const value of ['',' ','X'.repeat(8001),42])assert.equal((await call('analyze','POST',{request:value})).code,400);
  assert.equal((await call('analyze','POST',{request})).code,200);
  assert.deepEqual((await call('briefs')).data,[]);
});
test('save, clarify, reject stale update, check, export and delete',async t=>{
  const call=api(t);
  const created=await call('briefs','POST',{request:'Website with login and checkout ASAP'});
  assert.equal(created.code,201);
  const b=created.data,url='briefs/'+b.id;
  const next=await call(url+'/clarify','POST',{version:1,category:'deadline',answer:'2027-02-12'});
  assert.ok(next.data.readiness_score>b.readiness_score);
  assert.equal(next.data.original_request,b.original_request);
  assert.equal(field(next.data,'deadline').source_type,'clarification');
  assert.equal((await call(url,'PATCH',{version:1,category:'scope',item:'login',checked:true})).code,409);
  const checked=await call(url,'PATCH',{version:2,category:'scope',item:'login',checked:true});
  assert.equal(checked.code,200);
  assert.equal(checked.data.version,3);
  assert.ok(checked.data.checklist.find(i=>i.text==='login').checked);
  assert.equal((await call(url+'/export')).code,200);
  assert.equal((await call(url,'DELETE')).code,204);
  assert.equal((await call(url)).code,404);
});
test('SQLite persists after close and isolates owners',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'unvague-'));
  const file=path.join(dir,'test.sqlite');let db=local(file);
  await db.create('a',{id:'x',version:1});db.close();db=local(file);
  assert.equal((await db.get('a','x')).version,1);
  assert.equal(await db.get('b','x'),null);
  db.close();fs.unlinkSync(file);fs.rmdirSync(dir);
});
test('cloud rejects missing session without contacting remote',async t=>{
  const config={STORAGE:'supabase',SUPABASE_URL:'https://example.invalid',SUPABASE_PUBLISHABLE_KEY:'mock'};
  const call=api(t,config,cloud(config,()=>{throw Error('unexpected network')}));
  assert.equal((await call('briefs')).code,401);
});
test('production cannot silently use local storage',()=>assert.throws(()=>createApp({NODE_ENV:'production'})));

test('public deployment requires cloud storage and permits only its configured frontend origin',async t=>{
 assert.throws(()=>createApp({STORAGE:'local',PUBLIC_DEPLOYMENT:'true'}));
 const config={STORAGE:'supabase',PUBLIC_DEPLOYMENT:'true',FRONTEND_ORIGIN:'https://unvague-frontend.vercel.app',SUPABASE_URL:'https://example.invalid',SUPABASE_PUBLISHABLE_KEY:'publishable',SUPABASE_SERVICE_ROLE_KEY:'server-only'};
 const call=api(t,config,cloud(config,()=>{throw Error('unexpected network')}));
 const headers={host:'unvague-backend.vercel.app',origin:config.FRONTEND_ORIGIN};
 assert.equal((await call('health','GET',undefined,headers)).code,200);
 assert.equal((await call('health','GET',undefined,{...headers,origin:'https://unrelated.example'})).code,403);
 assert.deepEqual((await call('auth/config','GET',undefined,headers)).data,{storage:'supabase',url:'https://example.invalid',key:'publishable'});
 assert.equal((await call('me','GET',undefined,headers)).code,401);
});

test('verified public enrollment assigns a marketplace role once and preserves existing roles',async t=>{
 const config={STORAGE:'supabase',SUPABASE_URL:'https://example.invalid',SUPABASE_PUBLISHABLE_KEY:'publishable',SUPABASE_SERVICE_ROLE_KEY:'server-only'};
 const accounts={new:{id:'new',email_confirmed_at:'2027-01-01',app_metadata:{},user_metadata:{full_name:'New user',workspace_role:'admin'}},registered:{id:'registered',email_confirmed_at:'2027-01-01',app_metadata:{}},admin:{id:'admin',email_confirmed_at:'2027-01-01',app_metadata:{workspace_role:'admin'}},unverified:{id:'unverified',app_metadata:{}}};
 let assignments=0;
 const db=cloud(config,async(url,options)=>{
  if(url.pathname==='/auth/v1/user')return {ok:true,json:async()=>structuredClone(accounts[options.headers.Authorization.slice(7)])};
  assert.equal(options.headers.apikey,'server-only');
  if(url.pathname==='/rest/v1/unvague_workspace_state')return {ok:true,json:async()=>[{payload:{users:[{id:'registered',role:'client'}]}}]};
  assert.equal(url.pathname,'/auth/v1/admin/users/new');
  assert.equal(options.method,'PUT');
  assignments++;
  Object.assign(accounts.new.app_metadata,JSON.parse(options.body).app_metadata);
  return {ok:true,json:async()=>structuredClone(accounts.new)};
 });
 const call=api(t,config,db);
 const enroll=(user,role)=>call('auth/complete-signup','POST',{role},{Authorization:'Bearer '+user});
 assert.equal((await enroll('unverified','freelancer')).code,403);
 assert.equal((await enroll('new','admin')).code,400);
 assert.equal((await enroll('registered','freelancer')).data.role,'client');
 assert.equal((await enroll('admin','freelancer')).data.role,'admin');
 assert.deepEqual((await enroll('new','freelancer')).data,{id:'new',role:'freelancer',name:'New user'});
 assert.equal((await enroll('new','client')).data.role,'freelancer');
 assert.equal(assignments,1);
});

test('deep health checks actual auth, workspace initialization and brief access',async t=>{
 const config={STORAGE:'supabase',SUPABASE_URL:'https://example.invalid',SUPABASE_PUBLISHABLE_KEY:'publishable',SUPABASE_SERVICE_ROLE_KEY:'server-only'};
 let failWorkspace=false;
 const db=cloud(config,async(url,options)=>{
  if(url.pathname==='/auth/v1/settings')return {ok:true,json:async()=>({external:{email:true},disable_signup:false,mailer_autoconfirm:false})};
  assert.equal(options.headers.apikey,'server-only');
  if(url.pathname==='/rest/v1/unvague_workspace_state')return {ok:true,json:async()=>failWorkspace?[]:[{id:1,version:1}]};
  assert.equal(url.pathname,'/rest/v1/unvague_briefs');
  return {ok:true,json:async()=>[]};
 });
 const call=api(t,config,db);
 const healthy=await call('health?deep=1');
 assert.equal(healthy.code,200);assert.equal(healthy.data.workspace_ready,true);assert.equal(healthy.data.briefs_ready,true);assert.equal(healthy.data.auth.signup_enabled,true);
 failWorkspace=true;const degraded=await call('health?deep=1');assert.equal(degraded.code,503);assert.equal(degraded.data.workspace_ready,false);
});

test('checking an unclear scope cannot silently confirm it',async t=>{
 const call=api(t);
 const created=await call('briefs','POST',{request:'Website without checkout'});
 const url='briefs/'+created.data.id;
 assert.equal(field(created.data,'scope').status,'Unclear');
 assert.equal((await call(url,'PATCH',{version:1,category:'scope',item:'checkout',checked:true})).code,400);
 const saved=await call(url);
 assert.equal(saved.data.version,1);
 assert.equal(field(saved.data,'scope').status,'Unclear');
});

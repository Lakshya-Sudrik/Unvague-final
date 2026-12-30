const express=require('express');
const {randomUUID}=require('node:crypto');
const {analyze}=require('./ai');
const {summarize,categories}=require('./analysis');
const {local,cloud,fail}=require('./store');
const {structured,validateDetails,language}=require('./details');
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res,next)).catch(next);
function string(value,max){
 if(typeof value!=='string'||!value.trim()||value.length>max)fail(400,'Expected non-empty text up to '+max+' characters');
  return value;
}
function createApp(config={},database){
 const mode=config.STORAGE||'local';
 const publicDeployment=config.PUBLIC_DEPLOYMENT==='true';
 if(!['local','supabase'].includes(mode))throw Error('Unknown STORAGE');
 const hasGeminiKey=Boolean(config.GEMINI_API_KEY&&config.GEMINI_MODEL);
 const hasOpenAIKey=Boolean(config.OPENAI_API_KEY&&config.OPENAI_MODEL);
 if(hasGeminiKey&&hasOpenAIKey)throw Error('Configure Gemini or OpenAI, not both');
 if((publicDeployment||config.NODE_ENV==='production')&&mode==='local')throw Error('Local demo storage disabled in production');
 if(publicDeployment&&(!config.SUPABASE_SERVICE_ROLE_KEY||!config.FRONTEND_ORIGIN))throw Error('Production requires Supabase workspace storage and a frontend origin');
 const db=database||(mode==='local'?local('data/unvague.sqlite'):cloud(config));
 const app=express();
 app.locals.close=db.close;
 app.disable('x-powered-by');
 let windowStart=Date.now(),requests=0;
 app.use((req,res,next)=>{
  res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  if(!publicDeployment&&!['localhost','127.0.0.1'].includes(req.hostname))return res.status(403).json({error:'Loopback only'});
  const origin=req.get('origin');
  const ownOrigin=(publicDeployment?'https://':'http://')+req.get('host');
  if(origin&&origin!==(config.FRONTEND_ORIGIN||'http://localhost:5173')&&origin!==ownOrigin)return res.status(403).json({error:'Origin denied'});
  if(origin)res.vary('Origin');
  if(origin)res.set({'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'GET,POST,PATCH,DELETE,OPTIONS'});
  if(req.method==='OPTIONS')return res.sendStatus(204);
  if(Date.now()-windowStart>=60000){requests=0;windowStart=Date.now()}
  if(req.path.startsWith('/api/')&&++requests>300)return res.status(429).json({error:'Try again in a minute'});
  next();
 });
 if(config.FRONTEND_DIR){
  const path=require('node:path');
  const root=path.resolve(config.FRONTEND_DIR);
  app.get(['/', '/index.html','/login.html','/workspace.html','/about.html','/work.html','/public.css','/brand.css','/styles.css','/app.js','/api.js','/i18n.js','/logo.js','/unvague.png'],(req,res,next)=>{
   res.sendFile(req.path==='/'?'index.html':req.path.slice(1),{root},err=>err?next(err):undefined);
  });
 }
 app.use(express.json({limit:'64kb'}));
 app.get('/api/auth/config',(req,res)=>res.json(mode==='supabase'?{storage:mode,url:config.SUPABASE_URL,key:config.SUPABASE_PUBLISHABLE_KEY}:{storage:mode}));
 app.get('/api/health',wrap(async(req,res)=>{
  const summary={status:'ok',storage:mode,ai_configured:hasGeminiKey||hasOpenAIKey};
  if(req.query.deep!=='1'||mode!=='supabase')return res.json(summary);
  const checks=await db.health();
  const healthy=Boolean(checks.auth?.email_enabled&&checks.workspace_ready&&checks.briefs_ready);
  res.status(healthy?200:503).json({...summary,status:healthy?'ok':'degraded',...checks});
 }));
 app.post('/api/auth/complete-signup',wrap(async(req,res)=>{
  if(mode!=='supabase')fail(404,'Account registration is available in cloud mode');
  if(!req.is('application/json')||!req.body||Array.isArray(req.body))fail(400,'Send a JSON object');
  const {id,role,name}=await db.completeSignup(req.get('Authorization'),req.body.role);
  res.json({id,role,name});
 }));
 app.use('/api',wrap(async(req,res,next)=>{
  req.owner=await db.owner(req.get('Authorization'));
  if(['POST','PATCH'].includes(req.method)&&(!req.is('application/json')||!req.body||Array.isArray(req.body)))fail(400,'Send a JSON object');
  next();
 }));
 app.post(['/api/analyze','/api/briefs'],wrap(async(req,res)=>{
  if(require('./workspace').actorFor(req.owner).role!=='client')fail(403,'Client workspace required');
  const locale=language(req.body.language);
  const result=structured(await analyze(string(req.body.request,8000),config,fetch,locale));
  if(req.path==='/api/analyze')return res.json(req.body.details===undefined?result:structured({...result,structured_overrides:validateDetails(req.body.details)}));
  const now=new Date().toISOString();
  const brief=structured({...result,structured_overrides:req.body.details===undefined?{}:validateDetails(req.body.details),id:randomUUID(),created_at:now,updated_at:now,version:1,history:[]});
  await db.create(req.owner,brief);
  res.status(201).json(brief);
 }));
 app.post('/api/matches',(req,res)=>res.json(require('./matching').rank(req.body)));
 app.get('/api/languages',(req,res)=>res.json([{code:'en',name:'English'},{code:'hi',name:'Hindi'},{code:'gu',name:'Gujarati'},{code:'mr',name:'Marathi'}]));
 app.get('/api/sample-prompts',(req,res)=>res.json([
  {id:'website',request:'Build a five-page website for our bookstore with a contact form, budget INR 25000, in 3 weeks.'},
  {id:'app',request:'Build an Android app for customers with login and dashboard, budget INR 50000, in 2 months.'},
  {id:'branding',request:'Create a minimalist logo and brand guidelines for a bakery, budget INR 10000, in 2 weeks.'}
 ]));
 app.get('/api/briefs',wrap(async(req,res)=>{
  res.json((await db.list(req.owner)).map(b=>{
   const {id,original_request,version,updated_at,readiness_score,completeness}=structured(b);
   return {id,preview:original_request.slice(0,100),version,updated_at,readiness_score,completeness};
  }));
 }));
 app.use('/api/briefs/:id',wrap(async(req,res,next)=>{
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(req.params.id))fail(400,'Invalid brief ID');
  req.brief=await db.get(req.owner,req.params.id);
  if(!req.brief)fail(404,'Brief not found');
  req.brief=structured(req.brief);
  next();
 }));
 app.get('/api/briefs/:id',(req,res)=>res.json(req.brief));
 app.get('/api/briefs/:id/readiness',(req,res)=>{
  const {readiness_score,needs_clarification,questions,completeness}=req.brief;
  res.json({readiness_score,needs_clarification,questions,completeness});
 });
 app.get('/api/briefs/:id/export',(req,res)=>{
  const b=req.brief;
  res.attachment('brief-'+b.id+'.txt').type('text/plain').send([
   'UNVAGUE | Brief v'+b.version,b.original_request,'Readiness: '+b.readiness_score+'%',
   ...b.requirements.map(r=>r.category+' ['+r.status+'] '+r.text),
   'Structured brief',...Object.entries(b.structured_brief).map(([key,value])=>key+': '+(Array.isArray(value)?value.join(', '):value??'')),
   'Questions',...b.questions.map(q=>q.priority+': '+q.question)
  ].join('\n\n'));
 });
 app.patch('/api/briefs/:id/details',wrap(async(req,res)=>{
  const b=req.brief;
  if(req.body.version!==b.version)fail(409,'Reload the current version before editing');
  const details=validateDetails(req.body.details);
  b.history.push({version:b.version,previous_details:b.structured_brief});b.history=b.history.slice(-50);
  b.structured_overrides={...b.structured_overrides,...details};
  b.version++;b.updated_at=new Date().toISOString();
  const result=structured(b);
  if(!await db.update(req.owner,result))fail(409,'Brief changed. Reload and try again');
  res.json(result);
 }));
 app.post('/api/briefs/:id/clarify',edit(true));
 app.patch('/api/briefs/:id',edit(false));
 require('./workspace').registerWorkspace(app,db,wrap);
 app.delete('/api/briefs/:id',wrap(async(req,res)=>{
  await db.remove(req.owner,req.params.id);res.sendStatus(204);
 }));
 function edit(clarify){
  return wrap(async(req,res)=>{
   const b=req.brief,{category,version,checked}=req.body;
   if(version!==b.version)fail(409,'Reload the current version before editing');
   if(!categories.includes(category))fail(400,'Unknown requirement category');
   const r=b.requirements.find(r=>r.category===category);
   const before={...r};
   if(!clarify&&checked!==undefined){
    if(category!=='scope'||typeof checked!=='boolean')fail(400,'Invalid category or checked flag');
    if(r.status!=='Confirmed')fail(400,'Confirm the scope before checking items');
    const item=req.body.item;
    if(!r.evidence.includes(item))fail(400,'Unknown checklist item');
    const completed=new Set(r.completed||[]);
    if(checked)completed.add(item);else completed.delete(item);
    r.completed=[...completed];
    r.checked=r.completed.length===r.evidence.length;
   }else{
    const status=clarify?'Confirmed':req.body.status;
    if(!['Confirmed','Unclear','Missing'].includes(status))fail(400,'Invalid status');
    const value=status==='Missing'?null:string(clarify?req.body.answer:req.body.text,500).trim();
    Object.assign(r,{status,text:value||category,source_quote:value,source_type:clarify?'clarification':'manual',
     evidence:value?[value]:[],vague_terms:[],conflict:false,checked:false,completed:[]});
   }
   b.history.push({version,previous:before});
   b.history=b.history.slice(-50);
   b.version++;b.updated_at=new Date().toISOString();
   const result=structured(summarize(b));
   if(!await db.update(req.owner,result))fail(409,'Brief changed. Reload and try again');
   res.json(result);
  });
 }
 app.use((req,res)=>res.status(404).json({error:'Route not found'}));
 app.use((err,req,res,next)=>{
  const code=err.status||500;
  if(publicDeployment&&code>=500)console.error('Backend request failed',req.method,req.path,code);
  res.status(code).json({error:err.type?'Invalid JSON or request size':code>=500?'Backend or storage unavailable':err.message});
 });
 return app;
}
let deployedApp;
function deployedHandler(req,res){
 deployedApp ||= createApp({...process.env,STORAGE:'supabase',PUBLIC_DEPLOYMENT:'true'});
 return deployedApp(req,res);
}
module.exports=Object.assign(deployedHandler,{createApp});

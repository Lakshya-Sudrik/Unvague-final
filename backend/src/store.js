const {mkdirSync}=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
function local(filename){
 if(filename!==':memory:')mkdirSync(path.dirname(filename),{recursive:true});
 const db=new DatabaseSync(filename);
 db.exec('PRAGMA busy_timeout=5000');
 db.exec('CREATE TABLE IF NOT EXISTS briefs(id TEXT PRIMARY KEY, owner TEXT NOT NULL, version INTEGER NOT NULL, payload TEXT NOT NULL)');
 db.exec('CREATE TABLE IF NOT EXISTS workspace_state(id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, payload TEXT NOT NULL)');
 const run=(sql,...args)=>db.prepare(sql).run(...args).changes;
 const readState=()=>JSON.parse(db.prepare('SELECT payload FROM workspace_state WHERE id=1').get()?.payload||'null')||{...require('./workspace').emptyState(),users:require('./workspace').demoUsers.map(u=>({...u})),profiles:structuredClone(require('./workspace').demoProfiles)};
 return {
  owner:async token=>{
   if(!token||token==='Bearer local-demo')return 'local-demo';
   if(require('./workspace').demoUsers.some(u=>token==='Bearer '+u.id))return token.slice(7);
   fail(401,'Unknown demo session');
  },
  workspaceRead:async()=>readState(),
  workspaceChange:async mutate=>{
   db.exec('BEGIN IMMEDIATE');
   try{
    const state=readState(),result=mutate(state);
    run('INSERT INTO workspace_state VALUES(1,1,?) ON CONFLICT(id) DO UPDATE SET version=version+1,payload=excluded.payload',JSON.stringify(state));
    db.exec('COMMIT');return result;
   }catch(error){db.exec('ROLLBACK');throw error;}
  },
  list:async owner=>db.prepare('SELECT payload FROM briefs WHERE owner=? ORDER BY rowid DESC LIMIT 100').all(owner).map(row=>JSON.parse(row.payload)),
  get:async(owner,id)=>JSON.parse(db.prepare('SELECT payload FROM briefs WHERE owner=? AND id=?').get(owner,id)?.payload||'null'),
  create:async(owner,b)=>run('INSERT INTO briefs VALUES(?,?,?,?)',b.id,owner,b.version,JSON.stringify(b)),
  update:async(owner,b)=>run('UPDATE briefs SET version=?,payload=? WHERE owner=? AND id=? AND version=?',b.version,JSON.stringify(b),owner,b.id,b.version-1),
  remove:async(owner,id)=>run('DELETE FROM briefs WHERE owner=? AND id=?',owner,id),
  close:()=>db.close()
 };
}
function cloud(config,send=fetch){
 const base=new URL(config.SUPABASE_URL);
 if(base.protocol!=='https:'||!config.SUPABASE_PUBLISHABLE_KEY)throw Error('Supply HTTPS Supabase URL and publishable key');
 async function call(user,url,method='GET',data){
  const res=await send(new URL(url,base),{method,signal:AbortSignal.timeout(10000),redirect:'error',
   headers:{apikey:config.SUPABASE_PUBLISHABLE_KEY,Authorization:user.token,'Content-Type':'application/json',Prefer:'return=representation'},
   body:data?JSON.stringify(data):undefined});
  if(res.status===401||res.status===403)fail(401,'Invalid or expired session');
  if(!res.ok)fail(502,'Supabase request failed. Check project configuration and SQL migration.');
  return res.json();
 }
 // Workspace operations require server-only access; all participant checks happen in the API.
 const stateRoute='/rest/v1/unvague_workspace_state?id=eq.1';
 async function stateCall(url,method='GET',data){
  const secret=config.SUPABASE_SERVICE_ROLE_KEY;
  if(!secret)fail(503,'Workspace storage requires a server service-role key');
  const res=await send(new URL(url,base),{method,signal:AbortSignal.timeout(10000),redirect:'error',
   headers:{apikey:secret,...(secret.startsWith('sb_secret_')?{}:{Authorization:'Bearer '+secret}),'Content-Type':'application/json',Prefer:'return=representation'},
   body:data===undefined?undefined:JSON.stringify(data)});
  if(!res.ok)fail(502,'Workspace storage unavailable. Check schema and service-role key');
  return res.json();
 }
 async function readState(){
  const [row]=await stateCall(stateRoute);
  if(!row)fail(503,'Workspace schema has not been initialized');
  return row;
 }
 async function verifiedAccount(token){
  if(!/^Bearer [^ ]+$/.test(token||''))fail(401,'Bearer token required');
  const account=await call({token},'/auth/v1/user');
  if(!account.id||!account.email_confirmed_at)fail(403,'Verified email required');
  return account;
 }
 function identity(account,token){
  const role=account.app_metadata?.workspace_role||'client';
  if(!['client','freelancer','admin'].includes(role))fail(403,'Invalid workspace role');
  return {token,id:account.id,role,name:typeof account.user_metadata?.full_name==='string'?account.user_metadata.full_name.slice(0,100):'User'};
 }
 const route='/rest/v1/unvague_briefs?';
 const key=(u,id)=>route+'owner=eq.'+u.id+'&id=eq.'+id;
 return {
  async health(){
   const checks=await Promise.allSettled([
    send(new URL('/auth/v1/settings',base),{headers:{apikey:config.SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(5000),redirect:'error'}).then(async res=>{if(!res.ok)throw Error('Auth unavailable');const settings=await res.json();return {email_enabled:settings.external?.email===true,signup_enabled:settings.disable_signup===false,email_confirmation:settings.mailer_autoconfirm===false};}),
    stateCall('/rest/v1/unvague_workspace_state?select=id,version&id=eq.1').then(rows=>{if(rows.length!==1)throw Error('Workspace row missing');return true;}),
    stateCall('/rest/v1/unvague_briefs?select=id&limit=0').then(()=>true)
   ]);
   return {auth:checks[0].status==='fulfilled'?checks[0].value:null,workspace_ready:checks[1].status==='fulfilled',briefs_ready:checks[2].status==='fulfilled'};
  },
  async owner(token){
   return identity(await verifiedAccount(token),token);
  },
  async completeSignup(token,requestedRole){
   if(!['client','freelancer'].includes(requestedRole))fail(400,'Choose client or freelancer');
   const account=await verifiedAccount(token);
   // Public enrollment is a one-time choice between the two marketplace roles.
   // Existing server-assigned roles and registered workspace accounts are immutable here.
   if(account.app_metadata?.workspace_role)return identity(account,token);
   const state=(await readState()).payload;
   if(state.users.some(user=>user.id===account.id))return identity(account,token);
   const updated=await stateCall('/auth/v1/admin/users/'+encodeURIComponent(account.id),'PUT',{
    app_metadata:{workspace_role:requestedRole}
   });
   if(updated.id!==account.id||updated.app_metadata?.workspace_role!==requestedRole)fail(502,'Could not complete account registration');
   return identity(updated,token);
  },
  workspaceRead:async()=>(await readState()).payload,
  workspaceChange:async mutate=>{
   for(let attempt=0;attempt<5;attempt++){
    const row=await readState(),state=row.payload,result=mutate(state);
    const changed=await stateCall(stateRoute+'&version=eq.'+row.version,'PATCH',{version:row.version+1,payload:state});
    if(changed.length)return result;
   }
   fail(409,'Workspace changed. Retry the request');
  },
  list:async u=>(await call(u,route+'select=payload&owner=eq.'+u.id+'&order=created_at.desc&limit=100')).map(r=>r.payload),
  get:async(u,id)=>(await call(u,key(u,id)))[0]?.payload,
  create:(u,b)=>call(u,route,'POST',{id:b.id,owner:u.id,version:b.version,payload:b}),
  update:async(u,b)=>(await call(u,key(u,b.id)+'&version=eq.'+(b.version-1),'PATCH',{version:b.version,payload:b})).length,
  remove:async(u,id)=>(await call(u,key(u,id),'DELETE')).length,
  close(){}
 };
}
module.exports={local,cloud,fail};

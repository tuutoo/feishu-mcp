import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import express from 'express';
const hash=s=>createHash('sha256').update(s).digest();
const random=()=>randomBytes(32).toString('base64url');
const html=readFileSync(new URL('./admin.html',import.meta.url),'utf8');
const js=readFileSync(new URL('./admin-ui.js',import.meta.url),'utf8');
const css=readFileSync(new URL('./admin.css',import.meta.url),'utf8');
export function createAdminRouter({base,password,ownerPassword,policy,telemetry,clients,api,apiOrigin,version,oauth}){
 const router=express.Router();
 // Disabled by default; never reuse the OAuth approval password.
 if(!password)return router;
 if(password.length<32||password===ownerPassword)throw Error('ADMIN_PASSWORD must be independent and at least 32 characters.');
 const digest=hash(password),sessions=new Map(),ttl=3600000,secure=base.protocol==='https:';
 const cookieName='feishu_admin_session';
 const cookieOptions={httpOnly:true,secure,sameSite:'strict',path:'/admin',maxAge:ttl};
 let failures=0,reset=0;
 function dropSession(key){oauth?.cancel(key);sessions.delete(key);}
 function prune(){const t=Date.now();for(const [k,v] of sessions)if(v<=t)dropSession(k);}
 function session(req){
  prune();
  const parts=(req.headers.cookie??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(cookieName+'='));
  if(parts.length!==1)return null;
  const token=parts[0].slice(cookieName.length+1);if(!/^[A-Za-z0-9_-]{43}$/.test(token))return null;
  const key=hash(token).toString('hex');return sessions.has(key)?key:null;
 }
 function guard(req,res,next){const key=session(req);if(!key)return res.status(401).json({error:'Admin login required'});req.adminSession=key;next();}
 function sameOrigin(req,res,next){
  if(req.get('origin')!==base.origin||!req.is('application/json'))return res.status(403).json({error:'Same-origin JSON required'});
  next();
 }
 router.use((_req,res,next)=>{
  res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"});next();
 });
 router.get('/',(_req,res)=>res.type('html').send(html));
 router.get('/app.js',(_req,res)=>res.type('application/javascript').send(js));
 router.get('/style.css',(_req,res)=>res.type('text/css').send(css));
 router.post('/api/login',sameOrigin,express.json({limit:'4kb'}),(req,res)=>{
  const t=Date.now();if(t>=reset){reset=t+60000;failures=0;}
  if(failures>=8)return res.status(429).json({error:'Too many attempts. Retry later.'});
  const submitted=req.body?.password;
  if(typeof submitted!=='string'||!timingSafeEqual(hash(submitted),digest)){failures++;return res.status(403).json({error:'Invalid admin password'});}
  failures=0;prune();const existing=session(req);if(existing)dropSession(existing);
  if(sessions.size>=20)dropSession(sessions.keys().next().value);
  const token=random();sessions.set(hash(token).toString('hex'),t+ttl);
  res.cookie(cookieName,token,cookieOptions).json({ok:true});
 });
 router.get('/api/status',guard,(_req,res)=>res.json({userOAuth:oauth?oauth.status(_req.adminSession):{enabled:false},version,apiOrigin,uptimeSeconds:Math.floor(process.uptime()),...policy.snapshot(),telemetry:telemetry.snapshot(),clients:clients.list()}));
 router.post('/api/logout',sameOrigin,guard,(_req,res)=>{dropSession(_req.adminSession);res.clearCookie(cookieName,{httpOnly:true,secure,sameSite:'strict',path:'/admin'}).json({ok:true});});
 router.post('/api/policy',sameOrigin,guard,express.json({limit:'32kb'}),(req,res)=>{
  try{res.json(policy.update(req.body));}catch(e){res.status(e.message.includes('conflict')?409:400).json({error:e.message.includes('conflict')?'Policy revision conflict. Refresh and retry.':'Invalid policy or unable to save.'});}
 });
 router.post('/api/revoke',sameOrigin,guard,express.json({limit:'4kb'}),(req,res)=>{
  if(typeof req.body?.clientId!=='string'||req.body.clientId.length>200)return res.status(400).json({error:'Invalid client ID'});
  try{const result=clients.revoke(req.body.clientId);oauth?.disconnectClient(req.body.clientId);res.json(result);}catch{res.status(400).json({error:'Unknown client or unable to revoke'});}
 });
 if(oauth){
  router.post('/api/user/start',sameOrigin,guard,express.json({limit:'4kb'}),(req,res)=>{try{res.json(oauth.start(req.adminSession,req.body?.clientId,req.body?.grantKey));}catch{res.status(400).json({error:'Unable to start personal authorization. Choose an active grant.'});}});
  router.get('/user/callback',async(req,res)=>{try{await oauth.callback(req.query);res.redirect(303,'/admin/');}catch{res.status(400).type('text').send('Personal authorization failed or expired. Return to /admin/ and retry.');}});
  router.post('/api/user/confirm',sameOrigin,guard,express.json({limit:'4kb'}),(req,res)=>{try{res.json(oauth.confirm(req.adminSession,req.body?.grantKey));}catch{res.status(400).json({error:'No valid pending authorization for this session.'});}});
  router.post('/api/user/disconnect',sameOrigin,guard,express.json({limit:'4kb'}),(req,res)=>{try{res.json(oauth.disconnect(req.body?.clientId,req.body?.grantKey));}catch{res.status(400).json({error:'Unable to remove personal authorization.'});}});
 }
 router.post('/api/check',sameOrigin,guard,async(_req,res)=>{
  try{await api.token();res.json({connected:true,identity:'tenant_access_token'});}catch{res.json({connected:false,error:'Upstream authentication failed'});}
 });
 router.use((err,_req,res,_next)=>res.status(err?.type==='entity.too.large'?413:400).json({error:err?.type==='entity.too.large'?'Admin request too large':'Invalid admin request'}));
 return router;
}

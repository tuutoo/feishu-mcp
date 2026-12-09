import {randomBytes,createHash,scryptSync,createCipheriv,createDecipheriv} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {writePrivateState} from './private-state.mjs';
import {readUpstreamJson} from './upstream-json.mjs';
import {resolveApiOrigin} from './feishu.mjs';
const random=()=>randomBytes(32).toString('base64url');
const hash=s=>createHash('sha256').update(s).digest('base64url');
const grantValid=k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k);
const allowedScopes=new Set(['offline_access','contact:user.base:readonly','auth:user.id:read','user_profile','drive:drive:readonly','drive:file:readonly','docs:doc:readonly','docx:document:readonly','wiki:wiki:readonly','calendar:calendar:readonly','calendar:calendar.event:read','task:task:read','task:tasklist:read','search:docs:read','sheets:spreadsheet:readonly','bitable:app:readonly']);
export function parseScopes(value=''){
 const list=[...new Set(['offline_access',...String(value).trim().split(/\s+/).filter(Boolean)])];
 if(list.length<2||list.some(x=>!allowedScopes.has(x)))throw Error('USER_OAUTH_SCOPES must explicitly list supported read-only scopes.');
 return list;
}
export function createUserOAuth({base,apiOrigin,appId,appSecret,adminPassword,scopes,statePath,clients,fetcher=fetch,now=Date.now}){
 if(!adminPassword||adminPassword.length<32)throw Error('User OAuth requires independent ADMIN_PASSWORD.');
 const origin=resolveApiOrigin(apiOrigin),account=origin==='https://open.larksuite.com'?'https://accounts.larksuite.com':'https://accounts.feishu.cn';
 const requested=parseScopes(scopes),redirectUri=new URL('/admin/user/callback',base).href;
 const key=scryptSync(adminPassword,'feishu-mcp-user-oauth-v1:'+origin+':'+appId,32);
 const aad=Buffer.from(origin+':'+appId);
 const pending=new Map(),confirmations=new Map(),refreshing=new Map(),exchanging=new Map();
 function encode(value){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(aad);
  const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return JSON.stringify({version:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')});
 }
 function decode(raw){
  try{const x=JSON.parse(raw);if(x.version!==1)throw Error();const c=createDecipheriv('aes-256-gcm',key,Buffer.from(x.iv,'base64'));c.setAAD(aad);c.setAuthTag(Buffer.from(x.tag,'base64'));const result=JSON.parse(Buffer.concat([c.update(Buffer.from(x.data,'base64')),c.final()]).toString('utf8'));if(!result||typeof result!=='object'||Array.isArray(result))throw Error();return result;}catch{throw Error('Unable to decrypt user OAuth store. Restore the original admin password or deliberately reset the personal authorization store.');}
 }
 let grants=existsSync(statePath)?decode(readFileSync(statePath,'utf8')):{};
 function save(next){
  writePrivateState(statePath,encode(next));grants=next;
 }
 function active(clientId,grantKey){return grantValid(grantKey)&&clients.hasGrant(clientId,grantKey);}
 function prune(){
  for(const [k,p] of pending)if(p.expires<=now()||!active(p.clientId,p.grantKey))pending.delete(k);
  for(const [k,p] of confirmations)if(p.expires<=now()||!active(p.clientId,p.grantKey))confirmations.delete(k);
 }
 function start(session,clientId,grantKey){
  prune();if(!active(clientId,grantKey))throw Error('Choose an active MCP authorization.');
  for(const [k,p] of pending)if(p.session===session)pending.delete(k);
  confirmations.delete(session);exchanging.delete(session);
  if(pending.size>=20)throw Error('Too many pending authorizations.');
  const state=random(),verifier=random();
  pending.set(state,{session,clientId,grantKey,verifier,expires:now()+600000});
  const url=new URL('/open-apis/authen/v1/authorize',account);
  url.search=new URLSearchParams({client_id:appId,redirect_uri:redirectUri,response_type:'code',scope:requested.join(' '),state,code_challenge:hash(verifier),code_challenge_method:'S256',prompt:'consent'}).toString();
  return {url:url.href};
 }
 async function exchange(body){
  let r,j;
  try{r=await fetcher(origin+'/open-apis/authen/v2/oauth/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,client_id:appId,client_secret:appSecret}),redirect:'error',signal:AbortSignal.timeout(20000)});j=await readUpstreamJson(r);}catch{throw Error('User OAuth token exchange unavailable.');}
  if(!r.ok||j.code!==0||typeof j.access_token!=='string'||!j.access_token||!Number.isFinite(Number(j.expires_in))||Number(j.expires_in)<=0)throw Error('User OAuth token exchange rejected.');
  return j;
 }
 function credentials(j,prior){
  const scope=typeof j.scope==='string'?j.scope.split(/\s+/).filter(Boolean):prior?.scopes??[];
  const permitted=[...new Set(scope.filter(s=>requested.includes(s)))];
  if(!permitted.some(s=>s!=='offline_access'))throw Error('No requested read scope granted.');
  const refresh=typeof j.refresh_token==='string'&&j.refresh_token?j.refresh_token:undefined;
  // Never retain a potentially rotated token if the provider does not return a replacement.
  const accessExpires=now()+Number(j.expires_in)*1000,refreshExpires=now()+Number(j.refresh_token_expires_in)*1000;
  if(!Number.isSafeInteger(accessExpires)||accessExpires<=now())throw Error('Invalid personal access token expiry.');
  return {access:j.access_token,accessExpires,refresh,refreshExpires:refresh&&Number.isSafeInteger(refreshExpires)&&refreshExpires>now()?refreshExpires:0,scopes:permitted,...(prior?{lastRefreshAt:now()}:{})};
 }
 async function userInfo(token){
  let r,j;try{r=await fetcher(origin+'/open-apis/authen/v1/user_info',{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});j=await readUpstreamJson(r);}catch{throw Error('Unable to validate authorized Lark identity.');}
  if(!r.ok||j.code!==0||typeof j.data?.open_id!=='string'||!j.data.open_id)throw Error('Unable to validate authorized Lark identity.');
  return {open_id:j.data.open_id,name:String(j.data.name??'').slice(0,200)};
 }
 async function callback({state,code,error}){
  prune();if(typeof state!=='string'||!pending.has(state))throw Error('Invalid or expired authorization state.');
  const p=pending.get(state);pending.delete(state);
  if(error||typeof code!=='string'||!code||code.length>2000)throw Error('Lark authorization was not granted.');
  exchanging.set(p.session,p);
  try{
   const j=await exchange({grant_type:'authorization_code',code,redirect_uri:redirectUri,code_verifier:p.verifier});
   const cred=credentials(j),identity=await userInfo(cred.access);
   if(exchanging.get(p.session)!==p||!active(p.clientId,p.grantKey)||p.expires<=now())throw Error('MCP authorization no longer active.');
   confirmations.set(p.session,{clientId:p.clientId,grantKey:p.grantKey,identity,cred,expires:now()+300000});
  }finally{if(exchanging.get(p.session)===p)exchanging.delete(p.session);}
 }
 function status(session){
  prune();const p=confirmations.get(session);
  return {enabled:true,redirectUri,requestedScopes:requested,pending:p?{clientId:p.clientId,grantKey:p.grantKey,identity:p.identity,scopes:p.cred.scopes}:null,grants:Object.entries(grants).filter(([k,v])=>active(v.clientId,k)).map(([grantKey,v])=>({clientId:v.clientId,grantKey,identity:v.identity,scopes:v.scopes,accessExpires:v.accessExpires,refreshExpires:v.refreshExpires,lastRefreshAt:v.lastRefreshAt??null,usable:linked(v.clientId,grantKey)&&(v.accessExpires>now()||v.refreshExpires>now())}))};
 }
 function confirm(session,grantKey){
  prune();const p=confirmations.get(session);
  if(!p||p.grantKey!==grantKey||!active(p.clientId,p.grantKey))throw Error('No pending authorization for this admin session.');
  save({...grants,[p.grantKey]:{clientId:p.clientId,identity:p.identity,...p.cred}});confirmations.delete(session);return {ok:true};
 }
 function disconnect(clientId,grantKey){
  if(!grantValid(grantKey)||grants[grantKey]?.clientId!==clientId)throw Error('Unknown personal authorization.');
  const next={...grants};delete next[grantKey];save(next);return {ok:true};
 }
 function disconnectClient(clientId){
  const next=Object.fromEntries(Object.entries(grants).filter(([,v])=>v.clientId!==clientId));
  if(Object.keys(next).length!==Object.keys(grants).length)save(next);
  for(const [k,p] of pending)if(p.clientId===clientId)pending.delete(k);
  for(const [k,p] of confirmations)if(p.clientId===clientId)confirmations.delete(k);
  for(const [k,p] of exchanging)if(p.clientId===clientId)exchanging.delete(k);
 }
 function cancel(session){for(const [k,p] of pending)if(p.session===session)pending.delete(k);confirmations.delete(session);exchanging.delete(session);}
 function linked(clientId,grantKey){const g=grants[grantKey];return active(clientId,grantKey)&&g?.clientId===clientId&&g.scopes.every(s=>requested.includes(s));}
 function identityStatus(clientId,grantKey){const v=linked(clientId,grantKey)?grants[grantKey]:null;return {identity:'user_access_token',connected:!!v&&(v.accessExpires>now()||v.refreshExpires>now()),...(v?{user:v.identity,scopes:v.scopes,accessExpires:v.accessExpires,refreshExpires:v.refreshExpires,lastRefreshAt:v.lastRefreshAt??null}:{})};}
 async function token(clientId,grantKey){
  if(!linked(clientId,grantKey))throw Error('Personal authorization required for this MCP grant.');
  const v=grants[grantKey];
  if(v.accessExpires>now()+60000)return v.access;
  if(!v.refresh||v.refreshExpires<=now()){
   if(v.accessExpires>now())return v.access;
   throw Error('Personal authorization expired; reconnect in admin.');
  }
  if(!refreshing.has(grantKey)){
   const work=(async()=>{
    const j=await exchange({grant_type:'refresh_token',refresh_token:v.refresh});
    const next=credentials(j,v);
    if(!linked(clientId,grantKey)||grants[grantKey]!==v)throw Error('Personal authorization changed; reconnect if needed.');
    save({...grants,[grantKey]:{clientId,identity:v.identity,...next}});return next.access;
   })().finally(()=>refreshing.delete(grantKey));refreshing.set(grantKey,work);
  }
  return refreshing.get(grantKey);
 }
 async function call(clientId,grantKey,path,{method='GET',query={},body}={}){
  // Only these read endpoints are reachable, even if an upstream token has broader scopes.
  const readPath=/^(?:authen\/v1\/user_info|drive\/v1\/files|docx\/v1\/documents\/[A-Za-z0-9_-]{1,200}\/raw_content|calendar\/v4\/calendars(?:\/[A-Za-z0-9_@.%+-]{1,900}\/events)?|wiki\/v2\/spaces(?:\/[0-9]{1,30}\/nodes)?|task\/v2\/tasks)$/;
  if(!(method==='GET'&&readPath.test(path)&&body===undefined||method==='POST'&&path==='suite/docs-api/search/object')||path.split('/').some(x=>x==='.'||x==='..'||/%(?:2f|5c|2e)/i.test(x)))throw Error('Unsupported personal read endpoint.');
  const t=await token(clientId,grantKey);
  if(!linked(clientId,grantKey))throw Error('Personal authorization revoked.');
  const u=new URL('/open-apis/'+path,origin);for(const [k,v] of Object.entries(query))if(v!==undefined)u.searchParams.set(k,String(v));
  let r,j;try{r=await fetcher(u,{method,headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(30000)});j=await readUpstreamJson(r);}catch{throw Error('Personal Lark API request failed.');}
  if(!r.ok||j.code!==0)throw Error('Personal Lark API failed (HTTP '+r.status+', code '+(Number.isInteger(j.code)?j.code:'unknown')+').');
  return j.data??{};
 }
 return {start,callback,status,confirm,disconnect,disconnectClient,cancel,linked,identityStatus,token,call};
}

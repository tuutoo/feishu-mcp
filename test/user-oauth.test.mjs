import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createUserOAuth,parseScopes} from '../src/user-oauth.mjs';
import {registerUserTools,userCatalog} from '../src/user-tools.mjs';
import {createPolicy,createTelemetry} from '../src/policy.mjs';
const grant='a'.repeat(64),other='b'.repeat(64);
const base=new URL('https://mcp.example.com');
async function fixture(){
 const dir=await mkdtemp(join(tmpdir(),'user-oauth-'));
 let clock=1000000;const valid=new Set(['client1:'+grant,'client2:'+other,'client1:'+other]),calls=[];
 let refreshCount=0;
 const config={base,apiOrigin:'https://open.larksuite.com',appId:'mock-app',appSecret:'mock-secret',adminPassword:'test-password-'.repeat(4),scopes:'contact:user.base:readonly docx:document:readonly',statePath:join(dir,'user.enc.json'),clients:{hasGrant:(c,k)=>valid.has(c+':'+k)},now:()=>clock,fetcher:async(url,opts)=>{
  const path=new URL(url).pathname;calls.push({url:String(url),opts});
  if(path.endsWith('/oauth/token')){
   const b=JSON.parse(opts.body);
   assert.equal(b.client_id,'mock-app');assert.equal(b.client_secret,'mock-secret');assert.equal(opts.redirect,'error');
   if(b.grant_type==='refresh_token'){refreshCount++;return Response.json({code:0,access_token:'access-rotated',refresh_token:'refresh-rotated',expires_in:7200,refresh_token_expires_in:86400});}
   assert.equal(b.grant_type,'authorization_code');
   return Response.json({code:0,access_token:'access-original',refresh_token:'refresh-original',expires_in:7200,refresh_token_expires_in:86400,scope:'offline_access contact:user.base:readonly docx:document:readonly'});
  }
  if(path.endsWith('/user_info'))return Response.json({code:0,data:{open_id:'ou_mock',name:'Tester',email:'secret@example.com'}});
  return Response.json({code:0,data:{content:'test'}});
 }};
 const oauth=createUserOAuth(config);
 return {dir,config,oauth,valid,calls,advance:ms=>{clock+=ms;},refreshCount:()=>refreshCount};
}
async function link(f){
 const u=new URL(f.oauth.start('session1','client1',grant).url);
 await f.oauth.callback({state:u.searchParams.get('state'),code:'mock-code'});
 f.oauth.confirm('session1',grant);
}
test('personal OAuth scope validation and official authorization origins',async()=>{
 assert.deepEqual(parseScopes('docx:document:readonly'),['offline_access','docx:document:readonly']);
 for(const scope of ['','offline_access','docx:document','*','task:task:write','malformed'])assert.throws(()=>parseScopes(scope),/read-only/);
 const f=await fixture();
 try{
  const u=new URL(f.oauth.start('session1','client1',grant).url);
  assert.equal(u.origin,'https://accounts.larksuite.com');assert.equal(u.pathname,'/open-apis/authen/v1/authorize');assert.equal(u.searchParams.get('redirect_uri'),'https://mcp.example.com/admin/user/callback');assert.equal(u.searchParams.get('code_challenge_method'),'S256');
  await assert.rejects(f.oauth.callback({state:'wrong',code:'fake'}),/Invalid or expired/);
  await f.oauth.callback({state:u.searchParams.get('state'),code:'mock-code'});
  const exchange=JSON.parse(f.calls[0].opts.body);
  assert.equal(createHash('sha256').update(exchange.code_verifier).digest('base64url'),u.searchParams.get('code_challenge'));
  assert.equal(f.oauth.linked('client1',grant),false);
  assert.equal(f.oauth.status('session2').pending,null);assert.throws(()=>f.oauth.confirm('session2',grant),/No pending/);
  assert.equal(f.oauth.status('session1').pending.identity.name,'Tester');
  assert.ok(!JSON.stringify(f.oauth.status('session1')).includes('access-original'));
  f.oauth.confirm('session1',grant);
  await assert.rejects(f.oauth.callback({state:u.searchParams.get('state'),code:'mock-code'}),/Invalid or expired/);
  const cn=createUserOAuth({...f.config,statePath:join(f.dir,'cn.json'),apiOrigin:'https://open.feishu.cn'});
  assert.equal(new URL(cn.start('s','client1',grant).url).origin,'https://accounts.feishu.cn');
 }finally{await rm(f.dir,{recursive:true,force:true});}
});
test('encrypted persistent tokens and exact grant isolation, refresh rotation and revocation',async()=>{
 const f=await fixture();
 try{
  await link(f);
  const raw=await readFile(f.config.statePath,'utf8');assert.ok(!raw.includes('access-original')&&!raw.includes('refresh-original')&&!raw.includes('ou_mock'));
  const reopened=createUserOAuth(f.config);assert.equal(reopened.linked('client1',grant),true);
  assert.throws(()=>createUserOAuth({...f.config,adminPassword:'different-password-'.repeat(3)}),/decrypt/);
  await assert.rejects(reopened.token('client1',other),/required/);
  await assert.rejects(reopened.token('client2',grant),/required/);
  assert.equal(await reopened.token('client1',grant),'access-original');
  f.advance(7190000);
  const results=await Promise.all([reopened.token('client1',grant),reopened.token('client1',grant)]);
  assert.deepEqual(results,['access-rotated','access-rotated']);assert.equal(f.refreshCount(),1);
  assert.equal(await createUserOAuth(f.config).token('client1',grant),'access-rotated');
  await assert.rejects(reopened.call('client1',grant,'docx/v1/documents',{method:'POST',body:{title:'No'}}),/Unsupported personal read endpoint/);
  assert.equal(createUserOAuth({...f.config,scopes:'contact:user.base:readonly'}).linked('client1',grant),false);
  const data=await reopened.call('client1',grant,'docx/v1/documents/doc/raw_content');
  assert.equal(data.content,'test');assert.equal(f.calls.at(-1).opts.headers.Authorization,'Bearer access-rotated');
  f.valid.delete('client1:'+grant);
  await assert.rejects(reopened.token('client1',grant),/required/);
  assert.equal(reopened.status('session1').grants.length,0);
  reopened.disconnectClient('client1');assert.equal(createUserOAuth(f.config).identityStatus('client1',grant).connected,false);
 }finally{await rm(f.dir,{recursive:true,force:true});}
});
test('expired, cancelled and revoked pending requests cannot bind',async()=>{
 const f=await fixture();
 try{
  let u=new URL(f.oauth.start('session1','client1',grant).url);
  f.advance(600001);await assert.rejects(f.oauth.callback({state:u.searchParams.get('state'),code:'x'}),/Invalid or expired/);
  u=new URL(f.oauth.start('session1','client1',grant).url);f.oauth.cancel('session1');
  await assert.rejects(f.oauth.callback({state:u.searchParams.get('state'),code:'x'}),/Invalid or expired/);
  u=new URL(f.oauth.start('session1','client1',grant).url);await f.oauth.callback({state:u.searchParams.get('state'),code:'x'});
  f.valid.delete('client1:'+grant);assert.throws(()=>f.oauth.confirm('session1',grant),/No pending/);
 }finally{await rm(f.dir,{recursive:true,force:true});}
});
test('personal tools are explicit read-only and discovery/handler gates isolate grants',async()=>{
 const f=await fixture();
 try{
  const catalog=userCatalog(true),policy=createPolicy({statePath:join(f.dir,'policy.json'),catalog,allowWrite:false}),telemetry=createTelemetry();
  const list=(clientId,grantKey)=>{const tools=new Map();registerUserTools({registerTool:(name,opts,handler)=>tools.set(name,{opts,handler})},{oauth:f.oauth,clientId,grantKey,policy,telemetry});return tools;};
  assert.equal(catalog.length,10);assert.ok(catalog.every(x=>x.readOnly));
  assert.equal(list('client1',grant).size,1);
  await link(f);
  const t=list('client1',grant);assert.equal(t.size,10);assert.equal(list('client1',other).size,1);assert.equal(list('client2',other).size,1);
  const result=await t.get('feishu_user_read_document').handler({document_id:'doc'});assert.equal(JSON.parse(result.content[0].text).document_text,'test');
  policy.update({revision:0,disabled:['feishu_user_read_document'],modules:{}});
  assert.equal((await t.get('feishu_user_read_document').handler({document_id:'doc'})).isError,true);
  f.oauth.disconnect('client1',grant);assert.equal(list('client1',grant).size,1);
  assert.equal((await t.get('feishu_user_profile').handler({})).isError,true);
  const disabled=createPolicy({statePath:join(f.dir,'disabled.json'),catalog:userCatalog(false),allowWrite:true});assert.equal(disabled.snapshot().tools.filter(x=>x.enabled).length,0);
 }finally{await rm(f.dir,{recursive:true,force:true});}
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes,createHash } from 'node:crypto';
import { createFeishu,resolveApiOrigin } from '../src/feishu.mjs';
test('Feishu client caches token and uses tenant authorization',async()=>{
  let count=0;
  const api=createFeishu('id','secret',async(url,opts)=>{
    if(String(url).includes('tenant_access_token')){count++;return new Response(JSON.stringify({code:0,tenant_access_token:'mock',expire:7200}));}
    assert.equal(opts.headers.Authorization,'Bearer mock');
    return new Response(JSON.stringify({code:0,data:{items:[]}}));
  });
  await Promise.all([api.call('im/v1/chats'),api.call('im/v1/chats')]);assert.equal(count,1);
});
test('Feishu and Lark API origins are explicitly allowlisted and used for all requests',async()=>{
  assert.equal(resolveApiOrigin(),'https://open.feishu.cn');
  assert.equal(resolveApiOrigin('https://open.larksuite.com/'),'https://open.larksuite.com');
  for(const bad of ['https://evil.example','http://open.larksuite.com','https://open.larksuite.com.evil.example','https://open.larksuite.com/path','https://user@open.larksuite.com'])assert.throws(()=>resolveApiOrigin(bad),/FEISHU_API_BASE_URL/);
  for(const origin of ['https://open.feishu.cn','https://open.larksuite.com']){
    const paths=[];
    const api=createFeishu('mock-id','mock-secret',async(url,opts)=>{
      const u=new URL(url);assert.equal(u.origin,origin);assert.equal(opts.redirect,'error');paths.push(u.pathname);
      if(u.pathname.includes('tenant_access_token'))return new Response(JSON.stringify({code:0,tenant_access_token:'mock',expire:7200}));
      assert.equal(opts.headers.Authorization,'Bearer mock');return new Response(JSON.stringify({code:0,data:{document:{document_id:'mock-doc'}}}));
    },origin);
    await api.call('docx/v1/documents',{method:'POST',body:{title:'mock'}});
    assert.deepEqual(paths,['/open-apis/auth/v3/tenant_access_token/internal','/open-apis/docx/v1/documents']);
  }
});
test('OAuth DCR, PKCE, refresh, revoke and MCP tool discovery',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'feishu-mcp-'));
  const base='http://127.0.0.1:18787', callback='http://127.0.0.1:9999/callback', password=randomBytes(32).toString('hex');
  const proc=spawn(process.execPath,['src/server.mjs'],{env:{...process.env,APP_ID:'fake',APP_SECRET:'fake',PUBLIC_BASE_URL:base,MCP_OWNER_PASSWORD:password,ADMIN_PASSWORD:'admin-test-'+password,STATE_PATH:join(dir,'oauth.json'),PORT:'18787',HOST:'127.0.0.1',ENABLE_WRITE:'false'},stdio:['ignore','pipe','pipe']});
  let logs='';proc.stderr.on('data',b=>logs+=b);
  try{
    for(let i=0;i<50;i++){try{if((await fetch(base+'/healthz')).ok)break;}catch{} await new Promise(r=>setTimeout(r,100));}
    const r=await fetch(base+'/mcp',{method:'POST'});assert.equal(r.status,401,logs);assert.match(r.headers.get('www-authenticate'),/oauth-protected-resource/);
    const md=await (await fetch(base+'/.well-known/oauth-protected-resource/mcp')).json();assert.equal(md.resource,base+'/mcp');
    const register=uris=>fetch(base+'/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({redirect_uris:uris,token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code']})});
    assert.equal((await register(['https://evil.example/callback'])).status,400);
    const googleUris=['','-sandbox','-test'].flatMap(sub=>['r','a'].map(path=>'https://oauth-redirect'+sub+'.googleusercontent.com/'+path+'/example'));
    const googleReg=await fetch(base+'/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({redirect_uris:googleUris,token_endpoint_auth_method:'client_secret_post',grant_types:['authorization_code','refresh_token'],response_types:['code']})});assert.equal(googleReg.status,201);const google=await googleReg.json();assert.ok(google.client_secret);
    assert.equal((await register(['https://oauth-redirect.googleusercontent.com.evil.example/r/test'])).status,400);
    const reg=await register([callback]);assert.equal(reg.status,201);const client=await reg.json();
    const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
    const auth=await fetch(base+'/authorize?'+new URLSearchParams({response_type:'code',client_id:client.client_id,redirect_uri:callback,code_challenge:challenge,code_challenge_method:'S256',scope:'feishu',state:'test',resource:base+'/mcp'}));
    assert.equal(auth.status,200);assert.match(auth.headers.get('content-security-policy'),/form-action 'self';/);const rid=(await auth.text()).match(/name="request_id" value="([^"]+)"/)[1];
    const post=(path,form)=>fetch(base+path,{method:'POST',body:new URLSearchParams(form),redirect:'manual'});
    const wrong=await post('/approve',{request_id:rid,password:'wrong'});assert.equal(wrong.status,403);assert.match(await wrong.text(),/密码不正确/);
    const expired=await post('/approve',{request_id:'missing',password});assert.equal(expired.status,403);assert.match(await expired.text(),/授权请求已失效/);
    const approved=await post('/approve',{request_id:rid,password});assert.equal(approved.status,200);assert.equal(approved.headers.get('location'),null);assert.match(approved.headers.get('content-security-policy'),/form-action 'none'/);
    const loc=new URL((await approved.text()).match(/id="continue" href="([^"]+)"/)[1].replaceAll('&amp;','&'));assert.equal(loc.searchParams.get('state'),'test');assert.equal(loc.searchParams.has('iss'),false);
    const form={grant_type:'authorization_code',client_id:client.client_id,code:loc.searchParams.get('code'),code_verifier:verifier,redirect_uri:callback,resource:base+'/mcp'};
    assert.equal((await post('/token',{...form,code_verifier:'wrong'})).status,400);
    const issued=await post('/token',form);assert.equal(issued.status,200);const tokens=await issued.json();
    assert.equal((await post('/token',form)).status,400);
    const call=async(method,params,id=1,token=tokens.access_token)=>fetch(base+'/mcp',{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
    const init=await call('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'test',version:'1'}});assert.equal(init.status,200);assert.equal((await init.json()).result.serverInfo.name,'feishu-mcp');
    const list=await call('tools/list',{});assert.equal(list.status,200);const result=await list.json();assert.equal(result.result.tools.length,52);assert.ok(!result.result.tools.some(t=>t.name==='feishu_send_message'));assert.ok(result.result.tools.some(t=>t.name==='feishu_list_document_blocks'));assert.ok(!result.result.tools.some(t=>t.name==='feishu_append_document_markdown'));
    const ga=await fetch(base+'/authorize?'+new URLSearchParams({response_type:'code',client_id:google.client_id,redirect_uri:googleUris[0],code_challenge:challenge,code_challenge_method:'S256',state:'gemini'}));assert.equal(ga.status,200);const gr=(await ga.text()).match(/name="request_id" value="([^"]+)"/)[1];const gp=await post('/approve',{request_id:gr,password});assert.equal(gp.status,200);const gl=new URL((await gp.text()).match(/id="continue" href="([^"]+)"/)[1].replaceAll('&amp;','&'));assert.equal(gl.origin,'https://oauth-redirect.googleusercontent.com');assert.equal(gl.searchParams.has('iss'),false);
    const gt=await post('/token',{grant_type:'authorization_code',client_id:google.client_id,client_secret:google.client_secret,code:gl.searchParams.get('code'),code_verifier:verifier,redirect_uri:googleUris[0]});assert.equal(gt.status,200);const gtoken=await gt.json();const grefresh=await post('/token',{grant_type:'refresh_token',client_id:google.client_id,client_secret:google.client_secret,refresh_token:gtoken.refresh_token});assert.equal(grefresh.status,200);assert.equal((await grefresh.json()).refresh_token,gtoken.refresh_token);
    const adminPost=(path,body,cookie)=>fetch(base+'/admin/api/'+path,{method:'POST',headers:{'content-type':'application/json',origin:base,...(cookie?{cookie}:{})},body:JSON.stringify(body)});
    assert.equal((await fetch(base+'/admin/api/status',{headers:{authorization:'Bearer '+tokens.access_token}})).status,401);
    const al=await adminPost('login',{password:'admin-test-'+password});assert.equal(al.status,200);const cookie=al.headers.get('set-cookie').split(';')[0];
    const as=await (await fetch(base+'/admin/api/status',{headers:{cookie}})).json();assert.equal(as.clients.length,2);assert.equal(as.clients.find(c=>c.clientId===client.client_id).grantKeys.length,1);assert.match(as.clients.find(c=>c.clientId===client.client_id).grantKeys[0],/^[a-f0-9]{64}$/);assert.ok(!JSON.stringify(as).includes(google.client_secret));assert.ok(!JSON.stringify(as).includes(gtoken.access_token));
    assert.equal((await adminPost('policy',{revision:0,disabled:['feishu_check_connection'],modules:{}},cookie)).status,200);
    const filtered=await (await call('tools/list',{})).json();assert.equal(filtered.result.tools.length,51);assert.ok(!filtered.result.tools.some(t=>t.name==='feishu_check_connection'));
    const denied=await (await call('tools/call',{name:'feishu_check_connection',arguments:{}})).json();assert.ok(denied.error||denied.result?.isError);
    assert.equal((await adminPost('policy',{revision:1,disabled:[],modules:{}},cookie)).status,200);
    assert.equal((await adminPost('revoke',{clientId:google.client_id},cookie)).status,200);
    assert.equal((await call('tools/list',{},1,gtoken.access_token)).status,401);
    assert.equal((await post('/token',{grant_type:'refresh_token',client_id:google.client_id,client_secret:google.client_secret,refresh_token:gtoken.refresh_token})).status,400);
    const refresh=await post('/token',{grant_type:'refresh_token',client_id:client.client_id,refresh_token:tokens.refresh_token});assert.equal(refresh.status,200);const rotated=await refresh.json();const postRefresh=await (await fetch(base+'/admin/api/status',{headers:{cookie}})).json();assert.deepEqual(postRefresh.clients.find(c=>c.clientId===client.client_id).grantKeys,as.clients.find(c=>c.clientId===client.client_id).grantKeys);
    assert.equal((await post('/token',{grant_type:'refresh_token',client_id:client.client_id,refresh_token:tokens.refresh_token})).status,400);
    assert.equal((await post('/revoke',{client_id:client.client_id,token:rotated.refresh_token})).status,200);
    assert.equal((await call('tools/list',{},1,rotated.access_token)).status,401);
  }finally{proc.kill();await new Promise(r=>proc.once('exit',r));await rm(dir,{recursive:true,force:true});}
});

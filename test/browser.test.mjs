import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';

test('Edge OAuth approval starts independent GET navigation through multiple origins', {timeout:60000}, async()=>{
 const dir=await mkdtemp(join(tmpdir(),'feishu-browser-'));
 const base='http://127.0.0.1:18788', password=randomBytes(32).toString('hex');
 const proc=spawn(process.execPath,['src/server.mjs'],{env:{...process.env,APP_ID:'fake',APP_SECRET:'fake',PUBLIC_BASE_URL:base,MCP_OWNER_PASSWORD:password,STATE_PATH:join(dir,'oauth.json'),PORT:'18788',HOST:'127.0.0.1'},stdio:'ignore'});
 let browser;
 const requests=[];
 const listen=async handler=>{
   const server=createServer(handler);
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   return server;
 };
 const finalServer=await listen((req,res)=>{requests.push(['final',req.method,req.url]);res.writeHead(200,{'Content-Type':'text/plain'});res.end('Final callback received');});
 const finalUrl='http://127.0.0.1:'+finalServer.address().port+'/done';
 const hopServer=await listen((req,res)=>{requests.push(['hop',req.method,req.url]);res.writeHead(302,{Location:finalUrl});res.end();});
 const hopUrl='http://127.0.0.1:'+hopServer.address().port+'/hop';
 try {
  for(let i=0;i<50;i++){try{if((await fetch(base+'/healthz')).ok)break;}catch{} await new Promise(r=>setTimeout(r,100));}
  browser=await chromium.launch({channel:'msedge',headless:true});
  for(const [name,callback,retry] of [['ChatGPT','https://chatgpt.com/connector_platform_oauth_redirect',false],['Gemini','https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-test',true]]){
   const reg=await fetch(base+'/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({redirect_uris:[callback],token_endpoint_auth_method:retry?'client_secret_post':'none',grant_types:['authorization_code','refresh_token'],response_types:['code']})});
   assert.equal(reg.status,201);const c=await reg.json();
   const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
   const page=await browser.newPage();
   const cspErrors=[];page.on('console',m=>{if(m.text().includes('Content Security Policy'))cspErrors.push(m.text());});
   let callbackRequest;
   await page.route(callback+'**',async route=>{
      callbackRequest={url:route.request().url(),method:route.request().method(),body:route.request().postData()};
      if(retry)await route.fulfill({status:302,headers:{location:hopUrl},body:''});
      else await route.fulfill({status:200,contentType:'text/plain',body:'Mock callback received'});
   });
   const url=base+'/authorize?'+new URLSearchParams({response_type:'code',client_id:c.client_id,redirect_uri:callback,code_challenge:challenge,code_challenge_method:'S256',scope:'feishu',state:'browser-test'});
   const auth=await page.goto(url);assert.ok(auth.ok());const csp=auth.headers()['content-security-policy'];assert.ok(csp.includes("form-action 'self';"));assert.ok(!csp.includes(new URL(callback).origin));
   if(retry){await page.locator('input[type=password]').fill('wrong');await page.locator('button').click();await page.getByText('密码不正确').waitFor(); }
   await page.locator('input[type=password]').fill(password);
   const successPromise=page.waitForResponse(r=>r.url()===base+'/approve'&&r.status()===200);
   await Promise.all([page.waitForURL(retry?finalUrl:callback+'**',{timeout:15000}),page.locator('button').click()]);
   const success=await successPromise;
   assert.match(success.headers()['content-security-policy'],/script-src 'nonce-[^']+';.*form-action 'none'/);
   assert.ok(callbackRequest);assert.equal(callbackRequest.method,'GET');assert.equal(callbackRequest.body,null);
   const target=new URL(callbackRequest.url);assert.equal(target.searchParams.get('state'),'browser-test');assert.equal(target.searchParams.has('iss'),false);assert.ok(target.searchParams.get('code'));
   if(retry)assert.deepEqual(requests.filter(r=>r[0]==='hop'||r[0]==='final'),[['hop','GET','/hop'],['final','GET','/done']]);
   assert.deepEqual(cspErrors,[]);
   const token=await fetch(base+'/token',{method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:c.client_id,...(c.client_secret?{client_secret:c.client_secret}:{}),code:target.searchParams.get('code'),redirect_uri:callback,code_verifier:verifier})});
   assert.equal(token.status,200);console.log(name+' browser callback, '+(retry?'multi-hop navigation, ':'')+'and token exchange passed');
   await page.close();
  }
 } finally {if(browser)await browser.close(); if(proc.exitCode===null){proc.kill();await new Promise(r=>proc.once('exit',r));}await Promise.all([new Promise(r=>hopServer.close(r)),new Promise(r=>finalServer.close(r))]);await rm(dir,{recursive:true,force:true});}
});

test('Edge admin UI login, search, save policy, and logout', {timeout:60000}, async()=>{
 const dir=await mkdtemp(join(tmpdir(),'feishu-admin-browser-'));
 const base='http://127.0.0.1:18789',password=randomBytes(32).toString('hex'),adminPassword=randomBytes(32).toString('hex');
 const proc=spawn(process.execPath,['src/server.mjs'],{env:{...process.env,APP_ID:'fake',APP_SECRET:'fake',PUBLIC_BASE_URL:base,MCP_OWNER_PASSWORD:password,ADMIN_PASSWORD:adminPassword,STATE_PATH:join(dir,'oauth.json'),PORT:'18789',HOST:'127.0.0.1',ENABLE_WRITE:'true'},stdio:'ignore'});
 let browser;
 try{
  for(let i=0;i<50;i++){try{if((await fetch(base+'/healthz')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/admin/');await page.locator('#password').fill(adminPassword);await page.locator('#login-form button').click();
  await page.locator('#dashboard').waitFor({state:'visible'});
  assert.equal(await page.locator('#tools tr').count(),108);
  await page.locator('#search').fill('feishu_check_connection');assert.equal(await page.locator('#tools tr').count(),1);
  await page.locator('#tools input').uncheck();await page.locator('#save').click();await page.getByText('策略已保存，即时生效').waitFor();
  assert.match(await page.locator('#tools tr').innerText(),/停用/);
  await page.locator('#logout').click();await page.locator('#login').waitFor({state:'visible'});
  assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();if(proc.exitCode===null){proc.kill();await new Promise(r=>proc.once('exit',r));}await rm(dir,{recursive:true,force:true});}
});

test('Edge authorization cards stay responsive and confirm only the matching grant', {timeout:60000}, async()=>{
 const dir=await mkdtemp(join(tmpdir(),'feishu-admin-layout-'));
 const base='http://127.0.0.1:18790',password=randomBytes(32).toString('hex'),adminPassword=randomBytes(32).toString('hex');
 const proc=spawn(process.execPath,['src/server.mjs'],{env:{...process.env,APP_ID:'fake',APP_SECRET:'fake',PUBLIC_BASE_URL:base,MCP_OWNER_PASSWORD:password,ADMIN_PASSWORD:adminPassword,STATE_PATH:join(dir,'oauth.json'),PORT:'18790',HOST:'127.0.0.1',ENABLE_WRITE:'true'},stdio:'ignore'});
 let browser;
 try{
  for(let i=0;i<50;i++){try{if((await fetch(base+'/healthz')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const cg='a'.repeat(64),gg='b'.repeat(64),cc='11111111-1111-4111-8111-111111111111',gc='22222222-2222-4222-8222-222222222222';
  const scopes=['offline_access','docx:document:readonly','calendar:calendar.event:read','drive:drive:readonly'];
  const clients=[{clientId:cc,platforms:['chatgpt.com'],grantKeys:[cg],accessCount:1,refreshCount:1,pendingCount:0},{clientId:gc,platforms:['oauth-redirect-sandbox.googleusercontent.com','oauth-redirect-test.googleusercontent.com','oauth-redirect.googleusercontent.com'],grantKeys:[gg],accessCount:1,refreshCount:1,pendingCount:0},{clientId:'33333333-3333-4333-8333-333333333333',platforms:['oauth-redirect.googleusercontent.com'],grantKeys:[],accessCount:0,refreshCount:0,pendingCount:0}];
  const identity={name:'测试账号',open_id:'ou_test_identity'};
  const grants=clients.slice(0,2).map((c,i)=>({clientId:c.clientId,grantKey:c.grantKeys[0],identity,scopes,usable:i===0,accessExpires:Date.now()+7200000,refreshExpires:Date.now()+86400000,lastRefreshAt:null}));
  const payload={version:'1.0.1',apiOrigin:'https://open.larksuite.com',uptimeSeconds:60,allowWrite:true,tools:[],groups:[],policy:{revision:0,disabled:[],modules:{}},telemetry:{calls:0,errors:0,events:[]},clients,userOAuth:{enabled:true,redirectUri:'https://mcp.example.com/admin/user/callback',requestedScopes:scopes,grants,pending:{clientId:gc,grantKey:gg,identity,scopes}}};
  const confirmed=[];
  await page.route('**/admin/api/status',r=>r.fulfill({json:payload}));
  await page.route('**/admin/api/user/confirm',r=>{confirmed.push(r.request().postDataJSON());payload.userOAuth.pending=null;grants[1].usable=true;return r.fulfill({json:{ok:true}});});
  await page.goto(base+'/admin/');await page.locator('#dashboard').waitFor({state:'visible'});
  assert.equal(await page.locator('#clients > .auth-list .client-card').count(),2);
  assert.equal(await page.locator('#clients .history').getAttribute('open'),null);
  assert.equal(await page.locator('#clients .history .client-card button').isDisabled(),true);
  assert.equal(await page.locator('.personal-card').count(),2);
  const chat=page.locator('.personal-card').filter({has:page.getByRole('heading',{name:'ChatGPT',exact:true})});
  const gemini=page.locator('.personal-card').filter({has:page.getByRole('heading',{name:'Gemini',exact:true})});
  assert.equal(await chat.getByRole('button',{name:'确认绑定个人身份'}).count(),0);
  assert.equal(await gemini.getByRole('button',{name:'确认绑定个人身份'}).count(),1);
  assert.equal(await gemini.locator('.pending-box').count(),1);
  assert.equal(await gemini.getByRole('button',{name:'重新授权'}).count(),0);
  assert.equal(await chat.getByRole('button',{name:'重新授权'}).count(),1);
  for(const width of [1440,768,390,320]){
   await page.setViewportSize({width,height:900});
   const layout=await page.evaluate(()=>{
    const buttons=[...document.querySelectorAll('.auth-card button')].filter(b=>b.getBoundingClientRect().width>0);
    return {overflow:document.documentElement.scrollWidth>innerWidth+1,buttons:buttons.map(b=>({text:b.textContent,nowrap:getComputedStyle(b).whiteSpace==='nowrap',height:b.getBoundingClientRect().height,fit:b.scrollWidth<=b.clientWidth+1})),gaps:[...document.querySelectorAll('.auth-actions')].filter(x=>x.getBoundingClientRect().width>0).map(x=>parseFloat(getComputedStyle(x).columnGap))};
   });
   assert.equal(layout.overflow,false,'Page overflow at '+width);
   assert.ok(layout.buttons.every(b=>b.nowrap&&b.height>=40&&b.fit),JSON.stringify(layout));
   assert.ok(layout.gaps.every(g=>g>=10),JSON.stringify(layout));
   console.log('Admin responsive layout passed at '+width+'px');
  }
  await page.setViewportSize({width:1440,height:1000});
  page.once('dialog',d=>d.accept());
  await gemini.getByRole('button',{name:'确认绑定个人身份'}).click();
  await page.getByText('个人授权已绑定',{exact:true}).waitFor();
  assert.deepEqual(confirmed,[{grantKey:gg}]);assert.equal(await page.locator('.pending-box').count(),0);
  assert.equal(await gemini.getByRole('button',{name:'重新授权'}).count(),1);
  assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();if(proc.exitCode===null){proc.kill();await new Promise(r=>proc.once('exit',r));}await rm(dir,{recursive:true,force:true});}
});

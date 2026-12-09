import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPolicy,createTelemetry,classify} from '../src/policy.mjs';
import {registerTools} from '../src/tools.mjs';
import {createAdminRouter} from '../src/admin.mjs';
import express from 'express';
const catalog=[];
registerTools({registerTool:(name,opts)=>catalog.push({name,readOnly:opts.annotations.readOnlyHint,destructive:opts.annotations.destructiveHint})},{},true);
test('all 98 tools are classified and policy persists while Docker write ceiling holds',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'mcp-policy-'));
 try{
  const statePath=join(dir,'policy.json');
  assert.equal(catalog.length,98);assert.ok(catalog.every(t=>classify(t.name)!=='other'));
  const p=createPolicy({statePath,catalog,allowWrite:true});
  assert.equal(p.snapshot().tools.filter(t=>t.enabled).length,98);
  p.update({revision:0,disabled:['feishu_check_connection'],modules:{documents:{read:true,write:false}}});
  assert.equal(p.enabled('feishu_check_connection'),false);assert.equal(p.enabled('feishu_create_document'),false);assert.equal(p.enabled('feishu_read_document'),true);
  assert.equal(JSON.parse(await readFile(statePath,'utf8')).revision,1);
  const reopened=createPolicy({statePath,catalog,allowWrite:false});
  assert.equal(reopened.enabled('feishu_check_connection'),false);assert.equal(reopened.enabled('feishu_create_base'),false);
  reopened.update({revision:1,disabled:[],modules:{documents:{read:true,write:true}}});
  assert.equal(reopened.enabled('feishu_create_document'),false);
  assert.throws(()=>reopened.update({revision:1,disabled:[],modules:{}}),/conflict/);
  assert.throws(()=>reopened.update({revision:2,disabled:['unknown'],modules:{}}),/Invalid/);
  assert.throws(()=>reopened.update({revision:2,disabled:[],modules:{documents:{read:true,write:'true'}}}),/Invalid/);
  assert.equal(reopened.snapshot().policy.revision,2);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('live policy filters tool registration and blocks captured handlers after policy change',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'mcp-policy-'));
 try{
  const p=createPolicy({statePath:join(dir,'policy.json'),catalog,allowWrite:true}),telemetry=createTelemetry(2);
  let upstream=0;const tools=new Map();
  registerTools({registerTool:(name,opts,handler)=>tools.set(name,handler)},{token:async()=>{upstream++;return 'secret-token';}},true,{policy:p,telemetry});
  const fn=tools.get('feishu_check_connection');assert.equal((await fn({})).isError,undefined);assert.equal(upstream,1);
  p.update({revision:0,disabled:['feishu_check_connection'],modules:{}});
  assert.equal((await fn({})).isError,true);assert.equal(upstream,1);
  const fresh=new Map();registerTools({registerTool:(name,opts)=>fresh.set(name,opts)},{},true,{policy:p,telemetry});
  assert.equal(fresh.size,97);assert.ok(!fresh.has('feishu_check_connection'));
  const snapshot=telemetry.snapshot();assert.equal(snapshot.calls,2);assert.equal(snapshot.errors,1);assert.equal(snapshot.events[0].category,'blocked');assert.ok(!JSON.stringify(snapshot).includes('secret-token'));
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('admin router rejects cross-origin, uses secure session cookies and never exposes tokens',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'mcp-admin-'));
 const base=new URL('https://admin.example.com'),password='a'.repeat(40),ownerPassword='b'.repeat(40);
 const policy=createPolicy({statePath:join(dir,'policy.json'),catalog,allowWrite:false}),telemetry=createTelemetry(2);
 const clients={list:()=>[{clientId:'client1',platforms:['chatgpt.com'],accessCount:1,refreshCount:1,pendingCount:0}],revoke:id=>({ok:id==='client1'})};
 const config={base,password,ownerPassword,policy,telemetry,clients,api:{token:async()=> 'upstream-secret'},apiOrigin:'https://open.larksuite.com',version:'0.11.0'};
 assert.throws(()=>createAdminRouter({...config,password:ownerPassword}),/independent/);
 const app=express();app.use('/admin',createAdminRouter(config));app.use('/disabled',createAdminRouter({...config,password:''}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const url='http://127.0.0.1:'+server.address().port;
 const post=(path,body,cookie,origin=base.origin)=>fetch(url+'/admin/api/'+path,{method:'POST',headers:{'content-type':'application/json',origin,...(cookie?{cookie}:{})},body:JSON.stringify(body)});
 try{
  assert.equal((await fetch(url+'/disabled/')).status,404);
  assert.equal((await fetch(url+'/admin/api/status')).status,401);
  assert.equal((await post('login',{password},null,'https://evil.example')).status,403);
  assert.equal((await post('login',{password:ownerPassword})).status,403);
  const login=await post('login',{password});assert.equal(login.status,200);
  const set=login.headers.get('set-cookie');assert.match(set,/HttpOnly/i);assert.match(set,/Secure/i);assert.match(set,/SameSite=Strict/i);assert.match(set,/Path=\/admin/i);
  const cookie=set.split(';')[0];
  const status=await (await fetch(url+'/admin/api/status',{headers:{cookie}})).json();assert.equal(status.tools.length,98);assert.equal(status.tools.filter(t=>t.enabled).length,52);assert.ok(!JSON.stringify(status).includes(password));assert.ok(!JSON.stringify(status).includes(ownerPassword));
  assert.equal((await post('policy',{revision:0,disabled:[],modules:{}},cookie,'https://evil.example')).status,403);
  assert.equal((await post('policy',{revision:0,disabled:['feishu_check_connection'],modules:{}},cookie)).status,200);
  assert.equal((await post('policy',{revision:0,disabled:[],modules:{}},cookie)).status,409);
  const checked=await (await post('check',{},cookie)).json();assert.deepEqual(checked,{connected:true,identity:'tenant_access_token'});
  assert.equal((await post('revoke',{clientId:'client1'},cookie)).status,200);
  assert.equal((await post('logout',{},cookie)).status,200);
  assert.equal((await fetch(url+'/admin/api/status',{headers:{cookie}})).status,401);
 }finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
});
test('telemetry stores a bounded recent list and never raw error data',()=>{
 const t=createTelemetry(2);t.record('feishu_check_connection',true,1);t.record('feishu_list_files',false,7,'private-error');t.record('feishu_list_files',false,5,'blocked');
 const r=t.snapshot();assert.equal(r.calls,3);assert.equal(r.errors,2);assert.equal(r.events.length,2);assert.equal(r.byTool.find(x=>x.tool==='feishu_list_files').averageMs,6);assert.ok(!JSON.stringify(r).includes('private-error'));
});

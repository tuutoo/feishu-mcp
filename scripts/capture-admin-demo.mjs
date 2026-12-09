import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {registerTools} from '../src/tools.mjs';
import {userCatalog} from '../src/user-tools.mjs';
import {classify} from '../src/policy.mjs';

// Only static UI assets and deterministic synthetic data are served.
// Do not import production environment variables, state files, or API credentials.
const root=new URL('../',import.meta.url);
const output=fileURLToPath(new URL('docs/assets/',root));
await mkdir(output,{recursive:true});
const assets=new Map([
 ['/admin/', ['src/admin.html','text/html; charset=utf-8']],
 ['/admin/style.css',['src/admin.css','text/css; charset=utf-8']],
 ['/admin/app.js',['src/admin-ui.js','text/javascript; charset=utf-8']],
 ['/logo.svg',['docs/assets/logo.svg','image/svg+xml']]
]);
const buffers=new Map();
for(const [path,[file,type]] of assets)buffers.set(path,{body:await readFile(new URL(file,root)),type});
const pkg=JSON.parse(await readFile(new URL('package.json',root),'utf8'));
const tools=[];
registerTools({registerTool:(name,opts)=>tools.push({name,readOnly:opts.annotations.readOnlyHint,destructive:opts.annotations.destructiveHint})},{},true);
tools.push(...userCatalog(true));
assert.ok(tools.length>0);
for(const t of tools){t.group=classify(t.name);t.enabled=true;}
const scopes=['contact:user.base:readonly','docx:document:readonly','drive:drive:readonly','search:docs:read','calendar:calendar:readonly','calendar:calendar.event:read','wiki:wiki:readonly','task:task:read','task:tasklist:read','offline_access'];
const clients=[
 {clientId:'demo-chatgpt-client',platforms:['chatgpt.com'],grantKeys:['demo-chatgpt-grant'],accessCount:1,refreshCount:1,pendingCount:0},
 {clientId:'demo-gemini-client',platforms:['oauth-redirect.googleusercontent.com'],grantKeys:['demo-gemini-grant'],accessCount:1,refreshCount:1,pendingCount:0},
 {clientId:'demo-inactive-client',platforms:['chatgpt.com'],grantKeys:[],accessCount:0,refreshCount:0,pendingCount:0}
];
const demoDate=Date.parse('2026-01-15T09:30:00+08:00');
const identityA={name:'演示用户 A',open_id:'demo-user-a'};
const identityB={name:'演示用户 B',open_id:'demo-user-b'};
const payload={
 version:pkg.version,apiOrigin:'https://open.feishu.cn',uptimeSeconds:86400,allowWrite:true,tools,
 groups:[...new Set(tools.map(t=>t.group))].sort(),
 policy:{revision:0,disabled:[],modules:{personal:{read:true,write:false},connection:{read:true,write:false},contacts:{read:true,write:false}}},
 telemetry:{calls:128,errors:2,events:[
  {at:new Date(demoDate).toISOString(),tool:'feishu_read_document',ok:true,durationMs:184,category:''},
  {at:new Date(demoDate-120000).toISOString(),tool:'feishu_list_wiki_spaces',ok:true,durationMs:226,category:''},
  {at:new Date(demoDate-240000).toISOString(),tool:'feishu_user_list_calendars',ok:true,durationMs:192,category:''}
 ]},
 clients,
 userOAuth:{enabled:true,redirectUri:'https://mcp.example.com/admin/user/callback',requestedScopes:scopes,grants:[
  {clientId:clients[0].clientId,grantKey:clients[0].grantKeys[0],identity:identityA,scopes,usable:true,accessExpires:demoDate+7200000,refreshExpires:demoDate+30*86400000,lastRefreshAt:demoDate-1800000}
 ],pending:{clientId:clients[1].clientId,grantKey:clients[1].grantKeys[0],identity:identityB,scopes}}
};
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET'){res.writeHead(405);return res.end();}
 if(path==='/admin/api/status'){res.setHeader('Content-Type','application/json; charset=utf-8');return res.end(JSON.stringify(payload));}
 const asset=buffers.get(path);
 if(asset){res.setHeader('Content-Type',asset.type);return res.end(asset.body);}
 res.writeHead(404);res.end();
});
let browser;
try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
 const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:1,locale:'zh-CN',timezoneId:'Asia/Shanghai',colorScheme:'light',serviceWorkers:'block'});
 const denied=[],errors=[];
 await context.route('**/*',route=>{
  if(new URL(route.request().url()).origin!==base){denied.push(route.request().url());return route.abort();}
  return route.continue();
 });
 const page=await context.newPage();
 page.on('pageerror',err=>errors.push(err.message));
 await page.goto(base+'/admin/');
 await page.locator('#dashboard').waitFor({state:'visible'});
 await page.evaluate(()=>document.fonts.ready);
 await page.evaluate(()=>{document.getElementById('subtitle').append(' · 演示数据 / DEMO');});
 assert.equal(await page.locator('#tools tr').count(),tools.length);
 assert.equal(await page.locator('.personal-card').count(),2);
 assert.equal(await page.locator('.personal-card.is-pending').count(),1);
 assert.equal(await page.locator('.personal-card.is-pending h3').innerText(),'Gemini');
 assert.equal(await page.locator('.personal-card.is-pending .confirm-action').count(),1);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 // The overview shows the actual dashboard header, statistics and tool policy.
 const end=await page.locator('#dashboard > .panel').first().evaluate(el=>Math.ceil(el.getBoundingClientRect().bottom+scrollY+16));
 await page.setViewportSize({width:1440,height:end});
 await page.screenshot({path:output+'admin-overview.png',animations:'disabled'});
 // Capture the actual personal authorization panel, including the pending card.
 await page.setViewportSize({width:1440,height:1000});
 await page.locator('#personal-section').screenshot({path:output+'admin-authorization.png',animations:'disabled'});
 // Capture the client section separately, as a compact view of registration cards.
 await page.locator('#client-section').screenshot({path:output+'admin-clients.png',animations:'disabled'});
 assert.deepEqual(errors,[]);
 assert.deepEqual(denied,[]);
 // Check that the standalone logo parses and renders without external resources.
 await page.goto(base+'/logo.svg');
 assert.equal(await page.locator('svg').count(),1);
 assert.equal(await page.locator('parsererror').count(),0);
 console.log(JSON.stringify({screenshots:3,overviewWidth:1440,overviewHeight:end,tools:tools.length,syntheticClients:clients.length,externalRequests:denied.length,pageErrors:errors.length,logo:'SVG parsed'}));
}finally{
 if(browser)await browser.close();
 if(server.listening)await new Promise(resolve=>server.close(resolve));
}

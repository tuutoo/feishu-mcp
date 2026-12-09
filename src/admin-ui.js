'use strict';
const $=id=>document.getElementById(id);
const labels={connection:'连接',documents:'云文档',drive:'云盘',wiki:'知识库',calendar:'日历',tasks:'待办',sheets:'电子表格',base:'多维表格',contacts:'通讯录',messaging:'群聊与消息',files:'文件转换',personal:'个人身份',other:'其他'};
let state,draft;
const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x;};
const notice=(text,ok=false)=>{$('notice').textContent=text;$('notice').className=ok?'good':'bad';};
async function request(path,body){
 const r=await fetch('/admin/api/'+path,{method:body===undefined?'GET':'POST',...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),cache:'no-store'});
 if(r.status===401){$('dashboard').hidden=true;$('login').hidden=false;$('logout').hidden=true;throw Error('请登录管理员账号');}
 const j=await r.json();if(!r.ok)throw Error(j.error||'请求失败');return j;
}
function check(label,value,onChange,disabled=false){const l=el('label'),i=el('input');i.type='checkbox';i.checked=value;i.disabled=disabled;i.addEventListener('change',()=>onChange(i.checked));l.append(i,document.createTextNode(' '+label));return l;}
function active(t){return t.available!==false&&!draft.disabled.includes(t.name)&&(t.readOnly||state.allowWrite)&&draft.modules[t.group]?.[t.readOnly?'read':'write']!==false;}
function renderTools(){
 const q=$('search').value.toLowerCase(),g=$('group').value,body=$('tools');body.replaceChildren();
 for(const t of state.tools.filter(t=>(!g||t.group===g)&&(t.name.toLowerCase().includes(q)||(labels[t.group]||t.group).includes(q)))){
  const tr=el('tr');const td=el('td',t.name);td.append(el('div',labels[t.group]||t.group,'muted'));tr.append(td,el('td',t.readOnly?'只读':'写入'));
  const toggle=el('td');toggle.append(check('',!draft.disabled.includes(t.name),v=>{draft.disabled=draft.disabled.filter(n=>n!==t.name);if(!v)draft.disabled.push(t.name);renderTools();},t.available===false||!t.readOnly&&!state.allowWrite));tr.append(toggle,el('td',active(t)?'启用':'停用',active(t)?'good':'bad'));body.append(tr);
 }
}
function render(){
 const st=$('stats');st.replaceChildren();for(const [label,value] of [['服务版本',state.version],['可用工具',state.tools.filter(t=>t.enabled).length+'/'+state.tools.length],['调用次数',state.telemetry.calls],['失败次数',state.telemetry.errors],['Docker 写入',state.allowWrite?'允许':'禁止']]){const c=el('div',undefined,'stat');c.append(el('span',label),el('b',value));st.append(c);}
 $('subtitle').textContent=state.apiOrigin+' · 运行 '+Math.floor(state.uptimeSeconds/60)+' 分钟';
 const mod=$('modules');mod.replaceChildren();const g=$('group'),old=g.value;g.replaceChildren(new Option('全部模块',''));
 for(const k of state.groups){g.append(new Option(labels[k]||k,k));const c=el('div',undefined,'module');c.append(el('strong',labels[k]||k));for(const [p,l] of [['read','读取'],['write','写入']])c.append(check(l,draft.modules[k]?.[p]!==false,v=>{draft.modules[k]??={read:true,write:true};draft.modules[k][p]=v;renderTools();},p==='write'&&!state.allowWrite));mod.append(c);}
 g.value=old;renderTools();
 renderClients();
 renderPersonal();
 const events=$('events');events.replaceChildren();for(const e of state.telemetry.events){const tr=el('tr');tr.append(el('td',new Date(e.at).toLocaleString()),el('td',e.tool),el('td',e.ok?'成功':e.category==='blocked'?'策略拒绝':'失败',e.ok?'good':'bad'),el('td',e.durationMs+' ms'));events.append(tr);}
}
function platform(c){
 const hosts=c.platforms??[];
 if(hosts.some(h=>h==='chatgpt.com'))return {name:'ChatGPT',mark:'C',cls:'platform-chatgpt'};
 if(hosts.some(h=>/^oauth-redirect(?:-sandbox|-test)?\.googleusercontent\.com$/.test(h)))return {name:'Gemini',mark:'G',cls:'platform-gemini'};
 return {name:'其他客户端',mark:'M',cls:''};
}
function platformHead(c,status,kind){
 const p=platform(c),head=el('div',undefined,'auth-head'),title=el('div',undefined,'auth-title'),text=el('div');
 text.append(el('h3',p.name),el('div','MCP OAuth 客户端','auth-sub'));
 title.append(el('span',p.mark,'platform-mark '+p.cls),text);head.append(title,el('span',status,'status-pill '+kind));return head;
}
function meta(label,value,mono=false){
 const x=el('div',undefined,'meta-field');x.append(el('span',label,'label'),el('span',String(value??'—'),'value'+(mono?' mono':'')));return x;
}
function details(title,body){
 const x=el('details',undefined,'auth-details');x.append(el('summary',title),body);return x;
}
function scopeList(scopes){
 const x=el('div',undefined,'scope-list');for(const s of scopes??[])x.append(el('span',s,'scope-chip'));return x;
}
function timeLabel(value){return Number.isFinite(value)&&value>0?new Date(value).toLocaleString():'—';}
function action(label,cls,fn,disabled=false){
 const b=el('button',label,cls);b.type='button';b.disabled=disabled;
 b.addEventListener('click',async()=>{if(b.disabled)return;b.disabled=true;try{await fn();}catch(e){notice(e.message);}finally{b.disabled=disabled;}});return b;
}
function clientActive(c){return c.accessCount+c.refreshCount>0||c.pendingCount>0;}
function clientCard(c){
 const card=el('article',undefined,'auth-card client-card'),body=el('div'),active=clientActive(c),ops=el('div',undefined,'auth-actions');
 body.append(platformHead(c,c.accessCount+c.refreshCount>0?'有效授权':active?'待处理':'无有效授权',c.accessCount+c.refreshCount>0?'success':active?'warning':''));
 const fields=el('div',undefined,'auth-meta');fields.append(meta('Client ID',c.clientId,true),meta('访问 / 刷新授权',c.accessCount+' / '+c.refreshCount,true));body.append(fields);
 const hosts=el('ul');for(const h of c.platforms??[])hosts.append(el('li',h));body.append(details('回调域名（'+(c.platforms??[]).length+'）',hosts));
 ops.append(action('撤销授权','danger',async()=>{if(!confirm('撤销 '+platform(c).name+' 此客户端的所有授权及待处理授权？该客户端需要重新关联。'))return;await request('revoke',{clientId:c.clientId});await load();notice('授权已撤销',true);},!active));
 card.append(body,ops);return card;
}
function renderClients(){
 const box=$('clients');box.replaceChildren();
 const active=state.clients.filter(clientActive),inactive=state.clients.filter(c=>!clientActive(c));
 $('client-summary').textContent=active.length+' 个活跃客户端 · '+inactive.length+' 条历史记录';
 if(active.length){const list=el('div',undefined,'auth-list');for(const c of active)list.append(clientCard(c));box.append(list);}
 else box.append(el('div','暂无活跃客户端。','empty-state'));
 if(inactive.length){const history=el('details',undefined,'history'),list=el('div',undefined,'auth-list');history.append(el('summary','历史客户端（'+inactive.length+' 条，无有效授权）'));for(const c of inactive)list.append(clientCard(c));history.append(list);box.append(history);}
}
function renderPersonal(){
 const info=$('personal-info'),box=$('personal'),o=state.userOAuth;box.replaceChildren();info.replaceChildren();
 if(!o?.enabled){info.textContent='未启用。设置 ENABLE_USER_OAUTH、USER_OAUTH_SCOPES 和独立管理员密码后重新部署。';return;}
 const config=el('details',undefined,'personal-config');config.append(el('summary','授权配置 · '+o.requestedScopes.length+' 项请求权限'),meta('回调地址',o.redirectUri,true),scopeList(o.requestedScopes));info.append(config);
 const list=el('div',undefined,'auth-list');let count=0;
 for(const c of state.clients)for(const grantKey of c.grantKeys??[]){
  count++;
  const p=o.grants.find(x=>x.clientId===c.clientId&&x.grantKey===grantKey);
  const pending=o.pending?.clientId===c.clientId&&o.pending?.grantKey===grantKey?o.pending:null;
  const status=pending?'待确认':p?(p.usable===false?'需要重新授权':'已绑定'):'未授权',kind=pending?'warning':p?(p.usable===false?'expired':'success'):'';
  const card=el('article',undefined,'auth-card personal-card'+(pending?' is-pending':''));
  card.dataset.clientId=c.clientId;card.dataset.grantKey=grantKey;
  card.append(platformHead(c,status,kind));
  const fields=el('div',undefined,'auth-meta');fields.append(meta('个人账号',p?.identity?.name??'尚未绑定'),meta('授权指纹',grantKey.slice(0,12),true),meta('已授权权限',p?(p.scopes??[]).length+' 项':'—'));
  if(p){fields.append(meta('访问令牌到期',timeLabel(p.accessExpires)),meta('刷新令牌到期',timeLabel(p.refreshExpires)),meta('最近刷新',timeLabel(p.lastRefreshAt)));}
  card.append(fields);
  const technical=el('div');technical.append(meta('Client ID',c.clientId,true));if(p)technical.append(scopeList(p.scopes));card.append(details('授权详情',technical));
  if(pending){
   const banner=el('div',undefined,'pending-box');
   banner.append(el('strong','授权已完成，请确认绑定'),el('p','即将把 '+pending.identity.name+' 的个人只读权限绑定到当前 '+platform(c).name+' 授权。'+(p?'确认后将替换本条原有个人绑定。':'')),meta('待绑定账号标识',pending.identity.open_id,true),scopeList(pending.scopes));
   const ops=el('div',undefined,'auth-actions');
   ops.append(action('确认绑定个人身份','confirm-action',async()=>{if(!confirm('确认将 '+pending.identity.name+' 的个人身份绑定到当前 '+platform(c).name+' 授权？'))return;await request('user/confirm',{grantKey:pending.grantKey});await load();notice('个人授权已绑定',true);}));
   banner.append(ops);card.append(banner);
  }else{
   const ops=el('div',undefined,'auth-actions');
   ops.append(action(p?'重新授权':'授权个人身份','',async()=>{if(!confirm('仅向此 '+platform(c).name+' 授权开放个人只读工具，继续？'))return;const r=await request('user/start',{clientId:c.clientId,grantKey});location.assign(r.url);}));
   if(p)ops.append(action('解除个人绑定','danger',async()=>{if(!confirm('解除此 '+platform(c).name+' 个人身份绑定？不会撤销 MCP 客户端连接。'))return;await request('user/disconnect',{clientId:c.clientId,grantKey});await load();notice('已解除个人绑定',true);}));
   card.append(ops);
  }
  list.append(card);
 }
 if(count)box.append(list);else box.append(el('div','请先连接一个 MCP 客户端，再授权个人身份。','empty-state'));
}

async function load(){state=await request('status');draft=structuredClone(state.policy);$('login').hidden=true;$('dashboard').hidden=false;$('logout').hidden=false;render();}
$('login-form').addEventListener('submit',async e=>{e.preventDefault();try{await request('login',{password:$('password').value});$('password').value='';await load();notice('登录成功',true);}catch(e){$('password').value='';notice(e.message);}});
$('search').addEventListener('input',renderTools);$('group').addEventListener('change',renderTools);
$('save').addEventListener('click',async()=>{try{await request('policy',draft);await load();notice('策略已保存，即时生效',true);}catch(e){notice(e.message);}});
$('refresh').addEventListener('click',async()=>{try{await load();notice('已刷新',true);}catch(e){notice(e.message);}});
$('logout').addEventListener('click',async()=>{try{await request('logout',{});location.reload();}catch(e){notice(e.message);}});
$('check').addEventListener('click',async()=>{try{const r=await request('check',{});$('check-result').textContent=r.connected?'应用凭据验证成功（tenant_access_token）':'连接失败：'+r.error;$('check-result').className=r.connected?'good':'bad';}catch(e){notice(e.message);}});
load().catch(()=>{});

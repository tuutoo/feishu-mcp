import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {registerTools} from '../src/tools.mjs';
import {userCatalog} from '../src/user-tools.mjs';
import {classify} from '../src/policy.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8').replace(/\r\n/g,'\n');
const {version}=JSON.parse(read('package.json'));
const lock=JSON.parse(read('package-lock.json'));
assert.equal(lock.version,version);assert.equal(lock.packages[''].version,version);
assert.ok(read('src/server.mjs').includes("const version='"+version+"'"));
const catalog=[];
registerTools({registerTool:(name,opts)=>catalog.push({name,readOnly:opts.annotations.readOnlyHint})},{},true);
const app=catalog.length,ro=catalog.filter(t=>t.readOnly).length,personal=userCatalog(true);
catalog.push(...personal);
const names=new Set(catalog.map(t=>t.name));assert.equal(names.size,catalog.length);
const groups=new Map();for(const t of catalog){const g=classify(t.name);assert.notEqual(g,'other');groups.set(g,(groups.get(g)??0)+1);}
const labels=[['connection','连接检查','Connection'],['documents','云文档','Documents'],['drive','云盘','Drive'],['wiki','知识库 Wiki','Wiki'],['calendar','日历','Calendar'],['tasks','待办','Tasks'],['sheets','电子表格 Sheets','Sheets'],['base','多维表格 Base','Base'],['contacts','通讯录','Contacts'],['messaging','群聊与消息','Messaging'],['files','文件转换','File conversion'],['personal','个人身份','Personal identity']];
assert.equal(groups.size,labels.length,'Update documented module labels');
const changelog=read('CHANGELOG.md');assert.ok(changelog.includes('## ['+version+']'),'Missing current version changelog');
assert.ok(read('.env.example').includes('IMAGE=ghcr.io/tuutoo/feishu-mcp:'+version),'Update image example');
const refs=[];
for(const [file,zh] of [['README.md',true],['README.en.md',false]]){
 const s=read(file);
 const image='ghcr.io/tuutoo/feishu-mcp:'+version;
 assert.ok(s.includes('badge/version-'+version+'-'),'Update version badge: '+file);
 assert.ok(s.includes('badge/tools-'+catalog.length+'-'),'Update tool count badge: '+file);
 assert.ok(s.includes(zh?('v'+version+' 定义 **'+catalog.length+' 个工具**：'+app+' 个应用身份工具（'+ro+' 只读、'+(app-ro)+' 写入）及 '+personal.length):('v'+version+' defines **'+catalog.length+' tools**: '+app+' application-identity tools ('+ro+' read-only and '+(app-ro)+' write) and '+personal.length)),'Update tool totals: '+file);
 for(const [g,cn,en] of labels)assert.ok(s.includes('| '+(zh?cn:en)+' | '+groups.get(g)+' |'),'Update module count '+g+' in '+file);
 assert.ok(s.includes('docker pull '+image),'Update pull command: '+file);
 assert.ok(s.includes('IMAGE='+image),'Update deployment example: '+file);
 assert.ok(s.includes('feishu_delete_document_blocks'),'Missing deletion guidance: '+file);
 for(const m of s.matchAll(/\bfeishu_(?:user_)?[a-z_]+\b/g))assert.ok(names.has(m[0]),'Unknown documented tool '+m[0]+' in '+file);
 refs.push([...new Set([...s.matchAll(/\bfeishu_(?:user_)?[a-z_]+\b/g)].map(m=>m[0]))].sort());
 for(const m of s.matchAll(/\]\((?!https?:|#)([^)]+)\)/g))assert.ok(existsSync(new URL('../'+m[1],import.meta.url)),'Missing local link '+m[1]);
}
assert.deepEqual(refs[0],refs[1],'Align documented tool names in both READMEs');
console.log('Documentation check passed: '+version+', '+catalog.length+' tools, '+groups.size+' modules, bilingual references, versioned images, changelog and local links.');

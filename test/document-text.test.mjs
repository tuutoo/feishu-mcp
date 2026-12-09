import test from 'node:test';
import assert from 'node:assert/strict';
import {registerTools} from '../src/tools.mjs';
import {registerUserTools} from '../src/user-tools.mjs';
import {documentTextResult} from '../src/document-text.mjs';
import {createTelemetry} from '../src/policy.mjs';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
const sample='标题\nMCP-WIKI-060-20261209\n追加 ✅ 😀\n{"content":"literal text"}';
const node={node_token:'node_a',obj_token:'doc_a',obj_type:'docx',node_type:'origin',space_id:'123',title:'Test'};
const paths=[];
const fake={call:async(path,opts)=>{paths.push(path);if(path==='wiki/v2/spaces/get_node')return {node};if(path==='docx/v1/documents/doc_a/raw_content')return {content:sample};throw Error('Unexpected endpoint '+path);}};
const oauth={linked:()=>true,call:(_client,_grant,path,opts)=>fake.call(path,opts)};
const policy={enabled:()=>true};
test('document payload does not collide with MCP envelope and preserves exact Unicode and whitespace',()=>{
 const x=documentTextResult('doc_a',{content:sample});
 assert.deepEqual(x,{document_id:'doc_a',document_text:sample,character_count:[...sample].length,empty:false});
 assert.ok(!Object.hasOwn(x,'content'));
 assert.deepEqual(documentTextResult('empty',{content:''}),{document_id:'empty',document_text:'',character_count:0,empty:true});
 for(const data of [null,undefined,{}, {content:null},{content:[]},{content:123}])assert.throws(()=>documentTextResult('doc_a',data),/Unexpected document response/);
});
test('real MCP SDK client receives all three document reads using collision-free payload',async()=>{
 const server=new McpServer({name:'test',version:'0.12.1'}),client=new Client({name:'test-client',version:'1.0.0'});
 registerTools(server,fake,true);
 registerUserTools(server,{oauth,clientId:'client',grantKey:'grant',policy,telemetry:createTelemetry()});
 const [ct,st]=InMemoryTransport.createLinkedPair();
 try{
  await server.connect(st);await client.connect(ct);
  const catalog=await client.listTools();assert.equal(catalog.tools.length,109);
  for(const [name,args] of [['feishu_read_document',{document_id:'doc_a'}],['feishu_read_wiki_document',{node_token:'node_a'}],['feishu_user_read_document',{document_id:'doc_a'}]]){
   const result=await client.callTool({name,arguments:args});
   assert.notEqual(result.isError,true);assert.equal(result.content.length,1);assert.equal(result.content[0].type,'text');
   const data=JSON.parse(result.content[0].text);
   assert.ok(!Object.hasOwn(data,'content'));assert.equal(data.document_text,sample);assert.equal(data.document_id,'doc_a');assert.equal(data.character_count,[...sample].length);
   if(name.includes('wiki'))assert.deepEqual(data.node,node);
  }
  assert.equal(paths.filter(x=>x.endsWith('/raw_content')).length,3);
 }finally{await client.close();await server.close();}
});
test('malformed document result is explicit tool error, genuinely empty text is successful',async()=>{
 const handlers=new Map(),server={registerTool:(name,opts,handler)=>handlers.set(name,handler)};
 const telemetry=createTelemetry();let data={};
 registerTools(server,{call:async()=>data},true,{telemetry});
 const f=handlers.get('feishu_read_document');
 const bad=await f({document_id:'doc_a'});assert.equal(bad.isError,true);assert.match(bad.content[0].text,/Unexpected document response/);
 data={content:''};
 const good=await f({document_id:'doc_a'});assert.equal(good.isError,undefined);assert.equal(JSON.parse(good.content[0].text).empty,true);
 data={content:'x'.repeat(500001)};
 const big=await f({document_id:'doc_a'});assert.equal(big.isError,true);assert.match(big.content[0].text,/too large/);
 assert.equal(telemetry.snapshot().errors,2);
});

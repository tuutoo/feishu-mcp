import test from 'node:test';
import assert from 'node:assert/strict';
import {createWikiOperations} from '../src/wiki.mjs';
import {registerTools} from '../src/tools.mjs';

const node=(token,extra={})=>({space_id:'123',node_token:token,obj_token:'doc_'+token,obj_type:'docx',node_type:'origin',title:token,has_child:false,...extra});
test('Wiki list, metadata and pagination use correct endpoint and node token',async()=>{
 const calls=[];
 const wiki=createWikiOperations({call:async(path,opts)=>{calls.push({path,opts});return {node:node('n')};}});
 await wiki.listSpaces({page_size:30,page_token:'p'});
 await wiki.getSpace({space_id:'123'});
 await wiki.listNodes({space_id:'123',parent_node_token:'n',page_size:10,page_token:'next'});
 assert.equal((await wiki.getNode({node_token:'n'})).obj_token,'doc_n');
 await wiki.task({task_id:'task-123'});
 assert.deepEqual(calls.map(c=>c.path),['wiki/v2/spaces','wiki/v2/spaces/123','wiki/v2/spaces/123/nodes','wiki/v2/spaces/get_node','wiki/v2/tasks/task-123']);
 assert.equal(calls[2].opts.query.parent_node_token,'n');
 assert.deepEqual(calls[3].opts.query,{token:'n',obj_type:'wiki'});
 assert.equal(calls[4].opts.query.task_type,'move');
});
test('tree follows pages and children, normalizes title search, does not expand shortcuts',async()=>{
 const calls=[];
 const wiki=createWikiOperations({call:async(path,{query:q})=>{
  calls.push(q);
  if(!q.parent_node_token&&!q.page_token)return {items:[node('a',{title:'Ａlpha',has_child:true}),node('shortcut',{title:'Alpha alias',node_type:'shortcut',has_child:true})],has_more:true,page_token:'next'};
  if(!q.parent_node_token)return {items:[node('b',{title:'Beta'})]};
  if(q.parent_node_token==='a')return {items:[node('c',{title:'alpha child',parent_node_token:'a'}),node('a',{has_child:true})]};
  throw Error('Unexpected traversal');
 }});
 const r=await wiki.tree({space_id:'123',query:'alpha'});
 assert.deepEqual(r.items.map(n=>n.node_token),['a','shortcut','c']);
 assert.equal(r.items[2].depth,1);assert.equal(r.items[2].parent_node_token,'a');
 assert.equal(r.complete,true);assert.equal(calls.length,3);assert.equal(r.nodes_scanned,4);
});
test('tree discloses depth, page, result, pagination and inaccessible subtree limits',async()=>{
 const api={call:async(path,{query:q})=>{if(q.parent_node_token)throw Error('denied');return {items:[node('a',{has_child:true}),node('b')]};}};
 const wiki=createWikiOperations(api);
 for(const [args,reason] of [[{max_depth:0},'depth_limit'],[{limit:1},'result_limit'],[{max_pages:1},'page_budget'],[{},'some_nodes_unavailable']]){
  const r=await wiki.tree({space_id:'123',...args});
  assert.equal(r.complete,false);assert.equal(r.stop_reason,reason);
 }
 await assert.rejects(wiki.tree({space_id:'123',parent_node_token:'a'}),/denied/);
 await assert.rejects(wiki.tree({space_id:'123',query:' '}),/non-empty/);
 const cycle=createWikiOperations({call:async()=>({items:[],has_more:true,page_token:'same'})});
 const r=await cycle.tree({space_id:'123'});
 assert.equal(r.complete,false);assert.equal(r.pages_scanned,2);assert.equal(r.skipped[0].reason,'pagination_cycle_or_missing');
});
test('Wiki creation preflights Markdown and uses underlying document token and revision',async()=>{
 const calls=[];
 const api={call:async(path,opts)=>{calls.push({path,opts});if(path.endsWith('/get_node'))return {node:node(opts.query.token)};if(path.endsWith('/nodes'))return {node:node('new')};throw Error('Unexpected path');}};
 const docs={convert:async markdown=>{calls.push({convert:markdown});return {children_id:['x'],descendants:[]};},info:async id=>{assert.equal(id,'doc_new');return {document:{revision_id:1}};},insert:async(id,converted,rev)=>{assert.equal(id,'doc_new');assert.equal(rev,1);return {document_id:id,inserted_blocks:1};}};
 const wiki=createWikiOperations(api,docs);
 const r=await wiki.createMarkdown({space_id:'123',parent_node_token:'parent',title:'Hello',markdown:'# Hello'});
 assert.equal(calls[0].convert,'# Hello');
 assert.deepEqual(calls[2].opts.body,{obj_type:'docx',node_type:'origin',title:'Hello',parent_node_token:'parent'});
 assert.equal(r.node.node_token,'new');assert.equal(r.document_id,'doc_new');
 await assert.rejects(wiki.createNode({space_id:'456',parent_node_token:'parent',title:'Wrong'}),/does not belong/);
 const broken=createWikiOperations(api,{...docs,convert:async()=>{throw Error('conversion failed');}});
 calls.length=0;await assert.rejects(broken.createMarkdown({space_id:'123',title:'bad',markdown:'bad'}),/conversion failed/);assert.equal(calls.length,0);
 const partial=createWikiOperations(api,{...docs,insert:async()=>{throw Error('denied');}});
 await assert.rejects(partial.createMarkdown({space_id:'123',title:'partial',markdown:'test'}),/Wiki node new \(document doc_new\) created/);
});
test('Wiki content reads and appends target the Docx object, not node; refuses shortcut and other types',async()=>{
 let current=node('n');const calls=[];
 const api={call:async(path,opts)=>{calls.push(path);return path.endsWith('get_node')?{node:current}:{content:'body'};}};
 const wiki=createWikiOperations(api,{append:async args=>{assert.deepEqual(args,{document_id:'doc_n',markdown:'extra'});return {inserted_blocks:1};}});
 assert.equal((await wiki.read({node_token:'n'})).content,'body');
 assert.equal(calls[1],'docx/v1/documents/doc_n/raw_content');
 assert.equal((await wiki.append({node_token:'n',markdown:'extra'})).inserted_blocks,1);
 current=node('n',{node_type:'shortcut'});await assert.rejects(wiki.read({node_token:'n'}),/original node/);
 current=node('n',{obj_type:'bitable'});await assert.rejects(wiki.append({node_token:'n',markdown:'x'}),/not a modern Docx/);
});
test('Wiki move, rename and archive validate destinations, expose async state, never request approval',async()=>{
 const calls=[];
 const api={call:async(path,opts)=>{calls.push({path,opts});if(path.endsWith('get_node'))return {node:node(opts.query.token,{space_id:opts.query.token==='dest'?'456':'123',title:'Old'})};if(path.endsWith('move_docs_to_wiki'))return {task_id:'task-1'};return {ok:true};}};
 const wiki=createWikiOperations(api);
 await wiki.move({space_id:'123',node_token:'src',target_space_id:'456',target_parent_token:'dest'});
 assert.deepEqual(calls.at(-1).opts.body,{target_space_id:'456',target_parent_token:'dest'});
 await assert.rejects(wiki.move({space_id:'123',node_token:'src',target_space_id:'123',target_parent_token:'src'}),/itself/);
 await assert.rejects(wiki.move({space_id:'456',node_token:'src',target_space_id:'456'}),/Source node/);
 await assert.rejects(wiki.move({space_id:'123',node_token:'src',target_space_id:'123',target_parent_token:'dest'}),/Parent node/);
 await wiki.rename({space_id:'123',node_token:'src',expected_title:'Old',title:'New'});
 assert.deepEqual(calls.at(-1).opts.body,{title:'New'});
 await assert.rejects(wiki.rename({space_id:'123',node_token:'src',expected_title:'changed',title:'New'}),/changed/);
 const r=await wiki.archive({space_id:'456',parent_node_token:'dest',obj_type:'docx',obj_token:'doc'});
 assert.equal(r.status,'submitted');assert.deepEqual(calls.at(-1).opts.body,{obj_type:'docx',obj_token:'doc',apply:false,parent_wiki_token:'dest'});
});
test('Wiki registration gates mutations and labels moves and rename destructive',()=>{
 for(const write of [false,true]){
  const tools=new Map();registerTools({registerTool:(name,opts)=>tools.set(name,opts)},{},write);
  assert.equal(tools.size,write?97:52);
  assert.ok(tools.has('feishu_get_wiki_tree'));assert.ok(tools.has('feishu_read_wiki_document'));
  for(const key of ['feishu_create_wiki_node','feishu_create_wiki_document_markdown','feishu_append_wiki_document_markdown','feishu_move_wiki_node','feishu_rename_wiki_node','feishu_archive_document_to_wiki'])assert.equal(tools.has(key),write);
  if(write)for(const key of ['feishu_move_wiki_node','feishu_rename_wiki_node','feishu_archive_document_to_wiki'])assert.equal(tools.get(key).annotations.destructiveHint,true);
  assert.ok(!tools.has('feishu_create_wiki_space'));
 }
});

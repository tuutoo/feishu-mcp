import test from 'node:test';
import assert from 'node:assert/strict';
import {createDriveOperations} from '../src/drive.mjs';
import {registerTools} from '../src/tools.mjs';
const f=(token,name,type='docx')=>({token,name,type,url:'https://example.larksuite.com/docx/'+token});
test('title search traverses pagination and folders, filters types, avoids shortcut/cycle',async()=>{
 const requests=[];
 const api={call:async(path,{query})=>{
  requests.push(query);
  if(!query.folder_token)return {files:[f('a','Ａlpha'),f('dir','Folder','folder'),f('link','Alpha','shortcut')]};
  if(query.folder_token==='dir'&&!query.page_token)return {files:[f('b','alpha beta'),f('dir','Cycle','folder')],has_more:true,next_page_token:'next'};
  return {files:[f('c','ALPHA'),f('d','Other')]};
 }};
 const r=await createDriveOperations(api).search({query:'alpha',types:['docx']});
 assert.deepEqual(r.items.map(x=>x.token),['a','b','c']);
 assert.equal(r.complete,true);assert.equal(requests.length,3);
 assert.equal(r.search_mode,'app_accessible_title_contains');
});
test('search reports depth, result, page and inaccessible-folder limits',async()=>{
 const api={call:async(path,{query})=>{if(query.folder_token)throw Error('forbidden');return {files:[f('d','dir','folder'),f('one','match'),f('two','match')]};}};
 const d=createDriveOperations(api);
 for(const [args,reason] of [[{max_depth:0},'depth_limit'],[{limit:1},'result_limit'],[{max_pages:1},'page_budget'],[{},'some_folders_unavailable']]){
  const r=await d.search({query:'match',...args});
  assert.equal(r.complete,false);assert.equal(r.stop_reason,reason);
 }
 assert.equal((await d.search({query:'match',recursive:false})).complete,true);
 await assert.rejects(d.search({query:'match',folder_token:'bad'}),/forbidden/);
 await assert.rejects(d.search({query:'   '}),/non-empty/);
});
test('search detects repeated page token',async()=>{
 const d=createDriveOperations({call:async()=>({files:[],has_more:true,next_page_token:'same'})});
 const r=await d.search({query:'x',folder_token:'d'});
 assert.equal(r.complete,false);assert.equal(r.pages_scanned,2);assert.equal(r.skipped_folders[0].reason,'pagination_cycle');
});
test('Drive operations use expected paths and query/body fields, reject invalid input',async()=>{
 const calls=[];
 const d=createDriveOperations({call:async(path,opts)=>{calls.push({path,opts});return path.endsWith('/move')?{task_id:'42'}:{token:'folder'};}});
 await d.root();await d.list({folder_token:'parent',page_size:10,direction:'ASC',order_by:'CreatedTime'});
 await d.createFolder({name:'New'});
 await d.copyFile({file_token:'src',type:'docx',folder_token:'dest',name:'Copy'});
 const moved=await d.moveFile({file_token:'src',type:'folder',folder_token:'dest'});
 assert.equal(moved.status,'submitted');await d.taskStatus({task_id:'42'});
 assert.deepEqual(calls.map(x=>x.path),['drive/explorer/v2/root_folder/meta','drive/v1/files','drive/v1/files/create_folder','drive/v1/files/src/copy','drive/v1/files/src/move','drive/v1/files/task_check']);
 assert.deepEqual(calls[2].opts.body,{name:'New',folder_token:''});
 assert.deepEqual(calls[3].opts.body,{type:'docx',folder_token:'dest',name:'Copy'});
 assert.equal(calls[5].opts.query.task_id,'42');
 await assert.rejects(d.createFolder({name:'中'.repeat(86)}),/256/);
 await assert.rejects(d.moveFile({file_token:'same',type:'folder',folder_token:'same'}),/itself/);
 await assert.rejects(d.copyFile({file_token:'src',type:'folder',folder_token:'dest',name:'Copy'}),/non-folder/);
 await assert.rejects(d.list({page_token:'next'}),/Root listing/);
 assert.equal(calls.length,6);
});
test('Drive write tools require ENABLE_WRITE and move marked destructive',()=>{
 for(const write of [false,true]){
  const tools=new Map();registerTools({registerTool:(name,opts)=>tools.set(name,opts)},{},write);
  assert.equal(tools.size,write?99:52);
  for(const name of ['feishu_create_folder','feishu_copy_file','feishu_move_file'])assert.equal(tools.has(name),write);
  assert.ok(tools.has('feishu_search_files'));assert.ok(![...tools.keys()].some(name=>name.includes('delete')&&name!=='feishu_delete_document_blocks'));
  if(write)assert.equal(tools.get('feishu_move_file').annotations.destructiveHint,true);
 }
});

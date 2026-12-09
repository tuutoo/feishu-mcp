import test from 'node:test';
import assert from 'node:assert/strict';
import {createBaseOperations} from '../src/base.mjs';
import {registerTools} from '../src/tools.mjs';
const ids={app_token:'app',table_id:'tbl'};
function mock(){const calls=[];return {calls,ops:createBaseOperations({call:async(path,opts)=>{calls.push({path,opts});return {ok:true};}})};}
test('Base metadata, table and field creation use official request structure',async()=>{
 const {calls,ops}=mock();
 await ops.createBase({name:'Test',folder_token:'folder',time_zone:'Asia/Shanghai'});
 await ops.getBase({app_token:'app'});
 await ops.createTable({app_token:'app',name:'Tasks',default_view_name:'Grid',fields:[{field_name:'Title',type:1},{field_name:'Status',type:3,property:{options:[{name:'Todo'}]}}]});
 await ops.createField({...ids,field_name:'Amount',type:2,property:{formatter:'0.00'}});
 await ops.listViews({...ids,page_size:10,page_token:'next'});
 assert.deepEqual(calls.map(c=>c.path),['bitable/v1/apps','bitable/v1/apps/app','bitable/v1/apps/app/tables','bitable/v1/apps/app/tables/tbl/fields','bitable/v1/apps/app/tables/tbl/views']);
 assert.deepEqual(calls[0].opts.body,{name:'Test',folder_token:'folder',time_zone:'Asia/Shanghai'});
 assert.equal(calls[2].opts.body.table.fields[1].property.options[0].name,'Todo');
 assert.equal(calls[3].opts.body.type,2);assert.equal(calls[4].opts.query.page_token,'next');
 await assert.rejects(ops.createTable({app_token:'app',name:'x',fields:[{field_name:'A',type:1},{field_name:'A',type:2}]}),/Duplicate/);
});
test('batch create update and get preserve explicit IDs, field values and null',async()=>{
 const {calls,ops}=mock();
 await ops.batchCreate({...ids,records:[{fields:{Name:'A',Amount:42,Done:false}}],user_id_type:'open_id'});
 await ops.batchUpdate({...ids,records:[{record_id:'rec1',fields:{Amount:null,Done:true}}]});
 await ops.batchGet({...ids,record_ids:['rec1','rec2'],with_shared_url:true});
 assert.deepEqual(calls.map(c=>c.path.split('/').at(-1)),['batch_create','batch_update','batch_get']);
 assert.deepEqual(calls[0].opts.body,{records:[{fields:{Name:'A',Amount:42,Done:false}}]});
 assert.deepEqual(calls[1].opts.body,{records:[{record_id:'rec1',fields:{Amount:null,Done:true}}]});
 assert.deepEqual(calls[2].opts.body,{record_ids:['rec1','rec2'],with_shared_url:true});
 assert.equal(calls[0].opts.query.user_id_type,'open_id');
});
test('batch operations reject duplicates, empty records, oversized requests before any network call',async()=>{
 const {calls,ops}=mock();
 await assert.rejects(ops.batchUpdate({...ids,records:[{record_id:'r',fields:{X:1}},{record_id:'r',fields:{X:2}}]}),/Duplicate/);
 await assert.rejects(ops.batchGet({...ids,record_ids:['r','r']}),/Duplicate/);
 await assert.rejects(ops.batchCreate({...ids,records:[]}),/1-100/);
 await assert.rejects(ops.batchCreate({...ids,records:Array.from({length:101},()=>({fields:{X:1}}))}),/1-100/);
 await assert.rejects(ops.batchCreate({...ids,records:[{fields:{}}]}),/named fields/);
 await assert.rejects(ops.batchCreate({...ids,records:[{fields:{X:'a'.repeat(200001)}}]}),/200 KB/);
 await assert.rejects(ops.batchCreate({...ids,records:Array.from({length:6},()=>({fields:{X:'a'.repeat(100000)}}))}),/500 KB/);
 assert.equal(calls.length,0);
});
test('batch mutation errors advise inspection and never retry automatically',async()=>{
 let count=0;
 const ops=createBaseOperations({call:async()=>{count++;throw Error('timeout');}});
 await assert.rejects(ops.batchCreate({...ids,records:[{fields:{X:1}}]}),/avoid duplicates/);
 await assert.rejects(ops.batchUpdate({...ids,records:[{record_id:'r',fields:{X:1}}]}),/Read affected record IDs/);
 assert.equal(count,2);
});
test('search sends pagination in query and filter sort field selection in body',async()=>{
 const {calls,ops}=mock();
 const filter={conjunction:'and',conditions:[{field_name:'Done',operator:'is',value:['true']}]};
 await ops.search({...ids,page_size:10,page_token:'p',view_id:'v',field_names:['Title'],sort:[{field_name:'Title',desc:false}],filter,automatic_fields:false});
 assert.equal(calls[0].opts.query.page_token,'p');
 assert.deepEqual(calls[0].opts.body,{filter,view_id:'v',field_names:['Title'],sort:[{field_name:'Title',desc:false}],automatic_fields:false});
 await ops.search(ids);assert.deepEqual(calls[1].opts.body,{});
});
test('Base tool registration is write-gated and batch update destructive',()=>{
 for(const write of [false,true]){
  const tools=new Map();registerTools({registerTool:(name,opts)=>tools.set(name,opts)},{},write);
  assert.equal(tools.size,write?99:52);
  assert.ok(tools.has('feishu_batch_get_records'));assert.ok(tools.has('feishu_list_base_views'));
  assert.equal(tools.has('feishu_create_base'),write);assert.equal(tools.has('feishu_batch_update_records'),write);
  if(write)assert.equal(tools.get('feishu_batch_update_records').annotations.destructiveHint,true);
  assert.ok(![...tools.keys()].some(n=>n.includes('delete')&&n!=='feishu_delete_document_blocks'));
 }
});

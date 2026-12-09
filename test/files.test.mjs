import test from 'node:test';
import assert from 'node:assert/strict';
import {createFileOperations,decodeFile,MAX_UPLOAD,MAX_DOWNLOAD} from '../src/files.mjs';
import {createFeishu} from '../src/feishu.mjs';
import {registerTools} from '../src/tools.mjs';
const base64=Buffer.from('test bytes').toString('base64');
function mock(response={file_token:'file1',ticket:'ticket1'}){
 const calls=[];return {calls,ops:createFileOperations({call:async(path,opts)=>{calls.push({path,opts});return response;},download:async(path,opts)=>{calls.push({path,opts});return {base64};}})};
}
test('base64 validation and ordinary upload preserve bytes and explicit folder',async()=>{
 const {calls,ops}=mock();
 const r=await ops.upload({file_name:'test.txt',base64,folder_token:'folder'});
 assert.equal(r.size,10);assert.equal(r.sha256.length,64);
 const f=calls[0].opts.form;
 assert.equal(f.get('parent_type'),'explorer');assert.equal(f.get('parent_node'),'folder');
 assert.equal(await f.get('file').text(),'test bytes');
 for(const bad of ['','data:text/plain;base64,'+base64,'eA','eB==','%%%%','A'.repeat(4*Math.ceil(MAX_UPLOAD/3)+4)])assert.throws(()=>decodeFile(bad));
 await assert.rejects(ops.upload({file_name:'../test.txt',base64,folder_token:'folder'}),/plain filename/);
});
test('Office import media upload and task parameters, format validation',async()=>{
 const {calls,ops}=mock();
 const r=await ops.importFile({file_name:'test.docx',base64,type:'docx',folder_token:'folder',target_name:'Test'});
 assert.equal(r.source_file_token,'file1');
 const f=calls[0].opts.form;
 assert.equal(f.get('parent_type'),'ccm_import_open');assert.deepEqual(JSON.parse(f.get('extra')),{obj_type:'docx',file_extension:'docx'});
 assert.deepEqual(calls[1].opts.body,{file_token:'file1',file_extension:'docx',type:'docx',point:{mount_type:1,mount_key:'folder'},file_name:'Test'});
 await assert.rejects(ops.importFile({file_name:'test.xlsx',base64,type:'docx'}),/Unsupported/);
 await assert.rejects(ops.importFile({file_name:'test.exe',base64,type:'docx'}),/Unsupported/);
 assert.equal(calls.length,2);
});
test('export validation and task status require output tokens',async()=>{
 const {calls,ops}=mock({result:{job_status:0,token:'doc1',file_token:'file1'}});
 await ops.createExport({token:'sheet1',type:'sheet',file_extension:'csv',sub_id:'tab'});
 assert.deepEqual(calls[0].opts.body,{token:'sheet1',type:'sheet',file_extension:'csv',sub_id:'tab'});
 await assert.rejects(ops.createExport({token:'sheet1',type:'sheet',file_extension:'csv'}),/sub_id/);
 await assert.rejects(ops.createExport({token:'sheet1',type:'sheet',file_extension:'pdf'}),/Unsupported/);
 assert.equal((await ops.importStatus({ticket:'ticket1'})).ready,true);
 assert.equal((await ops.exportStatus({ticket:'ticket1',token:'doc1'})).ready,true);
 assert.equal(calls[2].opts.query.token,'doc1');
 assert.equal((await mock({result:{job_status:0}}).ops.importStatus({ticket:'ticket1'})).ready,false);
});
test('download path, range and byte bounds',async()=>{
 const {calls,ops}=mock();
 await ops.download({file_token:'file1',offset:0,length:5});
 assert.deepEqual(calls[0],{path:'drive/v1/files/file1/download',opts:{maxBytes:MAX_DOWNLOAD,offset:0,length:5}});
 await ops.downloadExport({file_token:'file1'});
 assert.equal(calls[1].path,'drive/v1/export_tasks/file/file1/download');
 await assert.rejects(ops.download({file_token:'../etc'}),/Invalid/);
 await assert.rejects(ops.download({file_token:'file1',offset:0}),/both/);
 await assert.rejects(ops.download({file_token:'file1',offset:0,length:MAX_DOWNLOAD+1}),/Invalid/);
});
function client(response){
 const calls=[];const api=createFeishu('app','secret',async(url,opts)=>{
  calls.push({url:String(url),opts});
  if(String(url).includes('tenant_access_token'))return Response.json({code:0,tenant_access_token:'token',expire:7200});
  return response();
 });
 return {api,calls};
}
test('binary downloads authenticate and verify byte ranges',async()=>{
 const {api,calls}=client(()=>new Response(Buffer.from('abc'),{status:206,headers:{'content-range':'bytes 2-4/10','content-type':'application/octet-stream'}}));
 const r=await api.download('drive/v1/files/file1/download',{offset:2,length:3});
 assert.equal(r.base64,'YWJj');assert.equal(r.next_offset,5);assert.equal(r.total_size,10);assert.equal(r.complete,false);
 assert.equal(calls[1].opts.headers.Range,'bytes=2-4');assert.equal(calls[1].opts.redirect,'error');
 await assert.rejects(api.download('https://example.com/'),/Unsupported/);
});
test('binary download rejects ignored ranges, oversized streams and API errors',async()=>{
 await assert.rejects(client(()=>new Response('abc')).api.download('drive/v1/files/file1/download',{offset:0,length:2}),/honor/);
 await assert.rejects(client(()=>new Response('abc')).api.download('drive/v1/files/file1/download',{maxBytes:2}),/exceeds/);
 await assert.rejects(client(()=>new Response('ab',{status:206,headers:{'content-range':'bytes 0-2/4'}})).api.download('drive/v1/files/file1/download',{offset:0,length:3}),/Incomplete/);
 await assert.rejects(client(()=>Response.json({code:99991672,msg:'denied'})).api.download('drive/v1/files/file1/download'),/99991672/);
 const json=await client(()=>new Response('{"code":1,"msg":"file"}',{headers:{'content-type':'application/json','content-disposition':'attachment; filename="test.json"'}})).api.download('drive/v1/files/file1/download');
 assert.equal(json.complete,true);
});
test('file tools respect write gate and preserve all existing tools',()=>{
 for(const write of [false,true]){
  const tools=new Map();registerTools({registerTool:(name,opts)=>tools.set(name,opts)},{},write);
  assert.equal(tools.size,write?99:52);
  assert.ok(tools.has('feishu_download_file'));assert.ok(tools.has('feishu_get_export_status'));
  for(const n of ['feishu_upload_file','feishu_import_file','feishu_create_import_task','feishu_create_export_task'])assert.equal(tools.has(n),write);
 }
});

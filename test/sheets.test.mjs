import test from 'node:test';
import assert from 'node:assert/strict';
import {createSheetsOperations,parseRange} from '../src/sheets.mjs';
import {registerTools} from '../src/tools.mjs';
const spreadsheet_token='book';
const ids={spreadsheet_token,sheet_id:'tab'};
function mock(response={}){
 const calls=[];const ops=createSheetsOperations({call:async(path,opts)=>{calls.push({path,opts});return response;}});
 return {calls,ops};
}
test('bounded A1 ranges reject whole rows, columns, reversed or oversized ranges',()=>{
 assert.deepEqual(parseRange('tab!AA2:AB3'),{sheet:'tab',a:27,b:28,r:2,e:3,rows:2,cols:2,cells:4});
 assert.equal(parseRange('tab!A1').cells,1);
 for(const r of ['tab!A:A','tab!1:10','tab!A1:B','tab!a1','tab!B2:A1','tab!A0','tab!A1:CV101','tab!A1:A5001','tab!ZZZ1','../tab!A1','tab!A1:B1,tab!C1'])assert.throws(()=>parseRange(r));
});
test('workbook and worksheet management uses native API properties',async()=>{
 const {calls,ops}=mock({sheet:{title:'Old'}});
 await ops.create({title:'Workbook',folder_token:'folder'});
 await ops.info(ids);await ops.list(ids);await ops.get(ids);
 await ops.add({...ids,title:'Tab',index:1});
 await ops.copy({...ids,title:'Copy'});
 await ops.rename({...ids,expected_title:'Old',title:'New'});
 assert.deepEqual(calls.map(c=>c.path),['sheets/v3/spreadsheets','sheets/v3/spreadsheets/book','sheets/v3/spreadsheets/book/sheets/query','sheets/v3/spreadsheets/book/sheets/tab','sheets/v2/spreadsheets/book/sheets_batch_update','sheets/v2/spreadsheets/book/sheets_batch_update','sheets/v3/spreadsheets/book/sheets/tab','sheets/v2/spreadsheets/book/sheets_batch_update']);
 assert.deepEqual(calls[4].opts.body,{requests:[{addSheet:{properties:{title:'Tab',index:1}}}]});
 assert.deepEqual(calls[5].opts.body,{requests:[{copySheet:{source:{sheetId:'tab'},destination:{title:'Copy'}}}]});
 assert.deepEqual(calls[7].opts.body,{requests:[{updateSheet:{properties:{sheetId:'tab',title:'New'}}}]});
 await assert.rejects(ops.rename({...ids,expected_title:'Wrong',title:'New'}),/changed/);
 await assert.rejects(ops.add({...ids,title:'Bad/Title'}),/Invalid/);
});
test('range read and batch read pass native render parameters',async()=>{
 const {calls,ops}=mock();
 await ops.read({spreadsheet_token,range:'tab!A1:B3',value_render_option:'Formula'});
 await ops.batchRead({spreadsheet_token,ranges:['tab!A1:B3','other!A1'],value_render_option:'UnformattedValue',date_time_render_option:'FormattedString'});
 assert.equal(calls[0].path,'sheets/v2/spreadsheets/book/values/'+encodeURIComponent('tab!A1:B3'));
 assert.equal(calls[0].opts.query.valueRenderOption,'Formula');
 assert.equal(calls[1].opts.query.ranges,'tab!A1:B3,other!A1:A1');
 assert.equal(calls[1].opts.query.dateTimeRenderOption,'FormattedString');
 await assert.rejects(ops.batchRead({spreadsheet_token,ranges:['tab!A1:CV100','other!A1']}),/10000/);
});
test('range writes require exact rectangular dimensions and safe typed cells',async()=>{
 const {calls,ops}=mock();
 const values=[['Name',100],[null,{type:'formula',text:'=SUM(B1:B1)'}]];
 await ops.write({spreadsheet_token,range:'tab!A1:B2',values});
 assert.deepEqual(calls[0].opts.body,{valueRange:{range:'tab!A1:B2',values}});
 assert.equal(calls[0].opts.method,'PUT');
 for(const v of [[[1]],[[1,2],[3]],[[1,2],[3,{type:'mention',notify:true}]],[[1,2],[3,Infinity]]])await assert.rejects(ops.write({spreadsheet_token,range:'tab!A1:B2',values:v}));
 assert.equal(calls.length,1);
});
test('batch writes reject overlaps and payload excess, append inserts rows',async()=>{
 const {calls,ops}=mock();
 await ops.batchWrite({spreadsheet_token,ranges:[{range:'tab!A1',values:[[1]]},{range:'other!A1',values:[[2]]}]});
 assert.equal(calls[0].opts.body.valueRanges.length,2);
 await assert.rejects(ops.batchWrite({spreadsheet_token,ranges:[{range:'tab!A1:B1',values:[[1,2]]},{range:'tab!B1',values:[[3]]}]}),/Overlapping/);
 await assert.rejects(ops.write({spreadsheet_token,range:'tab!A1:A15',values:Array.from({length:15},()=>['a'.repeat(40000)])}),/500 KB/);
 await ops.append({spreadsheet_token,range:'tab!A1:B10',values:[['New',1]]});
 assert.equal(calls[1].opts.query.insertDataOption,'INSERT_ROWS');
 await assert.rejects(ops.append({spreadsheet_token,range:'tab!A1:B10',values:[[1]]}),/width/);
 const broken=createSheetsOperations({call:async()=>{throw Error('timeout');}});
 await assert.rejects(broken.append({spreadsheet_token,range:'tab!A1',values:[[1]]}),/avoid duplicate rows/);
});
test('writes serialize per workbook and failure does not poison queue',async()=>{
 const trace=[];let release;
 const wait=new Promise(r=>release=r);
 const ops=createSheetsOperations({call:async(path,opts)=>{const x=opts.body.valueRange.values[0][0];trace.push('start'+x);if(x===1){await wait;throw Error('fail');}trace.push('end'+x);return {};}});
 const first=ops.write({spreadsheet_token,range:'tab!A1',values:[[1]]}).catch(()=>{});
 const second=ops.write({spreadsheet_token,range:'tab!A1',values:[[2]]});
 await new Promise(r=>setImmediate(r));assert.deepEqual(trace,['start1']);release();
 await Promise.all([first,second]);assert.deepEqual(trace,['start1','start2','end2']);
});
test('Sheets tools respect write gate and mark overwrite destructive',()=>{
 for(const write of [false,true]){
  const tools=new Map();registerTools({registerTool:(name,opts)=>tools.set(name,opts)},{},write);
  assert.equal(tools.size,write?98:52);
  assert.ok(tools.has('feishu_batch_read_sheet_ranges'));
  for(const n of ['feishu_create_spreadsheet','feishu_create_worksheet','feishu_copy_worksheet','feishu_rename_worksheet','feishu_write_sheet_range','feishu_batch_write_sheet_ranges','feishu_append_sheet_rows'])assert.equal(tools.has(n),write);
  if(write)assert.equal(tools.get('feishu_write_sheet_range').annotations.destructiveHint,true);
 }
});

test('single-cell shorthand is normalized for every data operation and workbook metadata token is aliased',async()=>{
 const {calls,ops}=mock({spreadsheet:{token:'book',title:'Book'}});
 assert.equal((await ops.info(ids)).spreadsheet.spreadsheet_token,'book');
 await ops.read({...ids,range:'tab!A1'});assert.ok(calls[1].path.endsWith(encodeURIComponent('tab!A1:A1')));
 await ops.write({...ids,range:'tab!B2',values:[[1]]});assert.equal(calls[2].opts.body.valueRange.range,'tab!B2:B2');
 await ops.batchWrite({...ids,ranges:[{range:'tab!C3',values:[[2]]}]});assert.equal(calls[3].opts.body.valueRanges[0].range,'tab!C3:C3');
 await ops.append({...ids,range:'tab!D4',values:[[3]]});assert.equal(calls[4].opts.body.valueRange.range,'tab!D4:D4');
});

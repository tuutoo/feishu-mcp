import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocumentOperations,prepareConverted } from '../src/documents.mjs';
import { registerTools } from '../src/tools.mjs';

const fixture=()=>({first_level_block_ids:['head','table'],blocks:[
  {block_id:'text',parent_id:'cell',revision_id:0,block_type:2,text:{elements:[{text_run:{content:'value'}}]}},
  {block_id:'table',parent_id:'',revision_id:0,block_type:31,children:['cell'],table:{cells:['cell'],property:{row_size:1,column_size:1,merge_info:[{row_span:1,col_span:1}]}}},
  {block_id:'head',parent_id:'',revision_id:0,block_type:3,heading1:{elements:[{text_run:{content:'Title'}}]}},
  {block_id:'cell',parent_id:'table',revision_id:0,block_type:32,children:['text'],table_cell:{}}
]});
const convertPath='docx/v1/documents/blocks/convert';
test('native conversion keeps nested table, ordered roots and text formatting, removes readonly fields',()=>{
  const input=fixture(),result=prepareConverted(input);
  assert.deepEqual(result.children_id,['head','table']);
  const table=result.descendants.find(b=>b.block_id==='table');
  assert.deepEqual(table.children,['cell']);
  assert.ok(!('cells' in table.table));
  assert.ok(!('merge_info' in table.table.property));
  assert.ok(!('parent_id' in table));assert.ok(!('revision_id' in table));
  assert.equal(input.blocks[1].table.property.merge_info.length,1);
});
test('unsafe, invalid, oversized and unsupported converted structures rejected',()=>{
  for(const value of [
    {blocks:[],first_level_block_ids:[]},
    {...fixture(),block_id_to_image_urls:[{block_id:'x',image_url:'https://example.com/image'}]},
    {blocks:[{block_id:'x',block_type:27}],first_level_block_ids:['x']},
    {blocks:[{block_id:'x',block_type:2,children:['x']}],first_level_block_ids:['x']},
    {blocks:[{block_id:'x',block_type:2}],first_level_block_ids:['missing']},
    {blocks:[{block_id:'x',block_type:2},{block_id:'y',block_type:2}],first_level_block_ids:['x']},
    {blocks:Array.from({length:1001},(_,i)=>({block_id:'b'+i,block_type:2})),first_level_block_ids:['b0']},
  ])assert.throws(()=>prepareConverted(value));
  const merged=fixture();merged.blocks[1].table.property.merge_info[0].row_span=2;assert.throws(()=>prepareConverted(merged),/Merged/);
});
test('creation preflights conversion; native append preserves existing content; errors disclose partial creation',async()=>{
  const calls=[];
  const api={call:async(path,opts)=>{calls.push({path,opts});if(path===convertPath)return fixture();
    if(path==='docx/v1/documents')return {document:{document_id:'doc',revision_id:1,title:opts.body.title}};
    if(path.endsWith('/descendant'))return {document_revision_id:2,block_id_relations:[{temporary_block_id:'head',block_id:'real'}]};
    throw new Error('Unexpected path');
  }};
  const docs=createDocumentOperations(api);
  const created=await docs.create({title:'Test',markdown:'# Title',folder_token:'folder'});
  assert.equal(created.document_id,'doc');assert.equal(created.inserted_blocks,4);
  assert.deepEqual(calls.map(c=>c.path),[convertPath,'docx/v1/documents','docx/v1/documents/doc/blocks/doc/descendant']);
  assert.equal(calls[1].opts.body.folder_token,'folder');assert.equal(calls[2].opts.body.index,-1);
  assert.equal(calls[2].opts.query.document_revision_id,1);
  assert.match(calls[2].opts.query.client_token,/^[0-9a-f-]{36}$/);
  calls.length=0;await docs.append({document_id:'doc',markdown:'more'});
  assert.equal(calls.length,2);assert.equal(calls[1].opts.query.document_revision_id,-1);assert.equal(calls[1].opts.body.index,-1);
  const fail=createDocumentOperations({call:async(path)=>{if(path===convertPath)throw Error('missing conversion scope');throw Error('Unexpected write');}});
  await assert.rejects(fail.create({title:'x',markdown:'body'}),/missing conversion scope/);
  const partial=createDocumentOperations({call:async(path)=>{if(path===convertPath)return fixture();if(path==='docx/v1/documents')return {document:{document_id:'partial',revision_id:1}};throw Error('network timeout');}});
  await assert.rejects(partial.create({title:'x',markdown:'body'}),/Document partial was created/);
});
test('targeted replacement checks revision and text, preserves style and supports mixed text',async()=>{
  let revision=7,elements=[{text_run:{content:'old',text_element_style:{bold:true}}}],patches=[];
  const docs=createDocumentOperations({call:async(path,opts)=>{if(path==='docx/v1/documents/doc')return {document:{revision_id:revision}};
    if(opts?.method==='PATCH'){patches.push(opts);return {document_revision_id:8};}
    return {block:{block_type:2,text:{elements}}};
  }});
  const args={document_id:'doc',block_id:'block',expected_revision_id:7,expected_text:'old',new_text:'new'};
  await docs.replaceText(args);assert.equal(patches.length,1);
  assert.equal(patches[0].query.document_revision_id,7);
  assert.deepEqual(patches[0].body.update_text_elements.elements,[{text_run:{content:'new',text_element_style:{bold:true}}}]);
  await assert.rejects(docs.replaceText({...args,expected_text:'wrong'}),/text changed/);
  revision=8;await assert.rejects(docs.replaceText(args),/revision changed/);revision=7;
  elements=[...elements,{text_run:{content:'more'}}];await docs.replaceText({...args,expected_text:'oldmore',new_text:'newmore'});
  assert.equal(patches.length,2);assert.deepEqual(patches[1].body.update_text_elements.elements,[{text_run:{content:'new',text_element_style:{bold:true}}},{text_run:{content:'more'}}]);
});
test('tool registration gates writes and labels targeted editing destructive',()=>{
  for(const write of [false,true]){
    const tools=new Map();registerTools({registerTool:(name,options,handler)=>tools.set(name,{options,handler})},{},write);
    assert.equal(tools.size,write?98:52);
    assert.ok(tools.has('feishu_list_document_blocks'));
    assert.equal(tools.has('feishu_create_document_markdown'),write);
    if(write)assert.equal(tools.get('feishu_replace_document_block_text').options.annotations.destructiveHint,true);
  }
});

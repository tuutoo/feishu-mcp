import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocumentOperations} from '../src/documents.mjs';
import {registerTools} from '../src/tools.mjs';
import {classify} from '../src/policy.mjs';
const text=(id,parent,content,children=[])=>({block_id:id,parent_id:parent,block_type:2,children,text:{elements:[{text_run:{content}}]}});
function fixture({fail=false,badReadback=false,wrongRevision=false,paged=false,broken=false}={}){
 let revision=3,blocks=[{block_id:'doc',block_type:1,children:['a','b','c','d']},text('a','doc','Keep A'),text('b','doc','Delete B',['nested']),text('nested','b','Nested text'),text('c','doc','Delete C'),text('d','doc','Keep D')];
 if(broken)blocks=blocks.filter(b=>b.block_id!=='nested');
 const calls=[];
 const api={call:async(path,opts={})=>{
  if(path==='docx/v1/documents/doc')return {document:{revision_id:revision}};
  if(path.endsWith('/blocks')){assert.equal(opts.query.document_revision_id,revision);const i=opts.query.page_token?3:0;return {items:structuredClone(paged?blocks.slice(i,i+3):blocks),has_more:paged&&i===0&&blocks.length>3,...(paged&&i===0&&blocks.length>3?{page_token:'next'}:{})};}
  if(opts.method==='DELETE'){calls.push({path,opts});assert.equal(opts.query.document_revision_id,revision);if(fail)throw Error('timeout');
   const parent=blocks.find(b=>b.block_id===path.split('/')[5]);const removed=parent.children.splice(opts.body.start_index,opts.body.end_index-opts.body.start_index);
   const remove=new Set();function visit(id){remove.add(id);for(const c of blocks.find(b=>b.block_id===id)?.children??[])visit(c);}removed.forEach(visit);
   if(!badReadback)blocks=blocks.filter(b=>!remove.has(b.block_id));
   revision++;return {document_revision_id:wrongRevision?revision+1:revision};
  }
  throw Error('Unexpected endpoint '+path);
 }};
 return {docs:createDocumentOperations(api),calls,rev:r=>{revision=r;}};
}
const args={document_id:'doc',start_index:1,end_index:3};
const apply=(f,p,extra={})=>f.docs.deleteBlocks({...args,dry_run:false,expected_revision_id:p.document_revision_id,preview_hash:p.preview_hash,...extra});
test('half-open deletion previews nested descendants and verifies exact remaining order',async()=>{
 const f=fixture({paged:true}),p=await f.docs.deleteBlocks(args);
 assert.equal(p.direct_count,2);assert.equal(p.subtree_count,3);assert.deepEqual(p.selected_block_ids,['b','c']);assert.equal(p.targets[1].depth,1);assert.equal(f.calls.length,0);
 const r=await apply(f,p);assert.equal(r.status,'completed');assert.deepEqual(r.deleted_block_ids,['b','nested','c']);assert.equal(r.remaining_child_count,2);assert.equal(r.document_revision_id,4);
 assert.equal(f.calls[0].path,'docx/v1/documents/doc/blocks/doc/children/batch_delete');assert.deepEqual(f.calls[0].opts.body,{start_index:1,end_index:3});assert.equal(f.calls[0].opts.method,'DELETE');
});
test('parent-local deletion uses nested parent and does not delete parent',async()=>{
 const f=fixture(),a={document_id:'doc',parent_block_id:'b',start_index:0,end_index:1},p=await f.docs.deleteBlocks(a);
 assert.deepEqual(p.selected_block_ids,['nested']);
 const r=await f.docs.deleteBlocks({...a,dry_run:false,expected_revision_id:p.document_revision_id,preview_hash:p.preview_hash});assert.equal(r.status,'completed');assert.equal(r.remaining_child_count,0);
});
test('invalid ranges, missing preview, inconsistent subtree and stale previews refuse writes',async()=>{
 const f=fixture();
 for(const a of [{start_index:-1},{end_index:1},{end_index:5},{start_index:1.5},{end_index:100},{parent_block_id:'missing'}])await assert.rejects(f.docs.deleteBlocks({...args,...a}));
 await assert.rejects(f.docs.deleteBlocks({...args,dry_run:false}),/dry_run first/);
 const p=await f.docs.deleteBlocks(args);
 await assert.rejects(apply(f,p,{preview_hash:'0'.repeat(64)}),/stale/);
 await assert.rejects(apply(f,p,{start_index:0}),/stale/);
 f.rev(4);await assert.rejects(apply(f,p),/revision changed/);assert.equal(f.calls.length,0);
 const b=fixture({broken:true});await assert.rejects(b.docs.deleteBlocks(args),/inconsistent subtree/);assert.equal(b.calls.length,0);
});
test('ambiguous deletion or unexpected response stops without retry',async()=>{
 for(const flags of [{fail:true},{badReadback:true},{wrongRevision:true}]){
  const f=fixture(flags),p=await f.docs.deleteBlocks(args),r=await apply(f,p);assert.equal(r.status,'unconfirmed');assert.equal(f.calls.length,1);assert.match(r.note,/do not reuse/);
 }
});
test('deletion is classified and destructive, write gated even in preview',()=>{
 for(const write of [true,false]){
  const tools=new Map();registerTools({registerTool:(name,opts)=>tools.set(name,opts)},{},write);
  assert.equal(tools.has('feishu_delete_document_blocks'),write);
  if(write)assert.equal(tools.get('feishu_delete_document_blocks').annotations.destructiveHint,true);
 }
 assert.equal(classify('feishu_delete_document_blocks'),'documents');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {replaceRange,replaceWhole,plainText,protectedReason} from '../src/rich-text.mjs';
import {createDocumentOperations} from '../src/documents.mjs';
import {registerTools} from '../src/tools.mjs';
const run=(content,style)=>({text_run:{content,...(style?{text_element_style:style}:{})}});
const bold={bold:true},italic={italic:true},link={link:{url:'https://example.com'}};
const block=(id,elements,type=2,key='text')=>({block_id:id,block_type:type,[key]:{elements,style:{align:1}}});
test('mixed bold and normal text preserved during localized replacement',()=>{
 const elements=[run('标签：',bold),run('初始'),run('；服务：',bold),run('旧版示例文本A'),run('。',italic)];
 const next=replaceWhole(elements,'标签：初始；服务：旧版示例文本A。','标签：B2；服务：旧版示例文本A。');
 assert.deepEqual(next,[run('标签：',bold),run('B2'),run('；服务：',bold),run('旧版示例文本A'),run('。',italic)]);
 assert.equal(plainText(elements),'标签：初始；服务：旧版示例文本A。');
});
test('cross-run replacement uses equal style, explicit policy for mixed styles, never crosses link boundary',()=>{
 const same=[run('旧版示',bold),run('例文本A',bold),run('。')];
 assert.deepEqual(replaceRange(same,0,7,'30秒付费试剪'),[run('30秒付费试剪',bold),run('。')]);
 const mixed=[run('旧版示',bold),run('例文本A'),run('。',italic)];
 assert.throws(()=>replaceRange(mixed,0,7,'new'),/different text styles/);
 assert.deepEqual(replaceRange(mixed,0,7,'new','first'),[run('new',bold),run('。',italic)]);
 assert.throws(()=>replaceRange([run('a',link),run('b')],0,2,'x','first'),/hyperlink/);
 assert.deepEqual(replaceRange([run('old link',link)],0,3,'new'),[run('new link',link)]);
});
test('Unicode, insertion, deletion and protected rich-text elements',()=>{
 assert.deepEqual(replaceWhole([run('😀 old',bold),run(' tail')],'😀 old tail','😃 new tail'),[run('😃 new',bold),run(' tail')]);
 assert.deepEqual(replaceWhole([run('AB',bold),run('CD')],'ABCD','AB!CD'),[run('AB!',bold),run('CD')]);
 assert.deepEqual(replaceRange([run('abc',italic)],1,2,''),[run('ac',italic)]);
 assert.throws(()=>replaceRange([run('abc')],0,3,''),/Removing all/);
 assert.throws(()=>replaceRange([run('😀')],1,2,'x'),/Unicode/);
 assert.match(protectedReason(block('a',[run('a'),{mention_user:{user_id:'demo'}}]),[run('a'),{mention_user:{user_id:'demo'}}]),/protected/);
 assert.match(protectedReason(block('a',[run('a',{comment_ids:['demo']})]),[run('a',{comment_ids:['demo']})]),/Commented/);
});
function fixture({blocks,split=false,failAt=0,repeatToken=false}={}){
 let rev=7,attempt=0;const writes=[],reads=[];
 const items=blocks??[block('quote',[run('服务：',bold),run('旧版示例文本A')],15,'quote'),block('list',[run('项目：',italic),run('旧版示例文本A / 旧版示例文本A')],13,'ordered')];
 const api={call:async(path,opts={})=>{
  if(path==='docx/v1/documents/doc')return {document:{revision_id:rev}};
  if(path.endsWith('/blocks')){reads.push(opts.query);assert.equal(opts.query.document_revision_id,rev);if(repeatToken)return {items:[],has_more:true,page_token:'repeat'};if(split&&!opts.query.page_token)return {items:items.slice(0,1),has_more:true,page_token:'next'};return {items:split?items.slice(1):items,has_more:false};}
  if(opts.method==='PATCH'){attempt++;assert.equal(opts.query.document_revision_id,rev);if(attempt===failAt)throw Error('simulated timeout');writes.push({path,opts});rev++;return {document_revision_id:rev};}
  throw Error('Unexpected endpoint '+path);
 }};
 return {docs:createDocumentOperations(api),writes,reads,setRevision:x=>{rev=x;}};
}
const args={document_id:'doc',find_text:'旧版示例文本A',replace_text:'新版演示说明（测试）',replace_all:true};
const apply=(docs,p,extra={})=>docs.findReplace({...args,dry_run:false,expected_revision_id:p.document_revision_id,preview_hash:p.preview_hash,...extra});
test('full document preview is read-only; apply matches exact preview and sequential revisions',async()=>{
 const f=fixture({split:true});const p=await f.docs.findReplace(args);
 assert.equal(p.complete,true);assert.equal(p.can_apply,true);assert.equal(p.matched_occurrences,3);assert.equal(p.matched_blocks,2);assert.equal(f.writes.length,0);
 await assert.rejects(apply(f.docs,p,{replace_text:'changed'}),/stale/);assert.equal(f.writes.length,0);
 const result=await apply(f.docs,p);assert.equal(result.status,'completed');assert.equal(result.document_revision_id,9);
 assert.deepEqual(result.applied_blocks,['quote','list']);assert.deepEqual(f.writes.map(w=>w.opts.query.document_revision_id),[7,8]);
 assert.deepEqual(f.writes[0].opts.body.update_text_elements.elements,[run('服务：',bold),run(args.replace_text)]);
 assert.deepEqual(f.writes[1].opts.body.update_text_elements.elements,[run('项目：',italic),run(args.replace_text+' / '+args.replace_text)]);
});
test('preview required, stale revision refused, protected or ambiguous matches block all writes',async()=>{
 const f=fixture();await assert.rejects(f.docs.findReplace({...args,dry_run:false}),/dry_run first/);
 const p=await f.docs.findReplace(args);f.setRevision(8);await assert.rejects(apply(f.docs,p),/revision changed/);assert.equal(f.writes.length,0);
 const blocked=fixture({blocks:[block('a',[run(args.find_text)]),block('b',[run('旧版示',bold),run('例文本A')]),block('c',[run(args.find_text),{equation:{content:'1+1'}}])]});
 const b=await blocked.docs.findReplace(args);assert.equal(b.can_apply,false);assert.equal(b.blocked.length,2);
 await assert.rejects(apply(blocked.docs,b),/blocked/);assert.equal(blocked.writes.length,0);
});
test('first match, bounded scans and partial-write reporting',async()=>{
 const f=fixture();const p=await f.docs.findReplace({...args,replace_all:false});assert.equal(p.matched_occurrences,1);
 const many=fixture({blocks:Array.from({length:21},(_,i)=>block('b'+i,[run(args.find_text)]))});
 const m=await many.docs.findReplace(args);assert.equal(m.complete,false);assert.equal(m.can_apply,false);assert.equal(m.stop_reason,'match_limit');
 await assert.rejects(apply(many.docs,m),/incomplete/);assert.equal(many.writes.length,0);
 const repeats=fixture({repeatToken:true});await assert.rejects(repeats.docs.findReplace(args),/pagination token/);
 const fail=fixture({failAt:2});const preview=await fail.docs.findReplace(args),r=await apply(fail.docs,preview);
 assert.equal(r.status,'partial_or_unconfirmed');assert.deepEqual(r.applied_blocks,['quote']);assert.equal(r.unconfirmed_block,'list');assert.equal(fail.writes.length,1);
});
test('find replace is a write-gated destructive tool, even for preview',()=>{
 for(const write of [true,false]){
  const map=new Map();registerTools({registerTool:(name,o,h)=>map.set(name,{o,h})},{},write);
  assert.equal(map.has('feishu_find_replace_document_text'),write);
  if(write)assert.equal(map.get('feishu_find_replace_document_text').o.annotations.destructiveHint,true);
 }
});

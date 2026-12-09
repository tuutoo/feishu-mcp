import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {blockElements,plainText} from './rich-text.mjs';

const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(x);
const maxDirect=50,maxSubtree=200;
const allowedParents=new Set([1,2,3,4,5,6,7,8,9,10,11,12,13,15,17,32]);
export function createBlockDeletion(api,{info,listBlocks}){
 const path=id=>'docx/v1/documents/'+id;
 async function snapshot(document_id,revision){
  const blocks=new Map(),tokens=new Set();
  let token;
  for(let page=0;page<20;page++){
   const d=await listBlocks({document_id,page_size:100,page_token:token,document_revision_id:revision});
   if(!Array.isArray(d.items)||typeof d.has_more!=='boolean')throw Error('Invalid block listing; no deletion attempted.');
   for(const b of d.items){
    if(!validId(b?.block_id)||blocks.has(b.block_id))throw Error('Invalid or duplicate block ID; no deletion attempted.');
    blocks.set(b.block_id,b);
   }
   if(!d.has_more)return blocks;
   token=d.page_token;
   if(typeof token!=='string'||!token||tokens.has(token))throw Error('Invalid pagination token; no deletion attempted.');
   tokens.add(token);
  }
  throw Error('Document exceeds 20 scan pages; no deletion attempted.');
 }
 function childrenOf(b){
  const c=b?.children??[];
  if(!Array.isArray(c)||!c.every(validId)||new Set(c).size!==c.length)throw Error('Invalid child block list.');
  return c;
 }
 async function deleteBlocks({document_id,parent_block_id=document_id,start_index,end_index,dry_run=true,expected_revision_id,preview_hash}){
  if(!validId(document_id)||!validId(parent_block_id))throw Error('Invalid document or parent block ID.');
  if(!Number.isSafeInteger(start_index)||!Number.isSafeInteger(end_index)||start_index<0||end_index<=start_index||end_index-start_index>maxDirect)throw Error('Use a non-empty zero-based half-open range of at most 50 direct children.');
  if(!dry_run&&(!Number.isSafeInteger(expected_revision_id)||expected_revision_id<1||typeof preview_hash!=='string'||!/^[a-f0-9]{64}$/.test(preview_hash)))throw Error('Run dry_run first; supply expected_revision_id and preview_hash.');
  const revision=(await info(document_id)).document.revision_id;
  if(revision<1||!Number.isSafeInteger(revision))throw Error('Invalid document revision.');
  if(expected_revision_id!==undefined&&revision!==expected_revision_id)throw Error('Document revision changed; generate a fresh preview.');
  const blocks=await snapshot(document_id,revision),parent=blocks.get(parent_block_id);
  if(!parent||!allowedParents.has(parent.block_type)||(parent.block_type===1)!==(parent_block_id===document_id))throw Error('Parent must be the document page or a supported content block; structural table/grid parents are not supported.');
  const children=childrenOf(parent);
  if(end_index>children.length)throw Error('Range exceeds the parent child count.');
  const selected=children.slice(start_index,end_index),remaining=[...children.slice(0,start_index),...children.slice(end_index)];
  const visited=new Set(),targets=[];
  function visit(id,expectedParent,depth,index){
   if(id===document_id||id===parent_block_id||visited.has(id)||visited.size>=maxSubtree||depth>30)throw Error('Deletion exceeds subtree limit or has invalid structure.');
   const b=blocks.get(id);
   if(!b||b.parent_id!==expectedParent||!Number.isInteger(b.block_type))throw Error('Incomplete or inconsistent subtree; no deletion attempted.');
   visited.add(id);
   const elements=blockElements(b);
   const excerpt=Array.isArray(elements)?plainText(elements).slice(0,160):'';
   targets.push({block_id:id,block_type:b.block_type,parent_id:expectedParent,depth,...(depth===0?{index}:{}),excerpt});
   for(const child of childrenOf(b))visit(child,id,depth+1);
  }
  selected.forEach((id,i)=>visit(id,parent_block_id,0,start_index+i));
  if((await info(document_id)).document.revision_id!==revision)throw Error('Document revision changed during preview; generate a fresh preview.');
  const hash=createHash('sha256').update(JSON.stringify({document_id,parent_block_id,revision,start_index,end_index,children,targets})).digest('hex');
  const result={document_id,parent_block_id,document_revision_id:revision,start_index,end_index,dry_run,child_count:children.length,selected_block_ids:selected,direct_count:selected.length,subtree_count:targets.length,targets,can_apply:true,preview_hash:hash};
  if(dry_run)return result;
  if(hash!==preview_hash)throw Error('Preview is stale or does not match this range; no deletion attempted.');
  if((await info(document_id)).document.revision_id!==revision)throw Error('Document revision changed before deletion.');
  try{
   const response=await api.call(path(document_id)+'/blocks/'+parent_block_id+'/children/batch_delete',{method:'DELETE',query:{document_revision_id:revision,client_token:randomUUID()},body:{start_index,end_index}});
   if(response?.document_revision_id!==revision+1)throw Error('Deletion revision could not be confirmed.');
   const after=await snapshot(document_id,response.document_revision_id);
   if(!after.has(parent_block_id)||!isDeepStrictEqual(childrenOf(after.get(parent_block_id)),remaining)||[...visited].some(id=>after.has(id)))throw Error('Deletion read-back did not match the preview.');
   if((await info(document_id)).document.revision_id!==response.document_revision_id)throw Error('Document changed during deletion verification.');
   return {...result,document_revision_id:response.document_revision_id,status:'completed',deleted_block_ids:[...visited],remaining_child_count:remaining.length};
  }catch(e){
   return {...result,status:'unconfirmed',error:e.message,note:'Deletion may have occurred. Read the latest document before retrying; do not reuse the old index range.'};
  }
 }
 return deleteBlocks;
}

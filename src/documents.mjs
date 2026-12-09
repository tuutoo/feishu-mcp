import {createBlockDeletion} from './block-deletion.mjs';
import {blockElements,plainText,protectedReason,replaceWhole,replaceRange,findRanges} from './rich-text.mjs';
import { randomUUID,createHash } from 'node:crypto';
import { createImageOperations,MAX_MARKDOWN_IMAGES } from './images.mjs';

const MAX_BLOCKS=1000;
const MAX_MARKDOWN=100000;
const supported=new Set([2,3,4,5,6,7,8,9,10,11,12,13,14,15,17,22,31,32,34]);
const path=id=>'docx/v1/documents/'+id;

export function prepareConverted(data,allowImages=false){
  const roots=data?.first_level_block_ids, blocks=data?.blocks;
  if(!Array.isArray(roots)||!roots.length||!Array.isArray(blocks)||!blocks.length)throw new Error('Markdown converted to no supported document blocks.');
  if(blocks.length>MAX_BLOCKS)throw new Error('Markdown exceeds 1000 converted blocks; split into smaller sections and append separately.');
  if(!allowImages&&(data.block_id_to_image_urls?.length||blocks.some(b=>b.block_type===27)))throw new Error('Markdown images require a separate media upload and are not supported yet. Remove image syntax or use links.');
  const ids=new Map();
  for(const b of blocks){
    if(typeof b.block_id!=='string'||!b.block_id||ids.has(b.block_id))throw new Error('Invalid or duplicate converted block ID.');
    if(!supported.has(b.block_type)&&!(allowImages&&b.block_type===27))throw new Error('Unsupported converted block type '+b.block_type+'. No document changes made.');
    ids.set(b.block_id,b);
  }
  const seen=new Set();
  const visit=id=>{
    if(seen.has(id)||!ids.has(id))throw new Error('Invalid converted block tree.');
    seen.add(id);
    const b=ids.get(id);
    if(b.children!==undefined&&!Array.isArray(b.children))throw new Error('Invalid converted block children.');
    for(const child of b.children||[])visit(child);
  };
  for(const id of roots)visit(id);
  if(seen.size!==blocks.length)throw new Error('Converted block tree has unreachable blocks.');
  const descendants=blocks.map(source=>{
    const b=structuredClone(source);
    delete b.parent_id;delete b.revision_id;
    if(b.block_type===27)b.image={};
    // Table merge metadata is read-only. Keep table children and ordering; omit response-only cells.
    if(b.table?.property){
      const merge=b.table.property.merge_info;
      if(Array.isArray(merge)&&merge.some(m=>(m.row_span||1)>1||(m.col_span||1)>1))throw new Error('Merged table cells are not supported by the insertion API.');
      delete b.table.property.merge_info;delete b.table.cells;
    }
    return b;
  });
  return {children_id:roots,descendants};
}

export function createDocumentOperations(api,images=createImageOperations(api)){
  async function convert(markdown){
    if(typeof markdown!=='string'||!markdown.trim()||markdown.length>MAX_MARKDOWN)throw new Error('Markdown must contain 1 to 100000 characters.');
    const data=await api.call('docx/v1/documents/blocks/convert',{method:'POST',body:{content_type:'markdown',content:markdown}});
    const converted=prepareConverted(data,true);
    const imageIds=new Set(converted.descendants.filter(b=>b.block_type===27).map(b=>b.block_id));
    const mappings=data.block_id_to_image_urls??[];
    if(!Array.isArray(mappings)||mappings.length!==imageIds.size||mappings.length>MAX_MARKDOWN_IMAGES)throw Error('Markdown must contain at most four images, each with an image URL mapping.');
    const seen=new Set(),prepared=[];
    for(const m of mappings){if(!imageIds.has(m.block_id)||seen.has(m.block_id)||typeof m.image_url!=='string')throw Error('Invalid Markdown image mapping.');seen.add(m.block_id);prepared.push({temporary_id:m.block_id,image:await images.load({url:m.image_url})});}
    return {...converted,prepared};
  }
  async function info(document_id){
    const data=await api.call(path(document_id));
    if(!Number.isInteger(data?.document?.revision_id))throw new Error('Document revision is unavailable.');
    return data;
  }
  async function insert(document_id,converted,revision=-1){
    const {prepared=[],...body}=converted;
    const result=await api.call(path(document_id)+'/blocks/'+document_id+'/descendant',{method:'POST',query:{document_revision_id:revision,client_token:randomUUID()},body:{...body,index:-1}});
    let currentRevision=result.document_revision_id;
    const relations=new Map((result.block_id_relations??[]).map(r=>[r.temporary_block_id,r.block_id]));
    const uploaded=[],failed=[];
    for(const p of prepared){const block_id=relations.get(p.temporary_id);if(!block_id){failed.push({temporary_id:p.temporary_id,error:'No real block ID returned'});continue;}
      try{const r=await images.attach(document_id,block_id,p.image,currentRevision??-1);uploaded.push(r);currentRevision=r.document_revision_id;}
      catch(e){failed.push({block_id,error:e.message});}}
    return {document_id,inserted_blocks:converted.descendants.length,document_revision_id:currentRevision,block_id_relations:result.block_id_relations,...(prepared.length?{image_status:failed.length?'partial':'success',images_uploaded:uploaded,images_failed:failed,...(failed.length?{note:'Text and image placeholders were inserted. Repair failed image blocks with replace image; do not repeat the entire write.'}:{})}:{})};
  }
  async function create({title,folder_token,markdown}){
    const converted=await convert(markdown);
    const result=await api.call('docx/v1/documents',{method:'POST',body:{title,...(folder_token?{folder_token}:{})}});
    const document=result.document;
    if(!document?.document_id)throw new Error('Create response did not include a document ID; verify before retrying.');
    try{
      return {document,...await insert(document.document_id,converted,document.revision_id??-1)};
    }catch(e){
      throw new Error('Document '+document.document_id+' was created, but content insertion failed or is unconfirmed. Inspect it before retrying; do not create a duplicate. '+e.message);
    }
  }
  async function append({document_id,markdown}){
    const converted=await convert(markdown);
    try{return await insert(document_id,converted);}
    catch(e){throw new Error('Append failed or is unconfirmed. Read the document before retrying to avoid duplicate content. '+e.message);}
  }
  async function listBlocks({document_id,page_size,page_token,document_revision_id}){
    return api.call(path(document_id)+'/blocks',{query:{page_size,page_token,document_revision_id:document_revision_id??-1}});
  }
  async function replaceText({document_id,block_id,expected_revision_id,expected_text,new_text,style_policy='reject'}){
    if(block_id===document_id)throw new Error('Page title is not supported by this text replacement tool.');
    const metadata=await info(document_id);
    if(metadata.document.revision_id!==expected_revision_id)throw new Error('Document revision changed. Read latest document and block before editing.');
    const {block}=await api.call(path(document_id)+'/blocks/'+block_id,{query:{document_revision_id:expected_revision_id}});
    const elements=blockElements(block),reason=protectedReason(block,elements);
    if(reason)throw Error(reason);
    const updated=replaceWhole(elements,expected_text,new_text,style_policy);
    if(expected_text===new_text)return {block,document_revision_id:expected_revision_id,changed:false};
    if((await info(document_id)).document.revision_id!==expected_revision_id)throw Error('Document revision changed before edit.');
    return api.call(path(document_id)+'/blocks/'+block_id,{method:'PATCH',query:{document_revision_id:expected_revision_id,client_token:randomUUID()},body:{update_text_elements:{elements:updated}}});
  }
  async function findReplace({document_id,find_text,replace_text,replace_all=false,dry_run=true,expected_revision_id,preview_hash,style_policy='reject'}){
    if(find_text===replace_text)throw Error('Find and replacement text must differ.');
    if(!find_text?.length||find_text.length>2000||typeof replace_text!=='string'||replace_text.length>10000||!find_text.isWellFormed()||!replace_text.isWellFormed())throw Error('Invalid find or replacement text.');
    if(!dry_run&&(!Number.isInteger(expected_revision_id)||!preview_hash))throw Error('Run dry_run first, then supply expected_revision_id and preview_hash.');
    const revision=(await info(document_id)).document.revision_id;
    if(expected_revision_id!==undefined&&revision!==expected_revision_id)throw Error('Document revision changed. Generate a fresh preview.');
    const updates=[],blocked=[],seen=new Set(),tokens=new Set();
    let count=0,scanned=0,pages=0,skipped=0,bytes=0,token,complete=true,stop_reason=null;
    const deadline=Date.now()+30000;
    do{
      if(pages>=20||Date.now()>deadline){complete=false;stop_reason='scan_limit';break;}
      const data=await listBlocks({document_id,page_size:100,page_token:token,document_revision_id:revision});pages++;
      if(!Array.isArray(data.items)||typeof data.has_more!=='boolean')throw Error('Invalid block listing response.');
      for(const block of data.items){
        if(typeof block?.block_id!=='string'||seen.has(block.block_id))throw Error('Invalid or duplicate block ID in listing.');
        seen.add(block.block_id);scanned++;
        const elements=blockElements(block);
        if(block.block_id===document_id||!Array.isArray(elements)){skipped++;continue;}
        const original=plainText(elements);
        const ranges=findRanges(original,find_text,replace_all?101:1);
        if(!ranges.length||(!replace_all&&count>0))continue;
        count+=ranges.length;
        if(count>100||updates.length+blocked.length>=20){complete=false;stop_reason='match_limit';break;}
        const reason=protectedReason(block,elements);
        try{
          if(reason)throw Error(reason);
          let updated=structuredClone(elements);
          for(const [start,end] of ranges.toReversed())updated=replaceRange(updated,start,end,replace_text,style_policy);
          bytes+=Buffer.byteLength(JSON.stringify(updated));
          if(bytes>500000){complete=false;stop_reason='payload_limit';break;}
          updates.push({block_id:block.block_id,block_type:block.block_type,elements:updated,matches:ranges.length,excerpt_before:original.slice(Math.max(0,ranges[0][0]-60),ranges[0][1]+60).slice(0,240),excerpt_after:plainText(updated).slice(Math.max(0,ranges[0][0]-60),ranges[0][0]+replace_text.length+60).slice(0,240)});
        }catch(e){blocked.push({block_id:block.block_id,matches:ranges.length,reason:e.message});}
      }
      if(!complete)break;
      if(!data.has_more)break;
      token=data.page_token;
      if(typeof token!=='string'||!token||tokens.has(token))throw Error('Invalid or repeated block pagination token.');
      tokens.add(token);
    }while(true);
    if((await info(document_id)).document.revision_id!==revision)throw Error('Document revision changed during scan. Generate a fresh preview.');
    const can_apply=complete&&!blocked.length&&updates.length>0;
    const hash=createHash('sha256').update(JSON.stringify({document_id,revision,find_text,replace_text,replace_all,style_policy,updates,blocked})).digest('hex');
    const result={document_id,document_revision_id:revision,dry_run,complete,stop_reason,scanned_blocks:scanned,skipped_non_text_blocks:skipped,matched_occurrences:count,matched_blocks:updates.length+blocked.length,can_apply,preview_hash:hash,changes:updates.map(({elements,...x})=>x),blocked};
    if(dry_run)return result;
    if(!can_apply||hash!==preview_hash)throw Error('Preview is stale, incomplete, blocked or has no matches. No changes made.');
    let current=revision;const applied=[];
    for(const change of updates){
      try{
        if((await info(document_id)).document.revision_id!==current)throw Error('Document revision changed before next write.');
        const r=await api.call(path(document_id)+'/blocks/'+change.block_id,{method:'PATCH',query:{document_revision_id:current,client_token:randomUUID()},body:{update_text_elements:{elements:change.elements}}});
        if(!Number.isInteger(r?.document_revision_id)||r.document_revision_id!==current+1)throw Error('Write revision could not be confirmed; inspect before retrying.');
        current=r.document_revision_id;
        applied.push(change.block_id);
      }catch(e){return {...result,document_revision_id:current,status:'partial_or_unconfirmed',applied_blocks:applied,unconfirmed_block:change.block_id,error:e.message,note:'Stop and inspect the latest document before retrying. Earlier writes are not rolled back.'};}
    }
    return {...result,document_revision_id:current,status:'completed',applied_blocks:applied};
  }
  const deleteBlocks=createBlockDeletion(api,{info,listBlocks});
  return {create,append,info,listBlocks,replaceText,findReplace,deleteBlocks,convert,insert};
}

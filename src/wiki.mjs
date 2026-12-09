const ROOT='wiki/v2/spaces';
const sid=s=>ROOT+'/'+s;
const nodes=s=>sid(s)+'/nodes';
const validId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(s);
const normalize=s=>String(s??'').normalize('NFKC').toLocaleLowerCase('en-US');
const name=s=>{if(typeof s!=='string'||!s.trim()||s.length>200)throw Error('Title must contain 1-200 characters.');return s;};
const summary=(n,parent,depth)=>({space_id:n.space_id,node_token:n.node_token,obj_token:n.obj_token,obj_type:n.obj_type,title:n.title,parent_node_token:n.parent_node_token??parent??null,has_child:n.has_child,node_type:n.node_type,depth});
export function createWikiOperations(api,docs){
 async function listSpaces({page_size=20,page_token}={}){return api.call(ROOT,{query:{page_size,page_token}});}
 async function getSpace({space_id}){return api.call(sid(space_id));}
 async function listNodes({space_id,parent_node_token,page_size=50,page_token}){return api.call(nodes(space_id),{query:{parent_node_token,page_size,page_token}});}
 async function getNode({node_token}){
  const r=await api.call(ROOT+'/get_node',{query:{token:node_token,obj_type:'wiki'}});
  if(!r.node||!validId(r.node.node_token)||!validId(r.node.obj_token))throw Error('Wiki node response lacks valid node/object token.');
  return r.node;
 }
 async function checkParent(space_id,parent_node_token){
  if(!parent_node_token)return;
  const p=await getNode({node_token:parent_node_token});
  if(p.space_id!==space_id)throw Error('Parent node does not belong to specified space.');
  if(p.node_type==='shortcut')throw Error('Shortcut cannot be used as a parent.');
 }
 async function tree({space_id,parent_node_token,max_depth=5,max_pages=12,limit=100,query}){
  const keyword=query===undefined?null:normalize(query.trim());
  if(keyword==='')throw Error('Provide a non-empty title keyword.');
  const queue=[{parent:parent_node_token,depth:0}],seen=new Set(parent_node_token?[parent_node_token]:[]),items=[],skipped=[];
  let pages=0,scanned=0,reason=null,depthLimited=false,incomplete=false;
  const deadline=Date.now()+20000;
  while(queue.length){
   if(pages>=max_pages){reason='page_budget';break;}
   if(Date.now()>=deadline){reason='time_budget';break;}
   const task=queue.shift();let r;pages++;
   try{r=await listNodes({space_id,parent_node_token:task.parent,page_size:50,page_token:task.page});}
   catch(e){if(pages===1)throw e;skipped.push({parent_node_token:task.parent??null,reason:'listing_failed'});incomplete=true;continue;}
   if(r.items!=null&&!Array.isArray(r.items))throw Error('Unexpected Wiki list response.');
   for(const n of r.items??[]){
    if(!validId(n?.node_token)||seen.has(n.node_token))continue;
    seen.add(n.node_token);scanned++;
    // Never follow shortcuts to other trees or recurse beyond the requested depth.
    if(n.has_child&&n.node_type!=='shortcut'){
     if(task.depth<max_depth)queue.push({parent:n.node_token,depth:task.depth+1});
     else depthLimited=true;
    }
    if(keyword===null||normalize(n.title).includes(keyword)){
     items.push(summary(n,task.parent,task.depth));
     if(items.length>=limit){reason='result_limit';break;}
    }
   }
   if(reason)break;
   if(r.has_more){
    const next=r.page_token??r.next_page_token;
    if(typeof next!=='string'||!next||next===task.page||(task.previous??[]).includes(next)){incomplete=true;skipped.push({parent_node_token:task.parent??null,reason:'pagination_cycle_or_missing'});continue;}
    queue.unshift({...task,page:next,previous:[...(task.previous??[]),next]});
   }
  }
  return {space_id,parent_node_token:parent_node_token??null,items,nodes_scanned:scanned,pages_scanned:pages,complete:!reason&&!depthLimited&&!incomplete,stop_reason:reason??(incomplete?'some_nodes_unavailable':depthLimited?'depth_limit':null),skipped,mode:keyword===null?'tree':'title_contains',note:'Only accessible Wiki nodes are included; depth 0 means immediate children. Shortcuts are not expanded. This is not full-text search.'};
 }
 async function createNode({space_id,parent_node_token,title,obj_type='docx'}){
  await checkParent(space_id,parent_node_token);
  return api.call(nodes(space_id),{method:'POST',body:{obj_type,node_type:'origin',title:name(title),...(parent_node_token?{parent_node_token}:{})}});
 }
 async function docNode(node_token){
  const n=await getNode({node_token});
  if(n.obj_type!=='docx')throw Error('Node is not a modern Docx document; use the matching object API.');
  if(n.node_type==='shortcut')throw Error('Resolve the original node explicitly rather than reading or writing through a shortcut.');
  return n;
 }
 async function read({node_token}){
  const n=await docNode(node_token);
  return {node:n,...await api.call('docx/v1/documents/'+n.obj_token+'/raw_content')};
 }
 async function createMarkdown({space_id,parent_node_token,title,markdown}){
  const converted=await docs.convert(markdown);
  const created=await createNode({space_id,parent_node_token,title,obj_type:'docx'});
  const n=created.node;
  if(!validId(n?.obj_token)||!validId(n?.node_token))throw Error('Wiki node creation unconfirmed; inspect the target tree before retrying.');
  try{
   const meta=await docs.info(n.obj_token);
   return {node:n,...await docs.insert(n.obj_token,converted,meta.document.revision_id)};
  }catch(e){throw Error('Wiki node '+n.node_token+' (document '+n.obj_token+') created; content write failed or unconfirmed. Inspect before retrying. '+e.message);}
 }
 async function append({node_token,markdown}){
  const n=await docNode(node_token);
  return {node:n,...await docs.append({document_id:n.obj_token,markdown})};
 }
 async function move({space_id,node_token,target_space_id,target_parent_token}){
  if(node_token===target_parent_token)throw Error('Cannot move a node into itself.');
  const source=await getNode({node_token});
  if(source.space_id!==space_id)throw Error('Source node does not belong to specified space.');
  await checkParent(target_space_id,target_parent_token);
  // The upstream API validates descendant cycles and container permissions.
  return api.call(nodes(space_id)+'/'+node_token+'/move',{method:'POST',body:{target_space_id,...(target_parent_token?{target_parent_token}:{})}});
 }
 async function rename({space_id,node_token,title,expected_title}){
  const source=await getNode({node_token});
  if(source.space_id!==space_id||source.title!==expected_title)throw Error('Node space or title changed; read current metadata before renaming.');
  return api.call(nodes(space_id)+'/'+node_token+'/update_title',{method:'POST',body:{title:name(title)}});
 }
 async function archive({space_id,parent_node_token,obj_type,obj_token}){
  await checkParent(space_id,parent_node_token);
  const r=await api.call(nodes(space_id)+'/move_docs_to_wiki',{method:'POST',body:{obj_type,obj_token,apply:false,...(parent_node_token?{parent_wiki_token:parent_node_token}:{})}});
  return {...r,status:r.task_id?'submitted':r.wiki_token?'completed':r.applied?'approval_requested':'unconfirmed',note:'This moves the original document, not a copy. Check task status or node metadata before retrying.'};
 }
 async function task({task_id}){return api.call('wiki/v2/tasks/'+task_id,{query:{task_type:'move'}});}
 return {listSpaces,getSpace,listNodes,getNode,tree,read,createNode,createMarkdown,append,move,rename,archive,task};
}

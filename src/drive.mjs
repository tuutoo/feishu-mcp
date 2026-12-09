const FILES='drive/v1/files';
const tokenPattern=/^[A-Za-z0-9_-]{1,200}$/;
const fileTypes=['doc','docx','sheet','bitable','mindnote','file','slides'];
const checkedName=name=>{
  if(typeof name!=='string'||!name.trim()||Buffer.byteLength(name,'utf8')>256)throw new Error('Name must contain 1-256 UTF-8 bytes.');
  return name;
};
const matchKey=value=>String(value).normalize('NFKC').toLocaleLowerCase('en-US');
function safeFile(file,folder){
  return {token:file.token,name:file.name,type:file.type,parent_token:file.parent_token??folder??null,url:file.url,created_time:file.created_time,modified_time:file.modified_time};
}
export function createDriveOperations(api){
  async function list({folder_token,page_size=100,page_token,order_by,direction}={}){
    if(page_token&&!folder_token)throw Error('Root listing without a folder token does not support pagination. Obtain the root folder token first.');
    return api.call(FILES,{query:{folder_token,page_size,page_token,order_by,direction}});
  }
  async function root(){return api.call('drive/explorer/v2/root_folder/meta');}
  async function search({query,folder_token,types,recursive=true,max_depth=5,max_pages=12,limit=50}){
    const keyword=matchKey(query.trim());
    if(!keyword)throw Error('A non-empty title keyword is required.');
    const wanted=types?new Set(types):null;
    const pending=[{folder:folder_token,depth:0}];
    const visited=new Set([folder_token??'ROOT']), seenFiles=new Set(), items=[], skipped=[];
    let pages=0, filesScanned=0, reason=null, depthLimited=false, errors=false;
    const deadline=Date.now()+20000;
    while(pending.length){
      if(pages>=max_pages){reason='page_budget';break;}
      if(Date.now()>=deadline){reason='time_budget';break;}
      const node=pending.shift();
      pages++;
      let result;
      try{result=await list({folder_token:node.folder,page_token:node.page,page_size:100});}
      catch(e){
        if(pages===1)throw e;
        skipped.push({folder_token:node.folder??null,reason:'listing_failed'});errors=true;continue;
      }
      if(!Array.isArray(result.files)&&result.files!=null)throw Error('Unexpected Drive list response.');
      for(const file of result.files??[]){
        if(!file||typeof file.token!=='string'||!tokenPattern.test(file.token))continue;
        filesScanned++;
        if(file.type==='folder'&&recursive&&!visited.has(file.token)){
          visited.add(file.token);
          if(node.depth<max_depth)pending.push({folder:file.token,depth:node.depth+1});
          else depthLimited=true;
        }
        if(!seenFiles.has(file.token)&&(!wanted||wanted.has(file.type))&&matchKey(file.name??'').includes(keyword)){
          seenFiles.add(file.token);
          items.push(safeFile(file,node.folder));
          if(items.length>=limit){reason='result_limit';break;}
        }
      }
      if(reason)break;
      if(result.has_more){
        if(!node.folder||typeof result.next_page_token!=='string'&&typeof result.page_token!=='string'){errors=true;skipped.push({folder_token:node.folder??null,reason:'pagination_unavailable'});continue;}
        const next=result.next_page_token??result.page_token;
        if(!next||node.page===next||(node.previous??[]).includes(next)){errors=true;skipped.push({folder_token:node.folder,reason:'pagination_cycle'});continue;}
        pending.unshift({...node,page:next,previous:[...(node.previous??[]),next]});
      }
    }
    return {items,search_mode:'app_accessible_title_contains',pages_scanned:pages,files_scanned:filesScanned,complete:!reason&&!errors&&!depthLimited,stop_reason:reason??(errors?'some_folders_unavailable':depthLimited?'depth_limit':null),skipped_folders:skipped,scope:{folder_token:folder_token??null,recursive,max_depth},note:'Only titles in the app-accessible directory tree are searched; not global or full-text search. Shortcuts are not followed.'};
  }
  async function createFolder({name,folder_token}){
    return api.call(FILES+'/create_folder',{method:'POST',body:{name:checkedName(name),folder_token:folder_token??''}});
  }
  async function copyFile({file_token,type,folder_token,name}){
    if(!fileTypes.includes(type))throw Error('Only supported non-folder file types can be copied.');
    return api.call(FILES+'/'+file_token+'/copy',{method:'POST',body:{type,folder_token,name:checkedName(name)}});
  }
  async function moveFile({file_token,type,folder_token}){
    if(file_token===folder_token)throw Error('Cannot move an item into itself.');
    if(![...fileTypes,'folder'].includes(type))throw Error('Unsupported move type.');
    const result=await api.call(FILES+'/'+file_token+'/move',{method:'POST',body:{type,folder_token}});
    return {...result,status:result.task_id?'submitted':'success',file_token,folder_token};
  }
  async function taskStatus({task_id}){return api.call(FILES+'/task_check',{query:{task_id}});}
  return {root,list,search,createFolder,copyFile,moveFile,taskStatus};
}

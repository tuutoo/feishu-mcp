const CONTACT='contact/v3',CHATS='im/v1/chats',MESSAGES='im/v1/messages';
const key=s=>{if(typeof s!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(s))throw Error('Invalid resource ID.');return s;};
const clean=o=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!==undefined));
const norm=s=>String(s??'').normalize('NFKC').toLocaleLowerCase('en-US');
const limited=(s,max)=>{if(typeof s!=='string'||!s.trim()||s.length>max)throw Error('Invalid or oversized text.');return s;};
const person=u=>clean({open_id:u.open_id,user_id:u.user_id,union_id:u.union_id,name:u.name,en_name:u.en_name,department_ids:u.department_ids,job_title:u.job_title,leader_user_id:u.leader_user_id});
const department=d=>clean({department_id:d.department_id,open_department_id:d.open_department_id,name:d.name,parent_department_id:d.parent_department_id,leader_user_id:d.leader_user_id,member_count:d.member_count});
function selectItems(result,fn){return {...result,items:(result.items??[]).map(fn)};}
function time(s){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(s)||!Number.isFinite(Date.parse(s)))throw Error('Use ISO 8601 timestamp with seconds and explicit offset.');
 return Math.floor(Date.parse(s)/1000);
}
function window(start,end){
 if((start===undefined)!==(end===undefined))throw Error('Supply both start and end.');
 if(start===undefined)return {};
 const a=time(start),b=time(end);
 if(a>=b||b-a>90*86400)throw Error('History window must increase and span at most 90 days.');
 return {start_time:String(a),end_time:String(b)};
}
function messageBody({text,title,paragraphs,locale='zh_cn'}){
 if((text===undefined)===(paragraphs===undefined))throw Error('Provide exactly one of text or paragraphs.');
 if(text!==undefined){
  if(title!==undefined)throw Error('Title requires rich paragraphs.');
  limited(text,10000);
  if(/<\s*at\b/i.test(text))throw Error('Mentions are not supported in this tool.');
  return {msg_type:'text',content:JSON.stringify({text})};
 }
 if(!Array.isArray(paragraphs)||!paragraphs.length||paragraphs.length>50)throw Error('Provide 1-50 paragraphs.');
 const content=paragraphs.map(p=>{
  if(!Array.isArray(p)||!p.length||p.length>20)throw Error('Provide 1-20 elements per paragraph.');
  return p.map(e=>{
   const text=limited(e.text,4000);
   if(e.tag==='text')return {tag:'text',text};
   if(e.tag==='a'){
    const u=new URL(e.href);if(u.protocol!=='https:'||u.username||u.password)throw Error('Only HTTPS links without credentials are supported.');
    return {tag:'a',text,href:u.href};
   }
   throw Error('Only text and link elements supported.');
  });
 });
 const serialized=JSON.stringify({[locale]:{title:title===undefined?'':limited(title,200),content}});
 if(Buffer.byteLength(serialized,'utf8')>25000)throw Error('Rich message exceeds 25 KB.');
 return {msg_type:'post',content:serialized};
}
function textOf(m){
 if(m.deleted||m.msg_type!=='text'&&m.msg_type!=='post')return '';
 let j;try{j=JSON.parse(m.body?.content??'');}catch{return '';}
 if(m.msg_type==='text')return typeof j.text==='string'?j.text:'';
 const parts=[];
 // Search visible text only, not JSON metadata, sender IDs or hidden URLs.
 function walk(x,depth=0){
  if(depth>10||!x||typeof x!=='object')return;
  if(typeof x.title==='string')parts.push(x.title);
  if((x.tag==='text'||x.tag==='a'||x.tag==='md')&&typeof x.text==='string')parts.push(x.text);
  if(Array.isArray(x))for(const v of x)walk(v,depth+1);
  else for(const k of ['content','zh_cn','en_us','ja_jp'])if(x[k])walk(x[k],depth+1);
 }
 walk(j);return parts.join('\n');
}
export function createCommunicationOperations(api){
 async function listDepartments({page_size=20,page_token}={}){return selectItems(await api.call(CONTACT+'/departments',{query:{department_id_type:'open_department_id',user_id_type:'open_id',page_size,page_token}}),department);}
 async function children({department_id,page_size=20,page_token}){return selectItems(await api.call(CONTACT+'/departments/'+key(department_id)+'/children',{query:{department_id_type:'open_department_id',user_id_type:'open_id',fetch_child:false,page_size,page_token}}),department);}
 async function getDepartment({department_id}){const r=await api.call(CONTACT+'/departments/'+key(department_id),{query:{department_id_type:'open_department_id',user_id_type:'open_id'}});return {department:department(r.department??{})};}
 async function listUsers({department_id,page_size=20,page_token}){return selectItems(await api.call(CONTACT+'/users/find_by_department',{query:{department_id:key(department_id),department_id_type:'open_department_id',user_id_type:'open_id',page_size,page_token}}),person);}
 async function getUser({user_id}){const r=await api.call(CONTACT+'/users/'+key(user_id),{query:{user_id_type:'open_id',department_id_type:'open_department_id'}});return {user:person(r.user??{})};}
 async function getChat({chat_id}){return api.call(CHATS+'/'+key(chat_id),{query:{user_id_type:'open_id'}});}
 async function searchChats({query,page_size=20,page_token}){return api.call(CHATS+'/search',{query:{query:limited(query,64),user_id_type:'open_id',page_size,page_token}});}
 async function members({chat_id,page_size=20,page_token}){return api.call(CHATS+'/'+key(chat_id)+'/members',{query:{member_id_type:'open_id',page_size,page_token}});}
 async function createChat({name,description,uuid}){
  return api.call(CHATS,{method:'POST',query:{user_id_type:'open_id',uuid},body:clean({name:limited(name,100),description,chat_type:'private',chat_mode:'group',external:false})});
 }
 async function listMessages({chat_id,page_size=20,page_token,start,end,sort_type='ByCreateTimeDesc'}){
  return api.call(MESSAGES,{query:{container_id_type:'chat',container_id:key(chat_id),page_size,page_token,...window(start,end),sort_type}});
 }
 async function searchMessages({chat_id,query,start,end,max_pages=5,limit=20}){
  const keyword=norm(limited(query,200).trim());window(start,end);
  let page_token,pages=0,scanned=0,stop_reason=null;
  const items=[],seen=new Set(),tokens=new Set(),deadline=Date.now()+20000;
  while(pages<max_pages){
   if(Date.now()>=deadline){stop_reason='time_budget';break;}
   const r=await listMessages({chat_id,start,end,page_size:50,page_token});pages++;
   if(!Array.isArray(r.items)&&r.items!=null)throw Error('Unexpected history response.');
   for(const m of r.items??[]){
    if(!m.message_id||seen.has(m.message_id))continue;
    seen.add(m.message_id);scanned++;
    const visible=textOf(m);
    if(norm(visible).includes(keyword)){
     items.push({message_id:m.message_id,msg_type:m.msg_type,create_time:m.create_time,sender:m.sender,text:visible.slice(0,12000)});
     if(items.length>=limit){stop_reason='result_limit';break;}
    }
   }
   if(stop_reason||!r.has_more)break;
   if(!r.page_token||tokens.has(r.page_token)){stop_reason='pagination_cycle_or_missing';break;}
   tokens.add(r.page_token);page_token=r.page_token;
   if(pages===max_pages)stop_reason='page_budget';
  }
  return {items,pages_scanned:pages,messages_scanned:scanned,complete:!stop_reason,stop_reason,note:'Searches visible text/post messages in one accessible chat only; not global search or attachment contents.'};
 }
 async function send({chat_id,uuid,...message}){
  return api.call(MESSAGES,{method:'POST',query:{receive_id_type:'chat_id'},body:clean({receive_id:key(chat_id),...messageBody(message),uuid})});
 }
 async function reply({message_id,uuid,reply_in_thread=false,...message}){
  return api.call(MESSAGES+'/'+key(message_id)+'/reply',{method:'POST',body:clean({...messageBody(message),reply_in_thread,uuid})});
 }
 return {listDepartments,children,getDepartment,listUsers,getUser,getChat,searchChats,members,createChat,listMessages,searchMessages,send,reply};
}

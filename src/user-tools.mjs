import {z} from 'zod';
import {documentTextResult} from './document-text.mjs';
import {createScheduleOperations} from './schedule.mjs';
import {createDriveOperations} from './drive.mjs';
const id=z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
const page={page_size:z.number().int().min(1).max(50).default(20),page_token:z.string().max(2000).optional()};
const definitions=[
 ['status','Check personal authorization for this exact MCP grant.',{},(_api,_args,ctx)=>ctx.oauth.identityStatus(ctx.clientId,ctx.grantKey)],
 ['profile','Read the personally authorized Lark identity.',{},api=>api.call('authen/v1/user_info').then(x=>({open_id:x.open_id,name:x.name}))],
 ['list_files','List personal-accessible Drive files; omit folder token for personal root.',{folder_token:id.optional(),...page},(api,args)=>createDriveOperations(api).list(args)],
 ['search_documents','Search documents accessible to the personal user using official document search; not guaranteed full-text coverage.',{query:z.string().trim().min(1).max(200),count:z.number().int().min(1).max(50).default(20),offset:z.number().int().min(0).max(1000).default(0)},(api,args)=>api.call('suite/docs-api/search/object',{method:'POST',body:{search_key:args.query,count:args.count,offset:args.offset}})],
 ['read_document','Read a Docx as the authorized user, not the application. Returns document_text, document_id and character_count.',{document_id:id},async(api,a)=>documentTextResult(a.document_id,await api.call('docx/v1/documents/'+a.document_id+'/raw_content'))],
 ['list_calendars','List calendars accessible to the authorized user.',{page_size:z.number().int().min(50).max(100).default(50),page_token:page.page_token},(api,a)=>createScheduleOperations(api).listCalendars(a)],
 ['list_calendar_events','List personal-accessible calendar events in a bounded ISO offset time window (max 90 days).',{calendar_id:z.string().regex(/^[A-Za-z0-9_@.+-]{1,300}$/),start:z.string().max(35),end:z.string().max(35),page_size:z.number().int().min(50).max(100).default(50),page_token:page.page_token},(api,a)=>createScheduleOperations(api).listEvents(a)],
 ['list_wiki_spaces','List knowledge spaces accessible to the personal user.',page,(api,a)=>api.call('wiki/v2/spaces',{query:a})],
 ['list_wiki_nodes','List immediate children of a personal-accessible Wiki space.',{space_id:z.string().regex(/^\d{1,30}$/),parent_node_token:id.optional(),...page},(api,a)=>{const {space_id,...query}=a;return api.call('wiki/v2/spaces/'+space_id+'/nodes',{query});}],
 ['list_tasks','List tasks of the personally authorized identity.',{...page,completed:z.boolean().optional()},(api,a)=>createScheduleOperations(api).listTasks(a)]
];
export function userCatalog(available){return definitions.map(([name])=>({name:'feishu_user_'+name,readOnly:true,destructive:false,available}));}
export function registerUserTools(server,{oauth,clientId,grantKey,policy,telemetry}){
 if(!oauth)return;
 const ctx={oauth,clientId,grantKey},api={call:(path,opts)=>oauth.call(clientId,grantKey,path,opts)};
 for(const [suffix,description,inputSchema,handler] of definitions){
  const name='feishu_user_'+suffix;
  if(!policy.enabled(name)||suffix!=='status'&&!oauth.linked(clientId,grantKey))continue;
  server.registerTool(name,{description,inputSchema,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true}},async args=>{
   const started=performance.now();let ok=false,category='tool_error';
   try{
    if(!policy.enabled(name)||suffix!=='status'&&!oauth.linked(clientId,grantKey)){category='blocked';throw Error('Personal tool disabled or grant revoked.');}
    const data=await handler(api,args,ctx),value=JSON.stringify(data);
    if(value.length>500000)throw Error('Result too large; reduce page size.');
    ok=true;return {content:[{type:'text',text:value}]};
   }catch(e){return {isError:true,content:[{type:'text',text:String(e.message||'Personal request failed')}]};}
   finally{telemetry.record(name,ok,Math.round(performance.now()-started),category);}
  });
 }
}

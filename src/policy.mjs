import {existsSync,readFileSync} from 'node:fs';
import {writePrivateState} from './private-state.mjs';
const groups={
 connection:['check_connection'],
 documents:['read_document','get_document_info','list_document_blocks','insert_document_image','replace_document_image','create_document','create_document_markdown','append_document_markdown','replace_document_block_text','find_replace_document_text','delete_document_blocks'],
 drive:['list_files','get_drive_root','search_files','get_drive_task_status','create_folder','copy_file','move_file'],
 wiki:['list_wiki_spaces','get_wiki_space','list_wiki_nodes','get_wiki_node','get_wiki_tree','read_wiki_document','get_wiki_task_status','create_wiki_node','create_wiki_document_markdown','append_wiki_document_markdown','move_wiki_node','rename_wiki_node','archive_document_to_wiki'],
 calendar:['list_calendars','get_calendar','list_calendar_events','get_calendar_event','create_calendar','create_calendar_event','update_calendar_event'],
 tasks:['list_tasks','get_task','list_tasklists','get_tasklist','list_tasklist_tasks','create_tasklist','create_task','update_task','set_task_completed'],
 sheets:['get_spreadsheet','list_worksheets','get_worksheet','read_sheet_range','batch_read_sheet_ranges','create_spreadsheet','create_worksheet','copy_worksheet','rename_worksheet','write_sheet_range','batch_write_sheet_ranges','append_sheet_rows'],
 base:['list_tables','list_fields','get_base','list_base_views','batch_get_records','search_records','get_record','create_base','create_base_table','create_base_field','batch_create_records','batch_update_records','create_record','update_record'],
 contacts:['list_departments','list_department_children','get_department','list_department_users','get_user'],
 messaging:['list_chats','list_messages','get_chat','search_chats','list_chat_members','search_chat_messages','get_message','create_chat','send_rich_message','reply_message','reply_rich_message','send_message'],
 files:['download_file','get_import_status','get_export_status','download_export','upload_file','import_file','create_import_task','create_export_task']
};
const lookup=new Map(Object.entries(groups).flatMap(([group,names])=>names.map(n=>['feishu_'+n,group])));
export function classify(name){return name.startsWith('feishu_user_')?'personal':lookup.get(name)??'other';}
export function createPolicy({statePath,catalog,allowWrite}){
 const known=new Map(catalog.map(t=>[t.name,{...t,group:classify(t.name)}]));
 const modules=[...new Set([...known.values()].map(t=>t.group))].sort();
 const empty=()=>({revision:0,disabled:[],modules:{}});
 function validate(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['revision','disabled','modules'].includes(k))||!Number.isSafeInteger(value.revision)||value.revision<0||!Array.isArray(value.disabled)||value.disabled.length>known.size||new Set(value.disabled).size!==value.disabled.length||value.disabled.some(n=>!known.has(n))||!value.modules||typeof value.modules!=='object'||Array.isArray(value.modules))throw Error('Invalid tool policy.');
  const m={};
  for(const [k,v] of Object.entries(value.modules)){
   if(!modules.includes(k)||!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(x=>!['read','write'].includes(x))||typeof v.read!=='boolean'||typeof v.write!=='boolean')throw Error('Invalid module policy.');
   m[k]={read:v.read,write:v.write};
  }
  return {revision:value.revision,disabled:[...value.disabled].sort(),modules:m};
 }
 let state=existsSync(statePath)?validate(JSON.parse(readFileSync(statePath,'utf8'))):empty();
 function enabled(name){
  const t=known.get(name);if(!t||t.available===false||state.disabled.includes(name)||(!t.readOnly&&!allowWrite))return false;
  return state.modules[t.group]?.[t.readOnly?'read':'write']!==false;
 }
 function snapshot(){return {policy:structuredClone(state),allowWrite,groups:modules,tools:[...known.values()].map(t=>({...t,enabled:enabled(t.name)}))};}
 function update(input){
  const candidate=validate(input);
  if(candidate.revision!==state.revision)throw Error('Policy revision conflict. Refresh and retry.');
  if(candidate.revision===Number.MAX_SAFE_INTEGER)throw Error('Policy revision limit reached.');
  candidate.revision++;
  writePrivateState(statePath,JSON.stringify(candidate));
  state=candidate;return snapshot();
 }
 return {enabled,snapshot,update};
}
export function createTelemetry(cap=200){
 const events=[],counts=new Map(),startedAt=new Date().toISOString();
 function record(tool,ok,durationMs,category=''){
  const previous=counts.get(tool)??{calls:0,errors:0,totalMs:0};
  previous.calls++;if(!ok)previous.errors++;previous.totalMs+=durationMs;counts.set(tool,previous);
  events.unshift({at:new Date().toISOString(),tool,ok,durationMs,category:ok?'':category==='blocked'?'blocked':'tool_error'});if(events.length>cap)events.pop();
 }
 function snapshot(){return {startedAt,calls:[...counts.values()].reduce((n,x)=>n+x.calls,0),errors:[...counts.values()].reduce((n,x)=>n+x.errors,0),byTool:[...counts].map(([tool,c])=>({tool,calls:c.calls,errors:c.errors,averageMs:Math.round(c.totalMs/c.calls)})),events:structuredClone(events)};}
 return {record,snapshot};
}

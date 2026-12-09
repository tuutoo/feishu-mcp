const CAL='calendar/v4/calendars', TASK='task/v2/tasks', LIST='task/v2/tasklists';
const seg=s=>{if(typeof s!=='string'||!s.length||s.length>300||!/^[A-Za-z0-9_@.+-]+$/.test(s)||s==='.'||s==='..')throw Error('Invalid resource ID.');return encodeURIComponent(s);};
const cal=c=>CAL+'/'+seg(c), ev=(c,e)=>cal(c)+'/events'+(e?'/'+seg(e):'');
const task=t=>TASK+'/'+seg(t), list=t=>LIST+'/'+seg(t);
const clean=o=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!==undefined));
const title=s=>{if(typeof s!=='string'||!s.trim()||s.length>200)throw Error('Title must contain 1-200 characters.');return s;};
function dateMs(s){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s))throw Error('Use YYYY-MM-DD for all-day dates.');
 const ms=Date.parse(s+'T00:00:00Z');
 if(!Number.isFinite(ms)||ms<=0||new Date(ms).toISOString().slice(0,10)!==s)throw Error('Invalid date.');
 return ms;
}
function momentMs(s){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(s))throw Error('Use ISO 8601 date/time with seconds and explicit UTC offset or Z.');
 dateMs(s.slice(0,10));const ms=Date.parse(s);
 if(!Number.isFinite(ms)||ms<=0)throw Error('Invalid timestamp.');
 return ms;
}
function zone(s){if(s===undefined)return undefined;try{new Intl.DateTimeFormat('en',{timeZone:s});return s;}catch{throw Error('Invalid IANA timezone.');}}
function eventTimes(start,end,timezone){
 const all=/^\d{4}-\d{2}-\d{2}$/.test(start);
 if(all!==/^\d{4}-\d{2}-\d{2}$/.test(end))throw Error('Start and end must both be dates or both be timed values.');
 const a=all?dateMs(start):momentMs(start),b=all?dateMs(end):momentMs(end);
 if(a>=b)throw Error('Event end must be later than start (all-day end is exclusive).');
 const z=zone(timezone);
 return all?{start_time:{date:start},end_time:{date:end}}:{start_time:clean({timestamp:String(a/1000),timezone:z}),end_time:clean({timestamp:String(b/1000),timezone:z})};
}
function taskTime(s){
 if(s===null)return null;
 if(s===undefined)return undefined;
 const all=/^\d{4}-\d{2}-\d{2}$/.test(s);
 return {timestamp:String(all?dateMs(s):momentMs(s)),is_all_day:all};
}
function validTaskTimes(start,due){
 if(start&&due&&Number(start.timestamp)>0&&Number(due.timestamp)>0&&(start.is_all_day!==due.is_all_day||Number(start.timestamp)>Number(due.timestamp)))throw Error('Task start must not exceed due and both must use the same date/time precision.');
}
export function createScheduleOperations(api){
 async function listCalendars({page_size=50,page_token}={}){return api.call(CAL,{query:{page_size,page_token}});}
 async function getCalendar({calendar_id}){return api.call(cal(calendar_id));}
 async function createCalendar({summary,description}){return api.call(CAL,{method:'POST',body:clean({summary:title(summary),description})});}
 async function listEvents({calendar_id,start,end,page_size=50,page_token}){
  const a=momentMs(start),b=momentMs(end);if(a>=b||b-a>90*86400000)throw Error('Choose an increasing event query window of at most 90 days.');
  return api.call(ev(calendar_id),{query:{start_time:String(a/1000),end_time:String(b/1000),page_size,page_token}});
 }
 async function getEvent({calendar_id,event_id}){return api.call(ev(calendar_id,event_id));}
 async function createEvent({calendar_id,summary,description,start,end,timezone,location,free_busy_status,client_token}){
  const body=clean({summary:title(summary),description,...eventTimes(start,end,timezone),location:location===undefined?undefined:{name:location},free_busy_status,need_notification:false});
  return api.call(ev(calendar_id),{method:'POST',query:{idempotency_key:client_token},body});
 }
 async function updateEvent({calendar_id,event_id,expected_summary,summary,description,start,end,timezone,location,free_busy_status}){
  if((start===undefined)!==(end===undefined))throw Error('Supply both start and end when changing event time.');
  if(timezone!==undefined&&start===undefined)throw Error('Timezone requires start and end.');
  const changes=clean({summary:summary===undefined?undefined:title(summary),description,...(start===undefined?{}:eventTimes(start,end,timezone)),location:location===undefined?undefined:{name:location},free_busy_status});
  if(!Object.keys(changes).length)throw Error('No event changes supplied.');
  const r=await getEvent({calendar_id,event_id}),current=r.event;
  if(!current||current.summary!==expected_summary)throw Error('Event title changed or event unavailable. Read current event before updating.');
  if(current.recurrence)throw Error('Recurring event edits are not supported.');
  return api.call(ev(calendar_id,event_id),{method:'PATCH',body:{...changes,need_notification:false}});
 }
 async function listTasks({page_size=20,page_token,completed}={}){return api.call(TASK,{query:{page_size,page_token,completed,type:'my_tasks',user_id_type:'open_id'}});}
 async function getTask({task_guid}){return api.call(task(task_guid),{query:{user_id_type:'open_id'}});}
 async function listTasklists({page_size=20,page_token}={}){return api.call(LIST,{query:{page_size,page_token,user_id_type:'open_id'}});}
 async function getTasklist({tasklist_guid}){return api.call(list(tasklist_guid),{query:{user_id_type:'open_id'}});}
 async function listTasklistTasks({tasklist_guid,page_size=20,page_token,completed}){return api.call(list(tasklist_guid)+'/tasks',{query:{page_size,page_token,completed,user_id_type:'open_id'}});}
 async function createTasklist({name}){return api.call(LIST,{method:'POST',query:{user_id_type:'open_id'},body:{name:title(name)}});}
 async function createTask({summary,description,start,due,tasklist_guid,client_token,reminder_minutes}){
  const st=taskTime(start),du=taskTime(due);validTaskTimes(st,du);
  if(reminder_minutes!==undefined&&!du)throw Error('A due time is required for a reminder.');
  return api.call(TASK,{method:'POST',query:{user_id_type:'open_id'},body:clean({summary:title(summary),description,start:st,due:du,tasklists:tasklist_guid?[{tasklist_guid}]:undefined,client_token,reminders:reminder_minutes===undefined?undefined:[{relative_fire_minute:reminder_minutes}]})});
 }
 async function updateTask({task_guid,expected_summary,summary,description,start,due}){
  const changes=clean({summary:summary===undefined?undefined:title(summary),description,start:taskTime(start),due:taskTime(due)});
  if(!Object.keys(changes).length)throw Error('No task changes supplied.');
  const r=await getTask({task_guid}),current=r.task;
  if(!current||current.summary!==expected_summary)throw Error('Task title changed or task unavailable. Read current task before updating.');
  if(current.repeat_rule)throw Error('Recurring task edits are not supported.');
  validTaskTimes('start' in changes?changes.start:current.start,'due' in changes?changes.due:current.due);
  return api.call(task(task_guid),{method:'PATCH',query:{user_id_type:'open_id'},body:{task:changes,update_fields:Object.keys(changes)}});
 }
 async function completeTask({task_guid,completed}){
  const r=await getTask({task_guid});if(!r.task)throw Error('Task unavailable.');
  if(r.task.repeat_rule)throw Error('Recurring task completion may create another task; use the Lark UI.');
  if((Number(r.task.completed_at??0)>0)===completed)return {...r,unchanged:true};
  return api.call(task(task_guid),{method:'PATCH',query:{user_id_type:'open_id'},body:{task:{completed_at:completed?String(Date.now()):'0'},update_fields:['completed_at']}});
 }
 return {listCalendars,getCalendar,createCalendar,listEvents,getEvent,createEvent,updateEvent,listTasks,getTask,listTasklists,getTasklist,listTasklistTasks,createTasklist,createTask,updateTask,completeTask};
}

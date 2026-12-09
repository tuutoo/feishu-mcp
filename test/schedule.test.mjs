import test from 'node:test';
import assert from 'node:assert/strict';
import {createScheduleOperations} from '../src/schedule.mjs';
import {registerTools} from '../src/tools.mjs';
const calendar_id='lark.example@group.calendar.larksuite.com';
const start='2026-12-09T09:00:00+08:00',end='2026-12-09T10:00:00+08:00';
function mock(current={}){
 const calls=[];const ops=createScheduleOperations({call:async(path,opts)=>{calls.push({path,opts});return current;}});
 return {calls,ops};
}
test('Calendar paths encode IDs, event windows are bounded and use seconds',async()=>{
 const {calls,ops}=mock();
 await ops.listCalendars();await ops.getCalendar({calendar_id});
 await ops.listEvents({calendar_id,start,end,page_token:'next'});
 assert.equal(calls[0].opts.query.page_size,50);
 assert.equal(calls[1].path,'calendar/v4/calendars/'+encodeURIComponent(calendar_id));
 assert.equal(calls[2].opts.query.start_time,String(Date.parse(start)/1000));
 assert.equal(calls[2].opts.query.page_token,'next');
 await assert.rejects(ops.getCalendar({calendar_id:'../tasks'}),/Invalid resource/);
 await assert.rejects(ops.listEvents({calendar_id,start,end:'2027-06-01T10:00:00+08:00'}),/90 days/);
 await assert.rejects(ops.listEvents({calendar_id,start:end,end:start}),/increasing/);
 assert.equal(calls.length,3);
});
test('Calendar creation and timed/all-day events use native request body',async()=>{
 const {calls,ops}=mock();
 await ops.createCalendar({summary:'Test'});
 await ops.createEvent({calendar_id,summary:'Meeting',start,end,timezone:'Asia/Shanghai',location:'Room',client_token:'a'.repeat(36)});
 await ops.createEvent({calendar_id,summary:'Holiday',start:'2026-12-09',end:'2026-12-10'});
 assert.deepEqual(calls[0].opts.body,{summary:'Test'});
 assert.equal(calls[1].opts.body.start_time.timestamp,String(Date.parse(start)/1000));
 assert.equal(calls[1].opts.body.start_time.timezone,'Asia/Shanghai');
 assert.equal(calls[1].opts.query.idempotency_key,'a'.repeat(36));
 assert.equal(calls[1].opts.body.need_notification,false);
 assert.equal(calls[1].opts.body.attendees,undefined);
 assert.deepEqual(calls[2].opts.body.start_time,{date:'2026-12-09'});
 for(const args of [{start:'2026-02-30',end:'2026-03-02'},{start:'2026-12-09T09:00:00',end},{start:'2026-12-09',end},{start,end:start},{start,end,timezone:'Invalid/Zone'}])await assert.rejects(ops.createEvent({calendar_id,summary:'bad',...args}));
 assert.equal(calls.length,3);
});
test('Event update checks title and recurrence; only sends specified fields',async()=>{
 const {calls,ops}=mock({event:{summary:'Old'}});
 await ops.updateEvent({calendar_id,event_id:'event_0',expected_summary:'Old',summary:'New'});
 assert.deepEqual(calls[1].opts.body,{summary:'New',need_notification:false});
 await assert.rejects(ops.updateEvent({calendar_id,event_id:'event_0',expected_summary:'Wrong',summary:'New'}),/title changed/);
 await assert.rejects(ops.updateEvent({calendar_id,event_id:'event_0',expected_summary:'Old',start}),/both/);
 await assert.rejects(ops.updateEvent({calendar_id,event_id:'event_0',expected_summary:'Old'}),/No event/);
 await assert.rejects(mock({event:{summary:'Old',recurrence:'FREQ=DAILY'}}).ops.updateEvent({calendar_id,event_id:'event_0',expected_summary:'Old',summary:'new'}),/Recurring/);
});
test('Tasklist and task creation, time milliseconds, reminder and scope',async()=>{
 const {calls,ops}=mock();
 await ops.createTasklist({name:'List'});
 await ops.createTask({summary:'Task',start,due:end,tasklist_guid:'list-guid',client_token:'token',reminder_minutes:15});
 await ops.createTask({summary:'Day',due:'2026-12-09'});
 await ops.listTasks({completed:false});
 await ops.listTasklistTasks({tasklist_guid:'list-guid',completed:true,page_token:'p'});
 assert.deepEqual(calls[0].opts.body,{name:'List'});
 assert.deepEqual(calls[1].opts.body.start,{timestamp:String(Date.parse(start)),is_all_day:false});
 assert.deepEqual(calls[1].opts.body.tasklists,[{tasklist_guid:'list-guid'}]);
 assert.deepEqual(calls[1].opts.body.reminders,[{relative_fire_minute:15}]);
 assert.deepEqual(calls[2].opts.body.due,{timestamp:String(Date.parse('2026-12-09T00:00:00Z')),is_all_day:true});
 assert.equal(calls[3].opts.query.type,'my_tasks');assert.equal(calls[3].opts.query.completed,false);
 assert.equal(calls[4].path,'task/v2/tasklists/list-guid/tasks');
 await assert.rejects(ops.createTask({summary:'bad',start:end,due:start}),/must not exceed/);
 await assert.rejects(ops.createTask({summary:'bad',start,due:'2026-12-09'}),/precision/);
 await assert.rejects(ops.createTask({summary:'bad',reminder_minutes:5}),/due time/);
});
test('Task update preserves unspecified fields, validates effective times, supports null clear',async()=>{
 const {calls,ops}=mock({task:{summary:'Old',start:{timestamp:String(Date.parse(start)),is_all_day:false},due:{timestamp:String(Date.parse(end)),is_all_day:false}}});
 await ops.updateTask({task_guid:'t',expected_summary:'Old',description:'new',due:null});
 assert.deepEqual(calls[1].opts.body,{task:{description:'new',due:null},update_fields:['description','due']});
 await assert.rejects(ops.updateTask({task_guid:'t',expected_summary:'Old',due:'2026-12-08T10:00:00+08:00'}),/must not exceed/);
 await assert.rejects(ops.updateTask({task_guid:'t',expected_summary:'wrong',summary:'new'}),/title changed/);
 await assert.rejects(mock({task:{summary:'Old',repeat_rule:'FREQ=DAILY'}}).ops.updateTask({task_guid:'t',expected_summary:'Old',summary:'new'}),/Recurring/);
});
test('Complete and reopen are explicit, no duplicate completion or recurring side effects',async()=>{
 let m=mock({task:{completed_at:'0'}});
 await m.ops.completeTask({task_guid:'t',completed:true});assert.ok(Number(m.calls[1].opts.body.task.completed_at)>0);
 assert.deepEqual(m.calls[1].opts.body.update_fields,['completed_at']);
 m=mock({task:{completed_at:'123'}});
 assert.equal((await m.ops.completeTask({task_guid:'t',completed:true})).unchanged,true);
 assert.equal(m.calls.length,1);
 await m.ops.completeTask({task_guid:'t',completed:false});assert.equal(m.calls[2].opts.body.task.completed_at,'0');
 await assert.rejects(mock({task:{repeat_rule:'FREQ=DAILY'}}).ops.completeTask({task_guid:'t',completed:true}),/Recurring/);
});
test('Schedule tool registration is write-gated and destructive changes labeled',()=>{
 for(const write of [false,true]){
  const tools=new Map();registerTools({registerTool:(name,opts)=>tools.set(name,opts)},{},write);
  assert.equal(tools.size,write?99:52);
  for(const key of ['feishu_list_calendars','feishu_get_task','feishu_list_tasklist_tasks'])assert.ok(tools.has(key));
  for(const key of ['feishu_create_calendar','feishu_create_calendar_event','feishu_update_calendar_event','feishu_create_task','feishu_create_tasklist','feishu_update_task','feishu_set_task_completed'])assert.equal(tools.has(key),write);
  if(write)for(const key of ['feishu_update_calendar_event','feishu_update_task','feishu_set_task_completed'])assert.equal(tools.get(key).annotations.destructiveHint,true);
  assert.ok(![...tools.keys()].some(k=>k.includes('delete')&&k!=='feishu_delete_document_blocks'));
 }
});

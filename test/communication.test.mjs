import test from 'node:test';
import assert from 'node:assert/strict';
import {createCommunicationOperations} from '../src/communication.mjs';
import {registerTools} from '../src/tools.mjs';
function mock(response={}){
 const calls=[];return {calls,ops:createCommunicationOperations({call:async(path,opts)=>{calls.push({path,opts});return response;}})};
}
test('contacts use scoped IDs and return only basic organization fields',async()=>{
 const {calls,ops}=mock({items:[{name:'A',open_id:'ou_1',email:'private@example.com',mobile:'123'}],user:{name:'A',open_id:'ou_1',mobile:'123'},department:{name:'D',open_department_id:'od_1'}});
 const users=await ops.listUsers({department_id:'od_1'});
 assert.deepEqual(users.items,[{name:'A',open_id:'ou_1'}]);
 assert.deepEqual((await ops.getUser({user_id:'ou_1'})).user,{name:'A',open_id:'ou_1'});
 await ops.listDepartments();await ops.children({department_id:'0'});await ops.getDepartment({department_id:'od_1'});
 assert.equal(calls[0].opts.query.department_id_type,'open_department_id');
 assert.equal(calls[3].path,'contact/v3/departments/0/children');
 assert.equal(calls[3].opts.query.fetch_child,false);
 await assert.rejects(ops.getUser({user_id:'../other'}),/Invalid resource/);
});
test('group creation is private, internal and never invites members',async()=>{
 const {calls,ops}=mock();
 await ops.createChat({name:'Test',description:'Isolated',uuid:'stable-id'});
 assert.deepEqual(calls[0].opts.body,{name:'Test',description:'Isolated',chat_type:'private',chat_mode:'group',external:false});
 assert.equal(calls[0].opts.query.uuid,'stable-id');
 await ops.getChat({chat_id:'oc_1'});await ops.searchChats({query:'Test'});await ops.members({chat_id:'oc_1'});
 assert.equal(calls[2].path,'im/v1/chats/search');
 assert.equal(calls[3].opts.query.member_id_type,'open_id');
});
test('rich send and reply serialize only safe text and link elements',async()=>{
 const {calls,ops}=mock();
 await ops.send({chat_id:'oc_1',title:'Test',paragraphs:[[{tag:'text',text:'hello'},{tag:'a',text:'link',href:'https://example.com/'}]],uuid:'stable'});
 assert.equal(calls[0].opts.body.msg_type,'post');
 assert.equal(calls[0].opts.body.receive_id,'oc_1');
 assert.deepEqual(JSON.parse(calls[0].opts.body.content),{zh_cn:{title:'Test',content:[[{tag:'text',text:'hello'},{tag:'a',text:'link',href:'https://example.com/'}]]}});
 await ops.reply({message_id:'om_1',text:'reply',reply_in_thread:true});
 assert.equal(calls[1].path,'im/v1/messages/om_1/reply');
 assert.equal(calls[1].opts.body.reply_in_thread,true);
 for(const p of [[{tag:'at',text:'all'}],[{tag:'a',text:'bad',href:'http://example.com'}],[{tag:'a',text:'bad',href:'https://user:pass@example.com'}]])await assert.rejects(ops.send({chat_id:'oc_1',paragraphs:[p]}));
 await assert.rejects(ops.reply({message_id:'om_1',text:'<at user_id="all">all</at>'}),/Mentions/);
 await assert.rejects(ops.send({chat_id:'oc_1',text:'x',paragraphs:[]}),/exactly one/);
 assert.equal(calls.length,2);
});
test('history time windows and sort use native seconds',async()=>{
 const {calls,ops}=mock();
 await ops.listMessages({chat_id:'oc_1',start:'2026-12-01T00:00:00+08:00',end:'2026-12-02T00:00:00+08:00'});
 assert.equal(calls[0].opts.query.start_time,String(Date.parse('2026-12-01T00:00:00+08:00')/1000));
 assert.equal(calls[0].opts.query.container_id_type,'chat');
 await assert.rejects(ops.listMessages({chat_id:'oc_1',start:'2026-12-01T00:00:00+08:00'}),/both/);
 await assert.rejects(ops.listMessages({chat_id:'oc_1',start:'2026-12-01T00:00:00',end:'2026-12-02T00:00:00'}),/explicit offset/);
 await assert.rejects(ops.listMessages({chat_id:'oc_1',start:'2026-01-01T00:00:00Z',end:'2026-12-02T00:00:00Z'}),/90 days/);
});
const msg=(id,type,body,extra={})=>({message_id:id,msg_type:type,body:{content:JSON.stringify(body)},...extra});
test('history search matches visible text and rich posts, not hidden URL or deleted text',async()=>{
 let count=0;
 const ops=createCommunicationOperations({call:async()=>++count===1?{items:[msg('1','text',{text:'HELLO'}),msg('2','post',{title:'Title',content:[[{tag:'a',text:'Link',href:'https://hello.example'}]]}),msg('3','text',{text:'hello'},{deleted:true})],has_more:true,page_token:'p'}:{items:[msg('4','post',{zh_cn:{title:'Hello title',content:[[{tag:'text',text:'body'}]]}}),msg('1','text',{text:'hello'})],has_more:false}});
 const r=await ops.searchMessages({chat_id:'oc_1',query:'hello'});
 assert.deepEqual(r.items.map(x=>x.message_id),['1','4']);assert.equal(r.complete,true);assert.equal(r.messages_scanned,4);
});
test('history search reports incomplete scan budgets and pagination cycles',async()=>{
 const ops=createCommunicationOperations({call:async()=>({items:[msg('1','text',{text:'hit'})],has_more:true,page_token:'p'})});
 assert.equal((await ops.searchMessages({chat_id:'oc_1',query:'miss',max_pages:1})).stop_reason,'page_budget');
 assert.equal((await ops.searchMessages({chat_id:'oc_1',query:'miss'})).stop_reason,'pagination_cycle_or_missing');
 assert.equal((await ops.searchMessages({chat_id:'oc_1',query:'hit',limit:1})).stop_reason,'result_limit');
});
test('communication tools are registered and writes gated',()=>{
 for(const write of [false,true]){
  const tools=new Map();registerTools({registerTool:(name,opts)=>tools.set(name,opts)},{},write);
  assert.equal(tools.size,write?98:52);
  assert.ok(tools.has('feishu_search_chat_messages'));
  for(const n of ['feishu_create_chat','feishu_send_rich_message','feishu_reply_message','feishu_reply_rich_message'])assert.equal(tools.has(n),write);
 }
});

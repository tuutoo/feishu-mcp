const V3='sheets/v3/spreadsheets',V2='sheets/v2/spreadsheets';
const MAX_CELLS=10000,MAX_BYTES=500000;
const safeId=s=>{if(typeof s!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(s))throw Error('Invalid spreadsheet or sheet ID.');return s;};
const path=(v,t)=>v+'/'+safeId(t);
const column=s=>[...s].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);
function title(s,max=100,tab=true){
 if(typeof s!=='string'||!s.trim()||s.length>max||(tab&&/[\/\\?*\[\]:]/.test(s)))throw Error('Invalid spreadsheet or worksheet title.');
 return s;
}
export function parseRange(s){
 const m=typeof s==='string'&&/^([A-Za-z0-9_-]{1,200})!([A-Z]{1,3})([1-9]\d{0,6})(?::([A-Z]{1,3})([1-9]\d{0,6}))?$/.exec(s);
 if(!m)throw Error('Use explicit sheet ID and bounded uppercase A1 range, e.g. abc123!A1:C10.');
 const a=column(m[2]),b=column(m[4]??m[2]),r=Number(m[3]),e=Number(m[5]??m[3]);
 const rows=e-r+1,cols=b-a+1;
 if(rows<1||cols<1||b>13000||e>5000000||rows>5000||cols>100||rows*cols>MAX_CELLS)throw Error('Range exceeds limits or is reversed (5000 rows, 100 columns, 10000 cells).');
 return {sheet:m[1],a,b,r,e,rows,cols,cells:rows*cols};
}
function canonicalRange(s){parseRange(s);return s.includes(':')?s:s+':'+s.split('!')[1];}
function checkCell(v){
 if(v===null||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)||typeof v==='string'&&v.length<=40000)return;
 if(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===2&&v.type==='formula'&&typeof v.text==='string'&&v.text.startsWith('=')&&v.text.length<=40000)return;
 throw Error('Cells must be text, finite number, boolean, null, or explicit formula object; mentions and other objects are unsupported.');
}
function writeRange(range,values,append=false){
 const r=parseRange(range);
 if(!Array.isArray(values)||!values.length||values.length>5000||!Array.isArray(values[0])||!values[0].length||values[0].length>100)throw Error('Provide a nonempty rectangular matrix of up to 5000 rows and 100 columns.');
 const width=values[0].length;
 if(values.some(row=>!Array.isArray(row)||row.length!==width))throw Error('Ragged matrices are not accepted.');
 if(width!==r.cols||(!append&&values.length!==r.rows))throw Error('Matrix must exactly match range dimensions (append requires matching width).');
 if(values.length*width>MAX_CELLS)throw Error('Write exceeds 10000 cells.');
 for(const row of values)for(const v of row)checkCell(v);
 return {range:canonicalRange(range),values};
}
function bound(items){
 if(!Array.isArray(items)||!items.length||items.length>20)throw Error('Provide 1-20 ranges.');
 if(items.reduce((n,r)=>n+parseRange(typeof r==='string'?r:r.range).cells,0)>MAX_CELLS)throw Error('Total range size exceeds 10000 cells.');
 if(Buffer.byteLength(JSON.stringify(items),'utf8')>MAX_BYTES)throw Error('Batch payload exceeds 500 KB.');
}
function rejectOverlap(items){
 const ranges=items.map(x=>parseRange(x.range));
 for(let i=0;i<ranges.length;i++)for(let j=0;j<i;j++){
  const x=ranges[i],y=ranges[j];
  if(x.sheet===y.sheet&&x.a<=y.b&&y.a<=x.b&&x.r<=y.e&&y.r<=x.e)throw Error('Overlapping write ranges are not allowed.');
 }
}
export function createSheetsOperations(api){
 const v3=t=>path(V3,t),v2=t=>path(V2,t);
 // Serialize writes per workbook within this server process, including append.
 const queues=new Map();
 async function serial(t,fn){
  const prior=queues.get(t)??Promise.resolve();
  const next=prior.catch(()=>{}).then(fn);queues.set(t,next);
  try{return await next;}finally{if(queues.get(t)===next)queues.delete(t);}
 }
 const render=(value_render_option,date_time_render_option)=>({valueRenderOption:value_render_option,dateTimeRenderOption:date_time_render_option,user_id_type:'open_id'});
 async function create({title:label,folder_token}){return api.call(V3,{method:'POST',body:{title:title(label,255,false),...(folder_token?{folder_token:safeId(folder_token)}:{})}});}
 async function info({spreadsheet_token:t}){const r=await api.call(v3(t));const b=r.spreadsheet;if(b&&b.token&&!b.spreadsheet_token)return {...r,spreadsheet:{...b,spreadsheet_token:b.token}};return r;}
 async function list({spreadsheet_token:t}){return api.call(v3(t)+'/sheets/query');}
 async function get({spreadsheet_token:t,sheet_id}){return api.call(v3(t)+'/sheets/'+safeId(sheet_id));}
 async function structure(t,request){return serial(t,()=>api.call(v2(t)+'/sheets_batch_update',{method:'POST',body:{requests:[request]}}));}
 async function add({spreadsheet_token:t,title:label,index}){return structure(t,{addSheet:{properties:{title:title(label),...(index!==undefined?{index}:{})}}});}
 async function copy({spreadsheet_token:t,sheet_id,title:label}){return structure(t,{copySheet:{source:{sheetId:safeId(sheet_id)},destination:{title:title(label)}}});}
 async function rename({spreadsheet_token:t,sheet_id,expected_title,title:label}){
  const newTitle=title(label);
  return serial(t,async()=>{
   const result=await get({spreadsheet_token:t,sheet_id});
   if((result.sheet??result).title!==expected_title)throw Error('Worksheet title changed; read current sheet before renaming.');
   return api.call(v2(t)+'/sheets_batch_update',{method:'POST',body:{requests:[{updateSheet:{properties:{sheetId:sheet_id,title:newTitle}}}]}});
  });
 }
 async function read({spreadsheet_token:t,range,value_render_option,date_time_render_option}){
  return api.call(v2(t)+'/values/'+encodeURIComponent(canonicalRange(range)),{query:render(value_render_option,date_time_render_option)});
 }
 async function batchRead({spreadsheet_token:t,ranges,value_render_option,date_time_render_option}){
  bound(ranges);return api.call(v2(t)+'/values_batch_get',{query:{ranges:ranges.map(canonicalRange).join(','),...render(value_render_option,date_time_render_option)}});
 }
 async function write({spreadsheet_token:t,range,values}){
  const valueRange=writeRange(range,values);bound([valueRange]);
  return serial(t,()=>api.call(v2(t)+'/values',{method:'PUT',body:{valueRange}}));
 }
 async function batchWrite({spreadsheet_token:t,ranges}){
  const valueRanges=ranges.map(x=>writeRange(x.range,x.values));bound(valueRanges);rejectOverlap(valueRanges);
  return serial(t,()=>api.call(v2(t)+'/values_batch_update',{method:'POST',body:{valueRanges}}));
 }
 async function append({spreadsheet_token:t,range,values}){
  const valueRange=writeRange(range,values,true);bound([valueRange]);
  try{return await serial(t,()=>api.call(v2(t)+'/values_append',{method:'POST',query:{insertDataOption:'INSERT_ROWS'},body:{valueRange}}));}
  catch(e){throw Error('Append failed or is unconfirmed. Read target sheet before retrying to avoid duplicate rows. '+e.message);}
 }
 return {create,info,list,get,add,copy,rename,read,batchRead,write,batchWrite,append};
}

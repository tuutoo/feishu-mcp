const APPS='bitable/v1/apps';
const tablePath=(app,table)=>APPS+'/'+app+'/tables/'+table;
const fieldsOk=fields=>{
 if(!fields||typeof fields!=='object'||Array.isArray(fields)||!Object.keys(fields).length||Object.keys(fields).length>100)throw Error('Provide 1-100 named fields.');
 if(Buffer.byteLength(JSON.stringify(fields),'utf8')>200000)throw Error('Record fields exceed 200 KB.');
 return fields;
};
const unique=ids=>{if(new Set(ids).size!==ids.length)throw Error('Duplicate record IDs are not allowed.');};
const bounded=records=>{if(!Array.isArray(records)||records.length<1||records.length>100)throw Error('Provide 1-100 records per call.');if(Buffer.byteLength(JSON.stringify(records),'utf8')>500000)throw Error('Batch exceeds 500 KB.');};
const checkName=s=>{if(typeof s!=='string'||!s.trim()||s.length>100)throw Error('Name must contain 1-100 characters.');return s;};
function fieldDef({field_name,type,property,description}){
 return {field_name:checkName(field_name),type,...(property!==undefined?{property}:{}),...(description!==undefined?{description}:{})};
}
export function createBaseOperations(api){
 async function createBase({name,folder_token,time_zone}){
  return api.call(APPS,{method:'POST',body:{name:checkName(name),...(folder_token?{folder_token}:{}),...(time_zone?{time_zone}:{})}});
 }
 async function getBase({app_token}){return api.call(APPS+'/'+app_token);}
 async function createTable({app_token,name,default_view_name,fields}){
  if(fields?.length)unique(fields.map(f=>f.field_name));
  const table={name:checkName(name),...(default_view_name?{default_view_name:checkName(default_view_name)}:{}),...(fields?.length?{fields:fields.map(fieldDef)}:{})};
  return api.call(APPS+'/'+app_token+'/tables',{method:'POST',body:{table}});
 }
 async function createField({app_token,table_id,...field}){return api.call(tablePath(app_token,table_id)+'/fields',{method:'POST',body:fieldDef(field)});}
 async function batchCreate({app_token,table_id,records,user_id_type}){
  bounded(records);const body={records:records.map(r=>({fields:fieldsOk(r.fields)}))};
  try{return await api.call(tablePath(app_token,table_id)+'/records/batch_create',{method:'POST',query:{user_id_type},body});}
  catch(e){throw Error('Batch creation failed or is unconfirmed. Query records before retrying to avoid duplicates. '+e.message);}
 }
 async function batchUpdate({app_token,table_id,records,user_id_type}){
  bounded(records);unique(records.map(r=>r.record_id));
  const body={records:records.map(r=>({record_id:r.record_id,fields:fieldsOk(r.fields)}))};
  try{return await api.call(tablePath(app_token,table_id)+'/records/batch_update',{method:'POST',query:{user_id_type},body});}
  catch(e){throw Error('Batch update failed or is unconfirmed. Read affected record IDs before retrying. '+e.message);}
 }
 async function batchGet({app_token,table_id,record_ids,user_id_type,with_shared_url}){
  bounded(record_ids);unique(record_ids);
  return api.call(tablePath(app_token,table_id)+'/records/batch_get',{method:'POST',query:{user_id_type},body:{record_ids,...(with_shared_url!==undefined?{with_shared_url}:{})}});
 }
 async function search({app_token,table_id,page_size=20,page_token,user_id_type,filter,view_id,field_names,sort,automatic_fields}){
  return api.call(tablePath(app_token,table_id)+'/records/search',{method:'POST',query:{page_size,page_token,user_id_type},body:{...(filter?{filter}:{}),...(view_id?{view_id}:{}),...(field_names?{field_names}:{}),...(sort?{sort}:{}),...(automatic_fields!==undefined?{automatic_fields}:{})}});
 }
 async function listViews({app_token,table_id,page_size=20,page_token}){return api.call(tablePath(app_token,table_id)+'/views',{query:{page_size,page_token}});}
 return {createBase,getBase,createTable,createField,batchCreate,batchUpdate,batchGet,search,listViews};
}

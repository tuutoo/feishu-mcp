import {createHash} from 'node:crypto';
export const MAX_UPLOAD=2*1024*1024;
export const MAX_DOWNLOAD=350000;
const root='drive/v1';
const id=s=>{if(typeof s!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(s))throw Error('Invalid resource token.');return s;};
const name=s=>{if(typeof s!=='string'||!s.trim()||Buffer.byteLength(s,'utf8')>255||/[/\\\x00-\x1f\x7f]/.test(s)||s==='.'||s==='..')throw Error('Use a plain filename (max 255 UTF-8 bytes), not a path.');return s;};
export function decodeFile(s){
 if(typeof s!=='string'||!s.length||s.length>4*Math.ceil(MAX_UPLOAD/3)||s.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))throw Error('Use standard base64 bytes up to 2 MiB.');
 const b=Buffer.from(s,'base64');
 if(!b.length||b.length>MAX_UPLOAD||b.toString('base64')!==s)throw Error('Invalid base64 or file exceeds 2 MiB.');
 return b;
}
const imports={doc:'docx',docx:'docx',md:'docx',txt:'docx',xls:'sheet',xlsx:'sheet',csv:'sheet'};
const exports={docx:['docx','pdf'],doc:['docx','pdf'],sheet:['xlsx','csv'],bitable:['xlsx','csv']};
function importType(ext,type){if(!Object.hasOwn(imports,ext)||imports[ext]!==type)throw Error('Unsupported import format/target combination.');}
function fileForm(filename,b,parent_type,parent_node,extra){
 const f=new FormData();f.append('file_name',filename);f.append('parent_type',parent_type);
 if(parent_node!==undefined)f.append('parent_node',parent_node);
 f.append('size',String(b.length));if(extra)f.append('extra',JSON.stringify(extra));
 f.append('file',new Blob([b],{type:'application/octet-stream'}),filename);return f;
}
export function createFileOperations(api){
 async function upload({file_name,base64,folder_token}){
  const filename=name(file_name),b=decodeFile(base64);
  const r=await api.call(root+'/files/upload_all',{method:'POST',form:fileForm(filename,b,'explorer',id(folder_token))});
  return {...r,size:b.length,sha256:createHash('sha256').update(b).digest('hex')};
 }
 async function download({file_token,offset,length}){
  if((offset===undefined)!==(length===undefined))throw Error('Supply both offset and length, or neither.');
  if(offset!==undefined&&(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(length)||length<1||length>MAX_DOWNLOAD||!Number.isSafeInteger(offset+length-1)))throw Error('Invalid byte range.');
  return api.download(root+'/files/'+id(file_token)+'/download',{maxBytes:MAX_DOWNLOAD,...(offset===undefined?{}:{offset,length})});
 }
 async function createImport({file_token,file_extension,type,folder_token,file_name}){
  importType(file_extension,type);
  return api.call(root+'/import_tasks',{method:'POST',body:{file_token:id(file_token),file_extension,type,point:{mount_type:1,mount_key:folder_token?id(folder_token):''},...(file_name===undefined?{}:{file_name:name(file_name)})}});
 }
 async function importFile({file_name,base64,type,folder_token,target_name}){
  const filename=name(file_name),ext=filename.split('.').at(-1).toLowerCase();
  importType(ext,type);
  if(folder_token)id(folder_token);if(target_name!==undefined)name(target_name);
  const b=decodeFile(base64);
  // Import media is temporary and is scoped to a conversion task.
  const r=await api.call(root+'/medias/upload_all',{method:'POST',form:fileForm(filename,b,'ccm_import_open',undefined,{obj_type:type,file_extension:ext})});
  if(!r.file_token)throw Error('Import media upload returned no file token.');
  try{return {...await createImport({file_token:r.file_token,file_extension:ext,type,folder_token,file_name:target_name}),source_file_token:r.file_token};}
  catch(e){throw Error('Import media uploaded as '+r.file_token+'; task submission failed or is unconfirmed. Inspect before retrying. '+e.message);}
 }
 async function importStatus({ticket}){const r=await api.call(root+'/import_tasks/'+id(ticket));return {...r,ready:r.result?.job_status===0&&!!r.result?.token};}
 async function createExport({token,type,file_extension,sub_id}){
  if(!Object.hasOwn(exports,type)||!exports[type].includes(file_extension))throw Error('Unsupported export type/format combination.');
  if((file_extension==='csv')!==!!sub_id)throw Error('CSV requires a worksheet/table sub_id; other formats must omit it.');
  return api.call(root+'/export_tasks',{method:'POST',body:{token:id(token),type,file_extension,...(sub_id?{sub_id:id(sub_id)}:{})}});
 }
 async function exportStatus({ticket,token}){const r=await api.call(root+'/export_tasks/'+id(ticket),{query:{token:id(token)}});return {...r,ready:r.result?.job_status===0&&!!r.result?.file_token};}
 async function downloadExport({file_token}){return api.download(root+'/export_tasks/file/'+id(file_token)+'/download',{maxBytes:MAX_DOWNLOAD});}
 return {upload,download,createImport,importFile,importStatus,createExport,exportStatus,downloadExport};
}

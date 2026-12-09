import { request } from 'node:https';
import { Resolver } from 'node:dns/promises';
import { isIP,BlockList } from 'node:net';
import { randomUUID } from 'node:crypto';

export const MAX_IMAGE_BYTES=2*1024*1024;
export const MAX_IMAGE_BASE64=4*Math.ceil(MAX_IMAGE_BYTES/3);
export const MAX_MARKDOWN_IMAGES=4;
const blocked=new BlockList();
// Reject special-use, non-global and private IPv4 ranges. IPv6 is not accepted.
for(const [ip,prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])blocked.addSubnet(ip,prefix,'ipv4');
export const isPublicIPv4=ip=>isIP(ip)===4&&!blocked.check(ip,'ipv4');
const kinds={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp'};
const typeOf=b=>{
 if(b.length>=24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&b.toString('ascii',12,16)==='IHDR')return 'image/png';
 if(b.length>=4&&b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';
 if(b.length>=13&&['GIF87a','GIF89a'].includes(b.toString('ascii',0,6)))return 'image/gif';
 if(b.length>=16&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return 'image/webp';
};
function imageData(bytes,declared){
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>MAX_IMAGE_BYTES)throw Error('Image must be 1 byte to 2 MiB.');
 const mime=typeOf(bytes);
 if(!mime||declared&&mime!==declared)throw Error('Image must be PNG, JPEG, GIF or WebP with matching file signature.');
 return {bytes,mime,name:'image.'+kinds[mime]};
}
export function decodeImage(value){
 if(typeof value!=='string'||value.length>MAX_IMAGE_BASE64||!value.length||value.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw Error('Provide standard base64 image bytes (not a data URI), up to 2 MiB.');
 const bytes=Buffer.from(value,'base64');
 if(bytes.toString('base64')!==value)throw Error('Non-canonical base64 image.');
 return imageData(bytes);
}
export function parseImageUrl(value){
 let u;
 try{u=new URL(value);}catch{throw Error('Invalid image URL.');}
 if(typeof value!=='string'||value.length>2048||u.protocol!=='https:'||u.port||u.username||u.password||u.hash||isIP(u.hostname)||u.hostname.startsWith('[')||!u.hostname.includes('.')||u.hostname.endsWith('.')||/(^|\.)(localhost|local|internal|home|lan|test|invalid|onion)$/.test(u.hostname))throw Error('Image URL must use public HTTPS DNS host on port 443, without credentials or fragment.');
 return u;
}
export async function resolveImageHost(host,resolve=async name=>new Resolver({timeout:2000,tries:2}).resolve4(name)){
 const addresses=await resolve(host);
 if(!Array.isArray(addresses)||!addresses.length||addresses.some(ip=>!isPublicIPv4(ip)))throw Error('Image host does not resolve exclusively to public IPv4 addresses.');
 return addresses[0];
}
export async function downloadImage(value,{resolve,requester=request}={}){
 const u=parseImageUrl(value),ip=await resolveImageHost(u.hostname,resolve);
 return new Promise((resolve,reject)=>{
  // Pin the validated DNS result. Do not forward credentials, use proxies, or follow redirects.
  const req=requester(u,{method:'GET',agent:false,family:4,autoSelectFamily:false,lookup:(_host,opts,cb)=>opts.all?cb(null,[{address:ip,family:4}]):cb(null,ip,4),headers:{Accept:'image/png,image/jpeg,image/gif,image/webp','Accept-Encoding':'identity','User-Agent':'Feishu-MCP/0.4.1'},signal:AbortSignal.timeout(12000)},res=>{
   const fail=message=>{res.destroy();reject(Error(message));};
   if(res.statusCode!==200)return fail('Image download failed: HTTP '+res.statusCode+' (redirects are not followed).');
   const mime=String(res.headers['content-type']||'').split(';')[0].trim().toLowerCase();
   if(!kinds[mime]||res.headers['content-encoding']&&res.headers['content-encoding']!=='identity')return fail('Image response must be an uncompressed PNG, JPEG, GIF or WebP.');
   if(Number(res.headers['content-length'])>MAX_IMAGE_BYTES)return fail('Image exceeds 2 MiB.');
   let size=0;const chunks=[];
   res.on('data',chunk=>{size+=chunk.length;if(size>MAX_IMAGE_BYTES)return fail('Image exceeds 2 MiB.');chunks.push(chunk);});
   res.on('error',()=>reject(Error('Image download interrupted.')));
   res.on('end',()=>{try{resolve(imageData(Buffer.concat(chunks),mime));}catch(e){reject(e);}});
  });
  req.on('error',()=>reject(Error('Image HTTPS request failed or timed out.')));
  req.end();
 });
}
export async function loadImage(source){
 if(!source||Number(typeof source.url==='string')+Number(typeof source.base64==='string')!==1)throw Error('Provide exactly one image source: url or base64.');
 return source.url!==undefined?downloadImage(source.url):decodeImage(source.base64);
}
const path=id=>'docx/v1/documents/'+id;
export function createImageOperations(api,loader=loadImage){
 async function upload(document_id,block_id,image){
  const form=new FormData();
  form.append('file_name',image.name);
  form.append('parent_type','docx_image');
  form.append('parent_node',block_id);
  // Route the media request to the document hosting this image block.
  form.append('extra',JSON.stringify({drive_route_token:document_id}));
  form.append('size',String(image.bytes.length));
  form.append('file',new Blob([image.bytes],{type:image.mime}),image.name);
  const result=await api.call('drive/v1/medias/upload_all',{method:'POST',form});
  if(!result?.file_token)throw Error('Media upload response lacks file_token.');
  return result.file_token;
 }
 async function attach(document_id,block_id,image,revision=-1,{width,height}={}){
  const token=await upload(document_id,block_id,image);
  try{
   const result=await api.call(path(document_id)+'/blocks/'+block_id,{method:'PATCH',query:{document_revision_id:revision,client_token:randomUUID()},body:{replace_image:{token,...(width?{width}:{}),...(height?{height}:{})}}});
   return {document_id,block_id,file_token:token,document_revision_id:result.document_revision_id};
  }catch(e){throw Error('Image uploaded but attachment failed or is unconfirmed for block '+block_id+'. Inspect the block before retrying. '+e.message);}
 }
 async function insert({document_id,source,index=-1,width,height}){
  const image=await loader(source);
  const result=await api.call(path(document_id)+'/blocks/'+document_id+'/children',{method:'POST',query:{document_revision_id:-1,client_token:randomUUID()},body:{index,children:[{block_type:27,image:{}}]}});
  const block_id=result.children?.[0]?.block_id;
  if(!block_id)throw Error('Image placeholder creation unconfirmed; inspect document before retrying.');
  try{return await attach(document_id,block_id,image,result.document_revision_id??-1,{width,height});}
  catch(e){throw Error('Image placeholder '+block_id+' exists in document '+document_id+'. Use replace image to repair it rather than inserting another block. '+e.message);}
 }
 async function replace({document_id,block_id,source,expected_revision_id,expected_file_token,width,height}){
  const image=await loader(source);
  const meta=await api.call(path(document_id));
  if(meta.document?.revision_id!==expected_revision_id)throw Error('Document revision changed. Read current document and block first.');
  const {block}=await api.call(path(document_id)+'/blocks/'+block_id,{query:{document_revision_id:expected_revision_id}});
  if(block?.block_type!==27||(block.image?.token??'')!==expected_file_token)throw Error('Image block or expected image token changed.');
  return attach(document_id,block_id,image,expected_revision_id,{width,height});
 }
 return {insert,replace,attach,load:loader};
}

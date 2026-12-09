import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { createFeishu } from '../src/feishu.mjs';
import { createDocumentOperations } from '../src/documents.mjs';
import {createImageOperations,decodeImage,parseImageUrl,isPublicIPv4,resolveImageHost,downloadImage,loadImage,MAX_IMAGE_BYTES} from '../src/images.mjs';
import {registerTools} from '../src/tools.mjs';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRz0AAAAASUVORK5CYII=';
const image=decodeImage(png);
test('image signatures, strict base64 and size limit',async()=>{
 assert.equal(image.mime,'image/png');assert.equal(image.name,'image.png');
 for(const b of ['data:image/png;base64,'+png,'abcd','====',png+' ','A'.repeat(4*Math.ceil(MAX_IMAGE_BYTES/3)+4)])assert.throws(()=>decodeImage(b));
 await assert.rejects(loadImage({url:'https://example.com/a.png',base64:png}),/exactly one/);
});
test('remote image URL and IP filters reject private and special destinations',async()=>{
 for(const value of ['http://example.com/a','https://127.0.0.1/a','https://2130706433/a','https://[::1]/a','https://foo.local/a','https://example.com:8443/a','https://user:secret@example.com/a','file:///etc/passwd','https://example.com/a#x'])assert.throws(()=>parseImageUrl(value));
 assert.equal(parseImageUrl('https://example.com/a.png').hostname,'example.com');
 for(const ip of ['0.1.2.3','10.0.0.1','100.64.0.1','127.0.0.1','169.254.169.254','172.16.0.1','192.168.1.1','198.18.0.1','224.0.0.1','255.255.255.255','::ffff:8.8.8.8'])assert.equal(isPublicIPv4(ip),false,ip);
 assert.equal(isPublicIPv4('8.8.8.8'),true);
 await assert.rejects(resolveImageHost('example.com',async()=>['8.8.8.8','192.168.1.1']),/public IPv4/);
 assert.equal(await resolveImageHost('example.com',async()=>['8.8.8.8']),'8.8.8.8');
});
test('remote image download pins IP, refuses redirects and wrong content types',async()=>{
 const make=(status,headers,bytes)=> (url,opts,callback)=>{
  assert.equal(url.hostname,'example.com');assert.equal(opts.agent,false);assert.equal(opts.headers.Authorization,undefined);
  opts.lookup('example.com',{all:false},(e,ip,family)=>{assert.equal(ip,'8.8.8.8');assert.equal(family,4);});
  const req=new EventEmitter();
  req.end=()=>{const res=Readable.from([bytes]);res.statusCode=status;res.headers=headers;callback(res);};
  return req;
 };
 const get=(status,headers,bytes=image.bytes)=>downloadImage('https://example.com/a.png',{resolve:async()=>['8.8.8.8'],requester:make(status,headers,bytes)});
 assert.equal((await get(200,{'content-type':'image/png'})).mime,'image/png');
 await assert.rejects(get(302,{location:'https://127.0.0.1/'}),/redirects/);
 await assert.rejects(get(200,{'content-type':'text/html'}),/PNG/);
 await assert.rejects(get(200,{'content-type':'image/jpeg'}),/signature/);
 await assert.rejects(get(200,{'content-type':'image/png','content-length':String(MAX_IMAGE_BYTES+1)}),/exceeds/);
});
test('image insert and replace use multipart and correct image block ID',async()=>{
 const calls=[];
 const api={call:async(path,opts)=>{calls.push({path,opts});if(path.endsWith('/children'))return {children:[{block_id:'pic'}],document_revision_id:2};if(path.endsWith('/upload_all'))return {file_token:'media'};if(opts?.method==='PATCH')return {document_revision_id:3};if(path.endsWith('/doc'))return {document:{revision_id:3}};return {block:{block_type:27,image:{token:'media'}}};}};
 const ops=createImageOperations(api,async()=>image);
 const r=await ops.insert({document_id:'doc',source:{base64:png},index:1,width:100,height:100});
 assert.equal(r.block_id,'pic');assert.equal(calls[0].opts.body.index,1);
 const form=calls[1].opts.form;assert.equal(form.get('parent_type'),'docx_image');assert.equal(form.get('parent_node'),'pic');assert.deepEqual(JSON.parse(form.get('extra')),{drive_route_token:'doc'});assert.equal(form.get('size'),String(image.bytes.length));assert.equal(form.get('file').type,'image/png');
 assert.deepEqual(calls[2].opts.body,{replace_image:{token:'media',width:100,height:100}});
 await ops.replace({document_id:'doc',block_id:'pic',source:{base64:png},expected_revision_id:3,expected_file_token:'media'});
 await assert.rejects(ops.replace({document_id:'doc',block_id:'pic',source:{base64:png},expected_revision_id:2,expected_file_token:'media'}),/revision changed/);
 await assert.rejects(ops.replace({document_id:'doc',block_id:'pic',source:{base64:png},expected_revision_id:3,expected_file_token:'wrong'}),/token changed/);
});
test('multipart Feishu client sets auth without overriding boundary',async()=>{
 const api=createFeishu('id','secret',async(url,opts)=>{
  if(String(url).includes('tenant_access_token'))return new Response(JSON.stringify({code:0,tenant_access_token:'mock',expire:7200}));
  assert.equal(opts.headers.Authorization,'Bearer mock');assert.equal(opts.headers['Content-Type'],undefined);assert.ok(opts.body instanceof FormData);
  return new Response(JSON.stringify({code:0,data:{file_token:'media'}}));
 });
 const form=new FormData();form.append('file',new Blob([image.bytes],{type:image.mime}),'image.png');
 assert.equal((await api.call('drive/v1/medias/upload_all',{method:'POST',form})).file_token,'media');
 await assert.rejects(api.call('drive/v1/medias/upload_all',{method:'POST',form,body:{}}),/mutually exclusive/);
});
const converted=()=>({first_level_block_ids:['text','img'],blocks:[{block_id:'text',block_type:2,text:{elements:[{text_run:{content:'Hello'}}]}},{block_id:'img',block_type:27,image:{token:'old'}}],block_id_to_image_urls:[{block_id:'img',image_url:'https://example.com/a.png'}]});
test('mixed Markdown preflights images, maps placeholder IDs and reports partial failures',async()=>{
 const calls=[];
 const api={call:async(path,opts)=>{calls.push({path,opts});if(path.endsWith('/convert'))return converted();if(path==='docx/v1/documents')return {document:{document_id:'doc',revision_id:1}};return {document_revision_id:2,block_id_relations:[{temporary_block_id:'img',block_id:'real'}]};}};
 const images={load:async source=>{calls.push(source);return image;},attach:async(doc,block,im,rev)=>{assert.equal(block,'real');assert.equal(rev,2);return {block_id:block,document_revision_id:3};}};
 let docs=createDocumentOperations(api,images);
 const r=await docs.create({title:'test',markdown:'Hello ![pic](https://example.com/a.png)'});
 assert.equal(r.image_status,'success');assert.equal(r.document_revision_id,3);assert.equal(calls[1].url,'https://example.com/a.png');assert.equal(calls[2].path,'docx/v1/documents');
 assert.deepEqual(calls[3].opts.body.descendants[1].image,{});assert.ok(!('prepared' in calls[3].opts.body));
 docs=createDocumentOperations(api,{...images,attach:async()=>{throw Error('upload denied');}});
 const partial=await docs.append({document_id:'doc',markdown:'image'});assert.equal(partial.image_status,'partial');assert.equal(partial.images_failed[0].block_id,'real');
 calls.length=0;docs=createDocumentOperations(api,{...images,load:async()=>{throw Error('blocked');}});
 await assert.rejects(docs.create({title:'bad',markdown:'image'}),/blocked/);assert.equal(calls.length,1);
});
test('image tools are write gated and replace is destructive',()=>{
 for(const write of [false,true]){const tools=new Map();registerTools({registerTool:(name,opts)=>tools.set(name,opts)},{},write);assert.equal(tools.size,write?98:52);assert.equal(tools.has('feishu_insert_document_image'),write);if(write)assert.equal(tools.get('feishu_replace_document_image').annotations.destructiveHint,true);}
});

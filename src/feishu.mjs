import {readUpstreamJson} from './upstream-json.mjs';
const allowedOrigins=new Set(['https://open.feishu.cn','https://open.larksuite.com']);
export function resolveApiOrigin(value='https://open.feishu.cn'){
  const normalized=value.trim();
  const root=normalized.endsWith('/')?normalized.slice(0,-1):normalized;
  if(!allowedOrigins.has(root))throw new Error('FEISHU_API_BASE_URL must be https://open.feishu.cn or https://open.larksuite.com');
  return root;
}
export function createFeishu(appId,appSecret,fetcher=fetch,baseUrl){
  const root=resolveApiOrigin(baseUrl);
  let cached, inFlight;
  async function token(){
    if(cached&&Date.now()<cached.expiry)return cached.value;
    if(!inFlight)inFlight=(async()=>{
      const r=await fetcher(root+'/open-apis/auth/v3/tenant_access_token/internal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({app_id:appId,app_secret:appSecret}),redirect:'error',signal:AbortSignal.timeout(15000)});
      const j=await readUpstreamJson(r);
      if(!r.ok||j.code!==0||typeof j.tenant_access_token!=='string'||!j.tenant_access_token||!Number.isFinite(Number(j.expire))||Number(j.expire)<=0)throw new Error('Feishu authentication failed (HTTP '+r.status+', code '+(Number.isInteger(j.code)?j.code:'unknown')+')');
      cached={value:j.tenant_access_token,expiry:Date.now()+Math.max(0,j.expire-120)*1000};return cached.value;
    })().finally(()=>{inFlight=undefined;});
    return inFlight;
  }
  async function call(path,{method='GET',query={},body,form}={}){
    if(form!==undefined&&body!==undefined)throw Error('JSON and multipart bodies are mutually exclusive.');
    const u=new URL('/open-apis/'+path,root);
    for(const [k,v] of Object.entries(query))if(v!==undefined)u.searchParams.set(k,String(v));
    const t=await token();
    const r=await fetcher(u,{method,headers:{Authorization:'Bearer '+t,...(form===undefined?{'Content-Type':'application/json'}:{})},...(form!==undefined?{body:form}:body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(30000)});
    const j=await readUpstreamJson(r);
    if(!r.ok||j.code!==0)throw new Error('Feishu API failed (HTTP '+r.status+', code '+(j.code??'unknown')+'): '+String(j.msg||'').slice(0,300));
    return j.data??{};
  }
  async function download(path,{maxBytes=350000,offset,length}={}){
    if(!/^drive\/v1\/(?:files\/[A-Za-z0-9_-]{1,200}|export_tasks\/file\/[A-Za-z0-9_-]{1,200})\/download$/.test(path))throw Error('Unsupported download endpoint.');
    if(!Number.isInteger(maxBytes)||maxBytes<1||maxBytes>350000)throw Error('Invalid download limit.');
    const ranged=offset!==undefined;
    if(ranged&&(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(length)||length<1||length>maxBytes||!Number.isSafeInteger(offset+length-1)))throw Error('Invalid byte range.');
    const t=await token();
    const r=await fetcher(new URL('/open-apis/'+path,root),{headers:{Authorization:'Bearer '+t,'Accept-Encoding':'identity',...(ranged?{Range:'bytes='+offset+'-'+(offset+length-1)}:{})},redirect:'error',signal:AbortSignal.timeout(30000)});
    const fail=async message=>{await r.body?.cancel().catch(()=>{});throw Error(message);};
    const ct=r.headers.get('content-type')??'application/octet-stream';
    if(!r.ok)return fail('File download failed (HTTP '+r.status+').');
    if(ranged&&r.status!==206)return fail('Upstream did not honor byte range; use full download for small files.');
    if(!ranged&&r.status!==200)return fail('Unexpected download status '+r.status+'.');
    let total,first,last;
    if(ranged){
      const m=/^bytes ([0-9]+)-([0-9]+)\/([0-9]+)$/.exec(r.headers.get('content-range')??'');
      if(!m)return fail('Invalid upstream Content-Range.');
      [first,last,total]=m.slice(1).map(Number);
      if(![first,last,total].every(Number.isSafeInteger)||first!==offset||last<first||last>=total||last-first+1>length)return fail('Unexpected upstream byte range.');
    }
    if(Number(r.headers.get('content-length'))>maxBytes)return fail('Download exceeds 350000 bytes; request a smaller ordinary file range.');
    if(!r.body)return fail('Missing response body.');
    const reader=r.body.getReader(),chunks=[];let size=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes)throw Error('Download exceeds 350000 bytes; request a smaller ordinary file range.');chunks.push(Buffer.from(value));}}
    catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
    const b=Buffer.concat(chunks);
    if(ranged&&size!==last-first+1)throw Error('Incomplete byte range.');
    // JSON files are valid downloads; only recognize an API error envelope when no attachment header exists.
    if(!r.headers.get('content-disposition')&&ct.includes('application/json')){let j;try{j=JSON.parse(b.toString('utf8'));}catch{}if(j&&typeof j.code==='number'&&j.code!==0&&typeof j.msg==='string')throw Error('File download API failed (code '+j.code+').');}
    return {base64:b.toString('base64'),size,content_type:ct.slice(0,200),content_disposition:(r.headers.get('content-disposition')??'').slice(0,500),offset:ranged?first:0,total_size:ranged?total:size,complete:!ranged||first===0&&last===total-1,...(ranged&&last+1<total?{next_offset:last+1}:{})};
  }
  return {call,token,download};
}

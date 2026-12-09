export const MAX_UPSTREAM_JSON_BYTES=16*1024*1024;

// Bound decoded response bytes, including chunked or compressed responses.
export async function readUpstreamJson(response,limit=MAX_UPSTREAM_JSON_BYTES){
 const reject=async message=>{await response.body?.cancel().catch(()=>{});throw Error(message);};
 const declared=Number(response.headers.get('content-length'));
 if(Number.isFinite(declared)&&declared>limit)return reject('Upstream response exceeds JSON size limit; reduce page size.');
 if(!response.body)return reject('Upstream returned no JSON body.');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>limit)throw Error('Upstream response exceeds JSON size limit; reduce page size.');
   chunks.push(Buffer.from(value));
  }
 }catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 let parsed;
 try{parsed=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('Upstream returned invalid JSON.');}
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('Upstream returned invalid JSON object.');
 return parsed;
}

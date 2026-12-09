import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import {writePrivateState} from './private-state.mjs';
import { InvalidGrantError, InvalidTokenError, InvalidScopeError, InvalidTargetError, InvalidClientMetadataError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
const now=()=>Math.floor(Date.now()/1000), random=()=>randomBytes(32).toString('base64url');
const hash=s=>createHash('sha256').update(s).digest('hex');
const isGoogle=u=>u.protocol==='https:'&&['oauth-redirect.googleusercontent.com','oauth-redirect-sandbox.googleusercontent.com','oauth-redirect-test.googleusercontent.com'].includes(u.hostname)&&u.port===''&&/^\/(r|a)\/[^/]+(?:\/[^/]+)*$/.test(u.pathname);
const equal=(a,b)=>timingSafeEqual(Buffer.from(hash(a),'hex'),Buffer.from(hash(b),'hex'));
export function createAuth({base,resource,password,statePath,allowLocal=false}) {
  const scope='feishu', pending=new Map(), codes=new Map();
  let state=existsSync(statePath)?JSON.parse(readFileSync(statePath,'utf8')):{clients:{},access:{},refresh:{}};
  for(const k of ['clients','access','refresh'])if(!state[k]||typeof state[k]!=='object'||Array.isArray(state[k]))throw Error('Invalid persisted MCP OAuth state.');
  const save=next=>{
    for(const c of [next.access,next.refresh])for(const [k,v] of Object.entries(c))if(v.expires<=now())delete c[k];
    writePrivateState(statePath,JSON.stringify(next));state=next;
  };
  const scopesOk=s=>{if(s?.some(x=>x!==scope))throw new InvalidScopeError('Unsupported scope');};
  const audience=r=>{if(r&&r.href!==resource.href)throw new InvalidTargetError('Invalid resource');};
  const allowed=uri=>{
    const u=new URL(uri);
    if(u.username||u.password||u.hash)return false;
    return isGoogle(u)||(u.origin==='https://chatgpt.com'&&(u.pathname==='/connector_platform_oauth_redirect'||/^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(u.pathname)))||
      (allowLocal&&u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname));
  };
  // Keep password submission same-origin. Start callback navigation from a new document.
  const approvalCsp="default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
  const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const codeFor=(client,c)=>{
    const v=codes.get(hash(c));
    if(!v||v.expires<=now()||v.clientId!==client.client_id)throw new InvalidGrantError('Invalid authorization code');
    return v;
  };
  const issue=(clientId,grantId=random(),existingRefresh,oldRefreshKey)=>{
    const access=random(),refresh=existingRefresh||random(),next=structuredClone(state);
    if(oldRefreshKey&&!existingRefresh)delete next.refresh[oldRefreshKey];
    next.access[hash(access)]={clientId,grantId,expires:now()+3600};
    next.refresh[hash(refresh)]={clientId,grantId,expires:now()+30*86400};
    save(next);
    return {access_token:access,token_type:'Bearer',expires_in:3600,refresh_token:refresh,scope};
  };
  const provider={
    clientsStore:{
      getClient:async id=>Object.hasOwn(state.clients,id)?state.clients[id]:undefined,
      registerClient:async c=>{
        if(!c.redirect_uris?.length||!c.redirect_uris.every(allowed))throw new InvalidClientMetadataError('Only official ChatGPT and Gemini callback URLs are allowed');
        if(Object.keys(state.clients).length>=100)throw new InvalidClientMetadataError('Client registration limit reached');
        const next=structuredClone(state);next.clients[c.client_id]=c;save(next);return c;
      }
    },
    async authorize(client,params,res){
      audience(params.resource);scopesOk(params.scopes);
      if(!allowed(params.redirectUri))throw new InvalidClientMetadataError('Invalid redirect');
      for(const [k,v] of pending)if(v.expires<=now())pending.delete(k);
      for(const [k,v] of codes)if(v.expires<=now())codes.delete(k);
      if(pending.size>=100)return res.status(429).send('Too many pending requests');
      const id=random();pending.set(id,{clientId:client.client_id,...params,expires:now()+900});
      console.info('OAuth authorize accepted platform='+new URL(params.redirectUri).hostname);
      res.set({'Cache-Control':'no-store','Content-Security-Policy':approvalCsp,"Referrer-Policy":"no-referrer"});
      res.type('html').send('<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Feishu MCP</title><body style="font:16px system-ui;max-width:440px;margin:48px auto;padding:16px"><h1>飞书 MCP 授权</h1><p>允许此 ChatGPT 或 Gemini 客户端使用飞书应用已获得的权限。请输入服务端配置的 MCP_OWNER_PASSWORD。</p><form method="post" action="/approve"><input type="hidden" name="request_id" value="'+id+'"><input type="password" name="password" required autocomplete="current-password"><button type="submit">授权连接</button></form></body></html>');
    },
    async challengeForAuthorizationCode(client,c){return codeFor(client,c).codeChallenge;},
    async exchangeAuthorizationCode(client,c,_verifier,redirect,resourceUrl){
      const v=codeFor(client,c);audience(resourceUrl);
      if(redirect!==v.redirectUri)throw new InvalidGrantError('Redirect mismatch');
      // The SDK verifies the PKCE challenge before calling this provider.
      const result=issue(client.client_id);codes.delete(hash(c));console.info('OAuth authorization code exchanged platform='+new URL(v.redirectUri).hostname);return result;
    },
    async exchangeRefreshToken(client,t,scopes,r){
      audience(r);scopesOk(scopes);
      const k=hash(t),v=state.refresh[k];
      if(!v||v.expires<=now()||v.clientId!==client.client_id)throw new InvalidGrantError('Invalid refresh token');
      const persistent=Boolean(client.client_secret)&&client.redirect_uris.every(uri=>isGoogle(new URL(uri)));
      return issue(client.client_id,v.grantId,persistent?t:undefined,k);
    },
    async verifyAccessToken(t){
      const v=state.access[hash(t)];
      if(!v||v.expires<=now())throw new InvalidTokenError('Invalid or expired token');
      return {token:t,clientId:v.clientId,scopes:[scope],expiresAt:v.expires,resource,extra:{grantKey:hash(v.grantId)}};
    },
    async revokeToken(client,req){
      const k=hash(req.token),v=state.refresh[k]||state.access[k];
      if(v?.clientId!==client.client_id)return;
      const next=structuredClone(state);
      for(const c of [next.access,next.refresh])for(const [key,val] of Object.entries(c))if(val.grantId===v.grantId)delete c[key];
      save(next);
    }
  };
  let failures=0, reset=0;
  function approve(req,res){
    if(now()>reset){failures=0;reset=now()+60;}
    if(failures>=8)return res.status(429).send('Too many attempts');
    const {request_id,password:submitted}=req.body||{},v=pending.get(request_id);
    res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':approvalCsp});
    if(!v||v.expires<=now()){console.warn('OAuth approval rejected: request missing or expired');return res.status(403).type('html').send('<meta charset=utf-8><h2>授权请求已失效</h2><p>Authorization request expired or already used. 请回到 ChatGPT 或 Gemini 重新发起连接（15 分钟内完成）。</p>');}
    if(typeof submitted!=='string'||!equal(submitted,password)){failures++;console.warn('OAuth approval rejected: owner password mismatch');return res.status(403).type('html').send('<meta charset=utf-8><h2>密码不正确</h2><p>请填写 Dockhand 的 FS_MCP_OWNER_PASSWORD，不是飞书 App Secret。请重试。</p><form method=post action=/approve><input type=hidden name=request_id value="'+request_id+'"><input type=password name=password required autocomplete=current-password><button>重试授权</button></form>');}
    failures=0;console.info('OAuth approval successful platform='+new URL(v.redirectUri).hostname);
    pending.delete(request_id);const c=random();
    codes.set(hash(c),{...v,expires:now()+600});
    const target=new URL(v.redirectUri);target.searchParams.set('code',c);if(v.state!==undefined)target.searchParams.set('state',v.state);
    // A 303 from a form POST is subject to form-action throughout its redirect chain.
    // Return a committed HTML document before initiating independent GET navigation.
    const nonce=randomBytes(24).toString('base64');
    res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"});
    res.status(200).type('html').send('<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>授权成功</title></head><body style="font:16px system-ui;max-width:440px;margin:48px auto;padding:16px"><h1>授权成功</h1><p>正在返回客户端。如果没有自动跳转，请点击下面的链接。</p><a id="continue" href="'+escapeHtml(target.href)+'" rel="noreferrer">返回客户端</a><script nonce="'+nonce+'">location.replace(document.getElementById("continue").href);</script></body></html>');
  }
  const activeGrants=clientId=>[...new Set([...Object.values(state.access),...Object.values(state.refresh)].filter(v=>v.clientId===clientId&&v.expires>now()).map(v=>hash(v.grantId)))];
  const clients={
    hasGrant(clientId,grantKey){return activeGrants(clientId).includes(grantKey);},
    list(){return Object.values(state.clients).map(c=>({clientId:c.client_id,grantKeys:activeGrants(c.client_id),platforms:[...new Set((c.redirect_uris??[]).map(uri=>new URL(uri).hostname))],accessCount:Object.values(state.access).filter(v=>v.clientId===c.client_id&&v.expires>now()).length,refreshCount:Object.values(state.refresh).filter(v=>v.clientId===c.client_id&&v.expires>now()).length,pendingCount:[...pending.values(),...codes.values()].filter(v=>v.clientId===c.client_id&&v.expires>now()).length}));},
    revoke(clientId){if(!Object.hasOwn(state.clients,clientId))throw Error('Unknown client');let revoked=0;
      const next=structuredClone(state);
      for(const c of [next.access,next.refresh])for(const [k,v] of Object.entries(c))if(v.clientId===clientId){delete c[k];revoked++;}
      save(next);
      for(const c of [pending,codes])for(const [k,v] of c)if(v.clientId===clientId)c.delete(k);
      return {ok:true,revoked};
    }
  };
  return {provider,approve,scope,clients};
}

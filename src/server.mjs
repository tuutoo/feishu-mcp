import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { mcpAuthRouter,createOAuthMetadata,getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { createAuth } from './auth.mjs';
import { createFeishu,resolveApiOrigin } from './feishu.mjs';
import { registerTools } from './tools.mjs';
import { createPolicy,createTelemetry } from './policy.mjs';
import { createAdminRouter } from './admin.mjs';
import { createUserOAuth } from './user-oauth.mjs';
import { registerUserTools,userCatalog } from './user-tools.mjs';
import { dirname,join } from 'node:path';
const base=new URL(process.env.PUBLIC_BASE_URL||'http://127.0.0.1:8787');
const local=['localhost','127.0.0.1','[::1]'].includes(base.hostname);
if((!local&&base.protocol!=='https:')||!['http:','https:'].includes(base.protocol)||base.pathname!=='/'||base.search||base.hash||base.username||base.password)throw new Error('PUBLIC_BASE_URL must be an HTTPS origin');
for(const key of ['APP_ID','APP_SECRET','MCP_OWNER_PASSWORD'])if(!process.env[key])throw new Error('Missing '+key);
if(process.env.MCP_OWNER_PASSWORD.length<32)throw new Error('MCP_OWNER_PASSWORD must be at least 32 characters');
const resource=new URL('/mcp',base);
const {provider,approve,scope,clients}=createAuth({base,resource,password:process.env.MCP_OWNER_PASSWORD,statePath:process.env.STATE_PATH||'data/oauth.json',allowLocal:local});
const apiOrigin=resolveApiOrigin(process.env.FEISHU_API_BASE_URL);
const api=createFeishu(process.env.APP_ID,process.env.APP_SECRET,fetch,apiOrigin);
for(const key of ['ENABLE_WRITE','ENABLE_USER_OAUTH'])if(process.env[key]!==undefined&&!['true','false'].includes(process.env[key]))throw Error(key+' must be true or false');
const port=Number(process.env.PORT||8787);if(!Number.isInteger(port)||port<1||port>65535)throw Error('PORT must be 1-65535');
const version='1.0.3',allowWrite=process.env.ENABLE_WRITE==='true';
const catalog=[];registerTools({registerTool:(name,opts)=>catalog.push({name,readOnly:opts.annotations.readOnlyHint,destructive:opts.annotations.destructiveHint})},api,true);
const oauth=process.env.ENABLE_USER_OAUTH==='true'?createUserOAuth({base,apiOrigin,appId:process.env.APP_ID,appSecret:process.env.APP_SECRET,adminPassword:process.env.ADMIN_PASSWORD,scopes:process.env.USER_OAUTH_SCOPES,statePath:join(dirname(process.env.STATE_PATH||'data/oauth.json'),'user-oauth.enc.json'),clients}):null;
 catalog.push(...userCatalog(!!oauth));
const policy=createPolicy({statePath:process.env.POLICY_PATH||join(dirname(process.env.STATE_PATH||'data/oauth.json'),'policy.json'),catalog,allowWrite});
const telemetry=createTelemetry();
const app=express();
app.disable('x-powered-by');
app.use((_req,res,next)=>{res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-store'});next();});
app.use('/admin',createAdminRouter({base,password:process.env.ADMIN_PASSWORD,ownerPassword:process.env.MCP_OWNER_PASSWORD,policy,telemetry,clients,api,apiOrigin,version,oauth}));
app.get('/healthz',(_req,res)=>res.json({status:'ok'}));
const oauthPaths=new Set(['/register','/authorize','/approve','/token','/revoke','/mcp']);
const oauthErrors=new Set(['invalid_request','invalid_client','invalid_grant','invalid_scope','invalid_target','invalid_token','insufficient_scope','invalid_client_metadata','unsupported_grant_type','server_error','temporarily_unavailable','access_denied','unauthorized_client']);
// Log only metadata and fixed error categories; never log credentials, codes, states, or request URLs.
app.use((req,res,next)=>{
  if(!oauthPaths.has(req.path))return next();
  const path=req.path,method=req.method;let error;
  const json=res.json.bind(res);
  res.json=value=>{if(value&&typeof value.error==='string')error=oauthErrors.has(value.error)?value.error:'other';return json(value);};
  res.on('finish',()=>{
    const b=req.body||{},grant=['authorization_code','refresh_token'].includes(b.grant_type)?b.grant_type:undefined;
    const detail=path==='/token'?{grant,clientIdPresent:typeof b.client_id==='string',clientSecretPresent:typeof b.client_secret==='string',codePresent:typeof b.code==='string',verifierPresent:typeof b.code_verifier==='string',redirectPresent:typeof b.redirect_uri==='string',resourcePresent:typeof b.resource==='string',basicAuthPresent:/^Basic /i.test(req.headers.authorization||'')}:{};
    console.info('OAuth HTTP '+JSON.stringify({path,method,status:res.statusCode,error,...detail}));
  });
  next();
});
app.post('/approve',express.urlencoded({extended:false,limit:'4kb'}),approve);
app.get('/.well-known/oauth-authorization-server',(_req,res)=>res.json(createOAuthMetadata({provider,issuerUrl:base,scopesSupported:[scope]})));
const rateLimit={validate:{xForwardedForHeader:false}};
app.get('/.well-known/oauth-protected-resource',(_req,res)=>res.json({resource:resource.href,authorization_servers:[base.href],scopes_supported:[scope],resource_name:'Feishu MCP'}));
app.use(mcpAuthRouter({provider,issuerUrl:base,resourceServerUrl:resource,scopesSupported:[scope],resourceName:'Feishu MCP',authorizationOptions:{rateLimit},clientRegistrationOptions:{rateLimit,clientSecretExpirySeconds:0},tokenOptions:{rateLimit},revocationOptions:{rateLimit}}));
const auth=requireBearerAuth({verifier:provider,requiredScopes:[scope],expectedResource:resource,resourceMetadataUrl:getOAuthProtectedResourceMetadataUrl(resource)});
app.all('/mcp',auth);
app.post('/mcp',express.json({limit:'3mb'}),async(req,res)=>{
  const mcp=new McpServer({name:'feishu-mcp',version});
  registerTools(mcp,api,allowWrite,{policy,telemetry});
  registerUserTools(mcp,{oauth,clientId:req.auth?.clientId,grantKey:req.auth?.extra?.grantKey,policy,telemetry});
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{void transport.close();void mcp.close();});
  try{await mcp.connect(transport);await transport.handleRequest(req,res,req.body);}
  catch{if(!res.headersSent)res.status(500).json({jsonrpc:'2.0',error:{code:-32603,message:'Internal server error'},id:null});}
});
app.all('/mcp',(_req,res)=>res.status(405).set('Allow','POST').end());
// Do not expose Express parser stacks or request data in error responses.
app.use((err,req,res,next)=>{if(res.headersSent)return next(err);const status=err?.type==='entity.too.large'?413:err?.status===400?400:500;const message=status===413?'Request too large':status===400?'Invalid request':'Internal server error';if(req.path==='/mcp')return res.status(status).json({jsonrpc:'2.0',error:{code:status===400?-32700:-32603,message},id:null});res.status(status).json({error:message});});
const server=app.listen(port,process.env.HOST||'127.0.0.1',()=>console.log('Feishu MCP listening; upstream='+apiOrigin));
server.headersTimeout=15000;server.requestTimeout=60000;
let shuttingDown=false;
function shutdown(){if(shuttingDown)return;shuttingDown=true;server.close(()=>process.exit(0));setTimeout(()=>{server.closeAllConnections();process.exit(0);},30000).unref();}
process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown);

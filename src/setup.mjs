import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
if (existsSync('.env')) console.log('.env already exists; not overwritten.');
else {
  writeFileSync('.env',readFileSync('.env.example','utf8').replace('MCP_OWNER_PASSWORD=','MCP_OWNER_PASSWORD='+randomBytes(32).toString('base64url')),{mode:0o600,flag:'wx'});
  console.log('Created .env. Fill credentials locally.');
}

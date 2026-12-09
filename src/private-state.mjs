import {mkdirSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync,unlinkSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';

// Publish complete private state atomically. A failed write never replaces the previous file.
export function writePrivateState(path,contents){
 mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const tmp=path+'.'+randomUUID()+'.tmp';
 let fd,created=false;
 try{
  fd=openSync(tmp,'wx',0o600);created=true;
  writeFileSync(fd,contents,'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;
  renameSync(tmp,path);created=false;
 }finally{
  if(fd!==undefined)try{closeSync(fd);}catch{}
  if(created)try{unlinkSync(tmp);}catch{}
 }
}

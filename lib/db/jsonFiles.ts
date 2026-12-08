import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

let pending: Map<string, string | undefined> | undefined;
function replace(file: string, content: string | undefined): void {
  if (content === undefined) {fs.rmSync(file,{force:true});return;}
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {fs.writeFileSync(temporary,content,'utf8');fs.renameSync(temporary,file);}
  finally {fs.rmSync(temporary,{force:true});}
}
export function readJsonFile<T>(file: string, fallback: T): T {
  const key = path.resolve(file);
  if (pending?.has(key)) {const text=pending.get(key);return text===undefined?fallback:JSON.parse(text) as T;}
  try {return JSON.parse(fs.readFileSync(key,'utf8')) as T;}
  catch(error) {if((error as NodeJS.ErrnoException).code==='ENOENT')return fallback;throw error;}
}
export function writeJsonFile(file: string, value: unknown): void {
  const key=path.resolve(file), text=JSON.stringify(value,null,2);
  if(pending)pending.set(key,text);else replace(key,text);
}
export function removeJsonFile(file: string): void {
  const key=path.resolve(file);if(pending)pending.set(key,undefined);else replace(key,undefined);
}
/** Buffer synchronous ingest changes until success; roll back failed commits.
 * Each file is atomically renamed. A killed process can still require a retry,
 * so events are committed before fingerprints/cursors and writes are idempotent. */
export function jsonTransaction<T>(fn:()=>T):T {
  if(pending){const previous=new Map(pending);try{return fn();}catch(error){pending=previous;throw error;}}
  pending=new Map();
  let result:T;
  try {result=fn();}catch(error){pending=undefined;throw error;}
  const changes=pending;pending=undefined;
  const previous=new Map<string,string|undefined>();
  try {
    for(const [file,content] of changes){
      previous.set(file,fs.existsSync(file)?fs.readFileSync(file,'utf8'):undefined);
      replace(file,content);
    }
  }catch(error){for(const [file,content] of [...previous].reverse())replace(file,content);throw error;}
  return result;
}

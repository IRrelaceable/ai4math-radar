import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readState, writeState } from '@/lib/db/state';
import type { SourceSyncStatus } from '@/lib/db/sourceStatus';

export function publicStatuses(current:Record<string,SourceSyncStatus>, previous:Record<string,SourceSyncStatus>) {
  return Object.fromEntries(Object.entries(current).map(([id,value])=>{
    const {lastError:_error,lastFetchError:_fetch,...safe}=value;
    // Uncommitted recovery buffers must not leave the cloud cursor past work
    // that needs refetching on the next clean Actions checkout.
    if(value.processingStatus==='pending'||value.processingStatus==='error'||
      (value.pendingMaterials??0)+(value.pendingTranslations??0)+(value.pendingRelations??0)>0) {
      if(previous[id]?.cursor)safe.cursor=previous[id].cursor;else delete safe.cursor;
    }
    return [id,safe];
  }));
}
function previous<T>(file:string,fallback:T):T {
  try{return JSON.parse(execFileSync('git',['show',`HEAD:${file}`],{encoding:'utf8',stdio:['ignore','pipe','ignore']}));}catch{return fallback;}
}
export function preparePublicState() {
  const source='data/ingested/source-status.json',watch='data/ingested/watch-state.json';
  const statuses=readState<Record<string,SourceSyncStatus>>(source,{});
  const watches=readState<Record<string,{pending?:unknown[]}>>(watch,{});
  const old=previous<Record<string,{pending?:unknown[]}>>(watch,{});
  const safeWatches=Object.fromEntries(Object.entries(watches).flatMap(([key,value])=>
    value.pending?.length ? old[key]?[[key,old[key]]]:[] : [[key,value]]));
  fs.mkdirSync('.cache/json-return',{recursive:true});
  writeState(path.resolve('data/ingested/json-private-backup.json'),{statuses,watches});
  writeState(source,publicStatuses(statuses,previous(source,{})));
  writeState(watch,safeWatches);
  console.log(JSON.stringify({publicProgressPrepared:true,privateRecoveryBuffersUploaded:false}));
}
if(process.argv[1]?.replace(/\\/g,'/').endsWith('/prepare-public-state.ts'))preparePublicState();

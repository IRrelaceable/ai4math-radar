import fs from 'node:fs';
import path from 'node:path';
import {SeedStore} from '@/lib/db/seedStore';
import {appendIngestedEvents} from '@/lib/db/ingested';
import {reconcileReadings} from '@/lib/tracking/reconcile';

async function main(){
  const write=process.argv.includes('--write');
  const all=await new SeedStore().listEvents();
  const result=await reconcileReadings(all,{onProgress:n=>{if(n%50===0)console.log(`[tracking] ${n} cached readings checked`);}});
  const directory=path.resolve('.cache/tracking-reconciliation');fs.mkdirSync(directory,{recursive:true});
  const report={checkedAt:new Date().toISOString(),write,checked:result.checked,changes:result.changes.map(e=>({slug:e.slug,tracking:e.tracking})),held:result.held};
  let stored;
  if(write&&result.changes.length){
    const latest=new Map((await new SeedStore().listEvents()).map(e=>[e.slug,e]));
    for(const e of result.changes){
      const before=all.find(r=>r.slug===e.slug)!;
      if(JSON.stringify(latest.get(e.slug))!==JSON.stringify(before))throw new Error(`Record changed during reconciliation: ${e.slug}`);
    }
    stored=appendIngestedEvents(result.changes);
  }
  fs.writeFileSync(path.join(directory,write?'applied.json':'preview.json'),JSON.stringify({...report,stored},null,2));
  console.log(JSON.stringify({mode:write?'write':'preview',checked:result.checked,proposed:result.changes.length,held:result.held.length,stored,
    report:path.join(directory,write?'applied.json':'preview.json'),networkRequests:0,modelCalls:0}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});

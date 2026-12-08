import fs from 'node:fs';
import assert from 'node:assert/strict';
import { SeedStore } from '@/lib/db/seedStore';
import { readIngestedEvents } from '@/lib/db/ingested';
import { runDatasetQuery, type DatabaseQuery, type FeedQueryResult } from '@/lib/datasetQuery';
import { feedEventGroups } from '@/lib/feedEvents';
import { searchList, listSearchText } from '@/lib/staticData';
import { facetIdsOf, type FacetKey } from '@/lib/dimensions';
import type { StaticDataset } from '@/types';

async function main() {
  const all=await new SeedStore().listEvents();
  assert.equal(new Set(all.map(e=>e.slug)).size,all.length);
  let checks=0;const publicRecords:Record<string,number>={};
  for(const lang of ['zh','en'] as const){
    const data:StaticDataset=JSON.parse(fs.readFileSync(`public/data/${lang}.json`,'utf8'));
    publicRecords[lang]=data.events.length;
    for(const q of ['','Lean','定理','OpenAI','核验','%',"' OR 1=1 --"]){
      assert.deepEqual(runDatasetQuery(data,{kind:'search',lang,q}),searchList(data.events,data.topics,q,lang));checks++;
      for(const type of [undefined,'Research','People','Institutions','Funding','PolicyCommunity'])for(const options of [{},{since:'2026-11-01'},
        {year:'2026',tier:'S0'},{model:'GPT-4'},{facets:[{key:'math',value:'algebra-number-theory'}]}]){
        const request:DatabaseQuery={kind:'feed',lang,q,type,...options,page:2,pageSize:7};
        const expected=feedEventGroups(data.events).filter(({event,records})=>
          (!request.type||event.eventType===request.type)&&(!request.tier||event.sourceTier===request.tier)&&
          (!request.model||event.model?.includes(request.model))&&
          (!request.facets||request.facets.every(f=>facetIdsOf(event.facets,f.key as FacetKey).includes(f.value)))&&
          (!q||records.some(e=>listSearchText(e).toLowerCase().includes(q.toLowerCase())))&&
          records.some(e=>(!request.since||e.date>=request.since)&&(!request.year||e.date.startsWith(request.year)))).map(g=>g.event);
        const actual=runDatasetQuery(data,request) as FeedQueryResult;
        const totalPages=Math.max(1,Math.ceil(expected.length/7)),page=Math.min(2,totalPages);
        assert.deepEqual(actual,{events:expected.slice((page-1)*7,page*7),total:expected.length,totalPages,page});checks++;
      }
    }
    if(process.argv.includes('--compare-sqlite')){
      const {default:Database}=await import('better-sqlite3');
      const before=new Database('.cache/json-return/public-before.sqlite',{readonly:true});
      try {
        const old=before.prepare('SELECT payload FROM records WHERE lang=? ORDER BY ordinal').all(lang) as {payload:string}[];
        assert.deepEqual(data.events,old.map(r=>JSON.parse(r.payload)),'Public JSON differs from the validated previous site');
      }finally{before.close();}
    }
  }
  assert(!fs.readdirSync('public/data').some(name=>/\.sqlite(?:\.gz)?$/.test(name)));
  const report={storage:'json',ingested:readIngestedEvents().length,merged:all.length,publicRecords,queryChecks:checks,
    priorPublicDataIdentical:process.argv.includes('--compare-sqlite'),browserSqliteAssets:false};
  fs.mkdirSync('.cache',{recursive:true});fs.writeFileSync('.cache/json-audit.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
main().catch(error=>{console.error(error);process.exitCode=1;});

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { events } from '@/data/seed/events';
import type { ResearchEvent } from '@/types';

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.resetModules();});
async function setup() {
  const base=path.resolve('.cache/json-store-tests');fs.mkdirSync(base,{recursive:true});
  const directory=fs.mkdtempSync(path.join(base,'store-'));
  vi.spyOn(process,'cwd').mockReturnValue(directory);vi.stubEnv('RADAR_STORAGE','json');vi.resetModules();
  return {directory,store:await import('./ingested'),state:await import('./state'),db:await import('./sqlite')};
}
const record=(extra:Partial<ResearchEvent>={}):ResearchEvent=>({...events[0],id:'record',slug:'record',provenance:'automated',
  sourceUrl:'https://arxiv.org/abs/2612.00001',tracking:{eventId:'event-record',kind:'initial',relation:'independent',matchedBy:'seed'},...extra});

it('does not write reviewed out-of-scope applications back under a new slug or paper version',async()=>{
  const {store}=await setup();
  const blocked=record({slug:'new-committor-alias',sourceUrl:'https://arxiv.org/abs/2604.24245v9'});
  expect(store.appendIngestedEvents([blocked,record()])).toMatchObject({added:1,updated:0,skipped:1});
  expect(store.readIngestedEvents().map(e=>e.slug)).toEqual(['record']);
});

it('skips unchanged JSON, updates owned-source aliases without duplicate ids and retains prior content',async()=>{
  const {store,state,directory}=await setup();
  expect(store.appendIngestedEvents([record()])).toMatchObject({added:1,updated:0});
  expect(store.appendIngestedEvents([record({updatedAt:'2026-12-09'})])).toMatchObject({skipped:1});
  expect(store.appendIngestedEvents([record({id:'another-id',slug:'new-slug',sourceUrl:'https://arxiv.org/pdf/2612.00001v1.pdf',title:'Revised'})])).toMatchObject({updated:1,added:0});
  expect(store.readIngestedEvents()).toMatchObject([{id:'record',slug:'record',title:'Revised'}]);
  expect(state.readState(path.join(directory,'data/ingested/history/record-history.json'),[])).toMatchObject([{record:{title:events[0].title}}]);
});

it('protects curated JSON across layers and rejects unrelated slug collisions',async()=>{
  const {store}=await setup();
  const root=events.find(e=>e.slug==='openai-navier-stokes-finite-time-blow-up')!;
  const incoming={...root,provenance:'automated' as const,title:'Fetched new headline',date:'2026-12-02',githubUrl:undefined,sources:[]};
  store.appendIngestedEvents([incoming]);
  expect(store.readIngestedEvents()[0]).toMatchObject({title:root.title,date:'2026-09-08',githubUrl:root.githubUrl});
  expect(store.appendIngestedEvents([incoming])).toMatchObject({skipped:1});
  expect(()=>store.appendIngestedEvents([{...incoming,sourceUrl:'https://unrelated.example/paper'}])).toThrow('conflicts with curated slug');
});

it('stores two curated milestones citing one source without replacing either identity',async()=>{
  const {store}=await setup();
  const first=record({id:'history-1984',slug:'history-1984',provenance:'curated',date:'1984-01-01'});
  const second=record({id:'history-1989',slug:'history-1989',provenance:'curated',date:'1989-01-01'});
  expect(store.appendIngestedEvents([first,second])).toMatchObject({added:2,updated:0});
  expect(store.readIngestedEvents().map(e=>e.id)).toEqual(['history-1984','history-1989']);
  expect(store.appendIngestedEvents([{...second,title:'Reviewed adoption'}])).toMatchObject({updated:1,added:0});
  expect(store.readIngestedEvents()[0].title).toBe(first.title);
});

it('rolls back event, fingerprint and queue edits when processing or file replacement fails',async()=>{
  const {store,state,db,directory}=await setup();store.appendIngestedEvents([record()]);
  const revise=()=>{store.appendIngestedEvents([record({title:'Changed'})]);store.writeIngestedFingerprints([['record','changed']]);state.writeState(path.join(directory,'data/ingested/pending-relations.json'),[]);};
  expect(()=>db.withStorageTransaction(()=>{revise();throw new Error('interrupted');})).toThrow('interrupted');
  expect(store.readIngestedEvents()[0].title).toBe(events[0].title);
  expect(store.readIngestedFingerprints().size).toBe(0);
  const rename=fs.renameSync;let failed=false;
  vi.spyOn(fs,'renameSync').mockImplementation((from,to)=>{if(String(to).endsWith('fingerprints.json')&&!failed){failed=true;throw new Error('disk failure');}return rename(from,to);});
  expect(()=>db.withStorageTransaction(revise)).toThrow('disk failure');
  expect(store.readIngestedEvents()[0].title).toBe(events[0].title);
  expect(store.readIngestedFingerprints().size).toBe(0);
});

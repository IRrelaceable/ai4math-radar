import fs from 'node:fs';
import path from 'node:path';
import {afterEach,expect,it,vi} from 'vitest';
import {events} from '@/data/seed/events';
import type {DocumentReading,ResearchEvent} from '@/types';
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.resetModules();});

it('retains completed reading checkpoints when a later download fails',async()=>{
  const base=path.resolve('.cache/document-backfill-tests');fs.mkdirSync(base,{recursive:true});
  const directory=fs.mkdtempSync(path.join(base,'checkpoint-'));
  vi.spyOn(process,'cwd').mockReturnValue(directory);vi.stubEnv('RADAR_STORAGE','json');vi.resetModules();
  const {backfillDocumentReadings}=await import('./backfill');
  const {readIngestedEvents}=await import('@/lib/db/ingested');
  const records:ResearchEvent[]=[0,1].map(i=>({...events[0],id:`checkpoint-${i}`,slug:`checkpoint-${i}`,provenance:'automated',
    sourceUrl:`https://arxiv.org/abs/2612.9999${i}`,paperUrl:undefined,date:i?'2026-01-01':'2026-01-02',reading:undefined,
    tracking:{eventId:`event-checkpoint-${i}`,kind:'initial',relation:'independent',matchedBy:'seed'}}));
  const reading:DocumentReading={status:'read',format:'html',url:records[0].sourceUrl,capturedAt:new Date().toISOString(),
    totalCharacters:200,capturedCharacters:200,scope:'selected-sections',truncated:false,sections:[],citations:[],selectedText:''};
  await expect(backfillDocumentReadings(records,{directory:path.join(directory,'progress'),read:async item=>{
    if(item.id==='checkpoint-1'){await new Promise(r=>setTimeout(r,10));throw new Error('interrupted download');}
    return {...item,reading};
  }})).rejects.toThrow('interrupted download');
  expect(readIngestedEvents()).toMatchObject([{slug:'checkpoint-0',reading:{status:'read'}}]);
  expect(JSON.parse(fs.readFileSync(path.join(directory,'progress/document-queue.json'),'utf8'))).toHaveProperty('checkpoint-0');
});

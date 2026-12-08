import {expect,it} from 'vitest';
import {events} from '@/data/seed/events';
import type {RawResearchItem,ResearchEvent} from '@/types';
import {reconcileReadings} from './reconcile';

const url='https://arxiv.org/abs/2601.54321';
const root:ResearchEvent={...events[0],id:'root',slug:'root',title:'Noether formal proof system',summary:'A new mathematical proof system.',
  date:'2026-01-01',sourceUrl:url,paperUrl:url,githubUrl:undefined,sourceType:'arxiv',sourceTier:'S0',provenance:'curated',relatedWorks:[],tracking:undefined};
const incoming:ResearchEvent={...root,id:'incoming',slug:'incoming',provenance:'automated',date:'2026-11-01',
  title:'Independent audit of the Noether mathematical claims',summary:'We independently audit the mathematical claims in Noether and found a mismatch in Lemma 4.',
  sourceUrl:'https://arxiv.org/abs/2611.54321',paperUrl:'https://arxiv.org/abs/2611.54321',
  tracking:{eventId:'event-incoming',kind:'initial',relation:'independent',matchedBy:'seed'}};
const hydrate=(raw:RawResearchItem):RawResearchItem=>({...raw,referenceUrls:[url],reading:{status:'read',format:'html',url:raw.url!,capturedAt:'2026-12-08T00:00:00Z',
  totalCharacters:200,capturedCharacters:200,scope:'selected-sections',truncated:false,sections:[],selectedText:raw.abstract??'',
  citations:[{url,context:raw.abstract??''}]}});

it('uses newly read evidence to attach an existing standalone audit without rewriting its content',async()=>{
  const result=await reconcileReadings([root,incoming],{hydrate});
  expect(result.held).toHaveLength(0);
  expect(result.changes).toHaveLength(1);
  expect(result.changes[0]).toMatchObject({id:incoming.id,slug:incoming.slug,title:incoming.title,date:incoming.date,
    tracking:{eventId:'event-root',kind:'verification',relation:'same-event'}});
});

it('holds reparenting when another event already points at the old ID',async()=>{
  const child={...root,id:'child',slug:'child',title:'A community response',summary:'A short commentary on recent research.',
    sourceUrl:'https://example.org/response',paperUrl:undefined,tracking:{eventId:'event-child',kind:'initial' as const,relation:'related-event' as const,
    matchedBy:'curated' as const,relatedTo:{eventId:'event-incoming',kind:'response' as const}}};
  const result=await reconcileReadings([root,incoming,child],{hydrate});
  expect(result.changes).toHaveLength(0);
  expect(result.held[0].review.reason).toContain('incoming relations');
});

it('never reclassifies human-reviewed event membership',async()=>{
  const result=await reconcileReadings([root,{...incoming,provenance:'curated'}],{hydrate});
  expect(result.checked).toBe(0);expect(result.changes).toHaveLength(0);
});

it('retains a background citation without merging the new research into the cited event',async()=>{
  const standalone={...incoming,title:'A new proof search model',summary:'We introduce a separate model and compare it to previous research as a background baseline.'};
  const result=await reconcileReadings([root,standalone],{hydrate});
  expect(result.changes).toHaveLength(1);
  expect(result.changes[0].tracking).toMatchObject({eventId:'event-incoming',kind:'initial',relation:'related-event',relatedTo:{eventId:'event-root'}});
  expect(result.changes[0].relatedWorks).toContainEqual({title:root.title,url,relation:'related'});
});

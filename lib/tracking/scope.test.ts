import {expect,it} from 'vitest';
import {events} from '@/data/seed/events';
import type {ResearchEvent,EventLink} from '@/types';
import {isConfirmedTrackingUpdate,hasTrackingTargetHint} from './scope';
const old:ResearchEvent={...events[0],id:'old',slug:'old',tracking:{eventId:'event-old',kind:'initial',relation:'independent',matchedBy:'curated',projectId:'project-old'}};
const incoming=(link?:Partial<EventLink>):ResearchEvent=>({...events[0],id:'new',slug:'new',tracking:link?{
 eventId:'event-new',kind:'initial',relation:'independent',matchedBy:'heuristic',...link}:undefined});
it('holds independent history even when it cites an archived paper',()=>{
 const event={...incoming({}),relatedWorks:[{title:old.title,url:'/research/old',relation:'related' as const}]};
 expect(isConfirmedTrackingUpdate(event,[old])).toBe(false);
});
it('accepts a confirmed continuation of an archived event',()=>{
 expect(isConfirmedTrackingUpdate(incoming({eventId:'event-old',kind:'followup',relation:'same-event'}),[old])).toBe(true);
});
it('accepts a separately identified response to an archived event',()=>{
 expect(isConfirmedTrackingUpdate(incoming({relation:'related-event',relatedTo:{eventId:'event-old',kind:'response'}}),[old])).toBe(true);
});
it('defers a citation-only related-event edge as background literature',()=>{
 expect(isConfirmedTrackingUpdate(incoming({relation:'related-event',relatedTo:{eventId:'event-old',kind:'related'},
  evidence:{sourceUrl:'https://example.org/new',citedUrl:'https://example.org/old'}}),[old])).toBe(false);
});
it('accepts confirmed project inheritance and rejects unknown projects or targets',()=>{
 expect(isConfirmedTrackingUpdate(incoming({relation:'same-project',projectId:'project-old'}),[old])).toBe(false);
 expect(isConfirmedTrackingUpdate(incoming({relation:'same-project',projectId:'project-old',matchedToSlug:'old',
  evidence:{sourceUrl:'https://example.org/new',citedUrl:old.sourceUrl}}),[old])).toBe(true);
 expect(isConfirmedTrackingUpdate(incoming({relation:'same-project',projectId:'unknown'}),[old])).toBe(false);
 expect(isConfirmedTrackingUpdate(incoming({relation:'related-event',relatedTo:{eventId:'missing',kind:'response'}}),[old])).toBe(false);
});
it('permits maintenance of an existing record without creating a new event',()=>{
 expect(isConfirmedTrackingUpdate({...old,summary:'Updated summary'},[old])).toBe(true);
 expect(isConfirmedTrackingUpdate(incoming(),[old])).toBe(false);
});
it('does not expand a shared arXiv host into a tracking target',()=>{
 const archived={...old,sourceUrl:'https://arxiv.org/abs/2405.12345',paperUrl:'https://arxiv.org/abs/2405.12345',githubUrl:undefined};
 const unrelated={...incoming(),title:'ZetaGarden: A new theorem prover',summary:'A language model generates formal proofs.',sourceUrl:'https://arxiv.org/abs/2612.99999',paperUrl:'https://arxiv.org/abs/2612.99999',githubUrl:undefined};
 expect(hasTrackingTargetHint(unrelated,[archived])).toBe(false);
 expect(hasTrackingTargetHint({...unrelated,summary:'We reproduce the claims at https://arxiv.org/abs/2405.12345.'},[archived])).toBe(true);
});

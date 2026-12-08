import { expect, it } from 'vitest';
import { events } from '@/data/seed/events';
import type { PendingRelation } from '@/lib/db/materials';
import { noteEvidenceAttempt, planEvidenceRetries } from './evidenceRetry';

it('backs off failed leads and gives unseen jobs their turn', () => {
  const jobs: PendingRelation[] = Array.from({length:8},(_,i)=>({event:{...events[0],slug:`lead-${i}`},
    material:{id:`${i}`,title:'Lead',source:'press',sourceId:'event-news-search',sourceTier:'S3'},review:{reason:'missing origin',candidates:[]}}));
  const now=new Date('2026-11-30T00:00:00Z');
  for(const job of planEvidenceRetries(jobs,5,now))noteEvidenceAttempt(job,false,now);
  expect(planEvidenceRetries(jobs,5,now).map(x=>x.event.slug)).toEqual(['lead-5','lead-6','lead-7']);
  expect(planEvidenceRetries(jobs,8,now,true)).toHaveLength(8);
  expect(jobs[0].evidenceRetry?.lastError).toContain('No readable original');
});

it('does not refetch an academic primary post as though it were an unresolved media report', () => {
  const entry:PendingRelation={event:events[0],material:{id:'post',title:'Author commentary',source:'blog',sourceId:'event-news-search',sourceTier:'S2'},review:{reason:'ambiguous references',candidates:[]}};
  expect(planEvidenceRetries([entry])).toEqual([]);
});

it('retries untraced custom media leads with the same backoff as discovery leads', () => {
  const entry: PendingRelation = {event: events[0], material: {id:'custom-lead', title:'数学线索', source:'掘金',
    sourceId:'juejin-ai-math', sourceType:'news', sourceTier:'S3'}, review:{reason:'missing origin',candidates:[]}};
  const now = new Date('2026-12-08T00:00:00Z');
  expect(planEvidenceRetries([entry], 5, now)).toEqual([entry]);
  noteEvidenceAttempt(entry, false, now);
  expect(planEvidenceRetries([entry], 5, now)).toEqual([]);
  entry.material!.originalSource = {url:'https://arxiv.org/abs/2610.00001',tier:'S0'};
  expect(planEvidenceRetries([entry], 5, now, true)).toEqual([]);
});

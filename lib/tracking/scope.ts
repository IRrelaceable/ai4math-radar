import type {ResearchEvent} from '@/types';
import {eventIdOf,eventLinkOf} from '@/lib/event-id';
import {findIdentityCandidates} from '@/lib/event-identity';

/** A shared host or a shared bibliography alone does not identify a target. */
export function hasTrackingTargetHint(event:ResearchEvent,archive:Iterable<ResearchEvent>):boolean {
  const records=[...archive];
  if(records.some(record=>record.id===event.id))return true;
  return findIdentityCandidates(event,records,5).some(candidate=>candidate.signals?.some(signal=>
    /^(arXiv:|DOI:|repo:|url:|alias:|prior-artifact$|named-work$|series:|collection:|collection-hint:)/.test(signal)));
}

/** A tracking-only run accepts confirmed continuations, not background citations. */
export function isConfirmedTrackingUpdate(event:ResearchEvent,archive:Iterable<ResearchEvent>):boolean {
  const records=[...archive];
  if(records.some(record=>record.id===event.id))return true;
  const link=eventLinkOf(event);
  if(!link||link.relation==='independent')return false;
  if(link.relation==='related-event')return Boolean(link.relatedTo&&link.relatedTo.kind!=='related'&&records.some(record=>eventIdOf(record)===link.relatedTo!.eventId));
  if(link.relation==='same-event')return records.some(record=>eventIdOf(record)===link.eventId);
  const projectKnown=link.projectId&&records.some(record=>eventLinkOf(record)?.projectId===link.projectId);
  const reviewed=link.matchedBy==='curated'||link.matchedBy==='seed';
  const targetKnown=link.matchedToSlug&&records.some(record=>record.slug===link.matchedToSlug);
  return Boolean(projectKnown&&(reviewed||targetKnown&&link.evidence?.citedUrl));
}

import type {RawResearchItem,ResearchEvent} from '@/types';
import {curatedEventLinks} from '@/data/seed/event-links';
import {isCuratedRecord} from '@/lib/curatedRecord';
import {readCachedDocument} from '@/lib/documents/reader';
import {bindDeclaredRelease} from '@/lib/documents/releases';
import {arxivVersionOf} from '@/lib/utils';
import {eventIdOf,eventLinkOf,linkIncomingEvents,type TrackingReview} from '@/lib/tracking';
import {primaryArtifactUrls} from '@/lib/event-id';
import {canonicalRecordUrl} from '@/lib/recordIdentity';

function artifactKey(url:string){
  const paper=arxivVersionOf(url);if(paper)return `arxiv:${paper.id}`;
  const repo=/^https:\/\/github.com\/([^/#?]+\/[^/#?]+)/i.exec(url)?.[1];
  return repo?`repo:${repo.toLowerCase()}`:canonicalRecordUrl(url);
}

/** Recheck standalone automated records after body capture, using cached
 * evidence and the ordinary rules. Human decisions and existing line members
 * remain intact; changing an ID already referenced elsewhere requires review. */
export async function reconcileReadings(all:ResearchEvent[],{
  hydrate=readCachedDocument,
  onProgress,
}: {hydrate?:(item:RawResearchItem)=>RawResearchItem|undefined;onProgress?:(checked:number)=>void}={}) {
  const changes:ResearchEvent[]=[], held:{slug:string;review:TrackingReview}[]=[];
  const byArtifact=new Map<string,ResearchEvent[]>();
  for(const record of all)for(const url of primaryArtifactUrls(record)){
    const key=artifactKey(url);byArtifact.set(key,[...(byArtifact.get(key)??[]),record]);
  }
  let checked=0;
  for(const event of all){
    const oldLink=eventLinkOf(event);
    if(isCuratedRecord(event)||curatedEventLinks[event.slug]||oldLink?.matchedBy==='curated'||oldLink?.relation!=='independent')continue;
    const raw:RawResearchItem={id:event.id,title:event.title,abstract:event.summary,source:event.sourceType,sourceType:event.sourceType,
      url:arxivVersionOf(event.sourceUrl)?event.sourceUrl:event.paperUrl??event.sourceUrl};
    const cached=hydrate(raw);
    if(cached?.reading?.status!=='read')continue;
    const material=bindDeclaredRelease(cached,all);
    checked++;
    onProgress?.(checked);
    // Body reconciliation requires an explicit citation or an author-declared
    // release artifact. Index those artifacts once, rather than repeatedly
    // searching the entire archive for every bibliography entry.
    const cited=[...(material.referenceUrls??[]),...(material.reading?.citations.map(c=>c.url)??[]),
      ...(material.responseEvidence?[material.responseEvidence.targetUrl]:[])];
    const pool=[...new Map(cited.flatMap(url=>byArtifact.get(artifactKey(url))??[]).filter(e=>e.slug!==event.slug).map(e=>[e.slug,e])).values()];
    if(!pool.length)continue;
    const [next]=await linkIncomingEvents([{...event,tracking:undefined}],pool,{
      materials:new Map([[event.slug,material]]),defer:(_,review)=>held.push({slug:event.slug,review}),
    });
    if(!next?.tracking)continue;
    if(next.tracking.relation==='independent'){
      if(JSON.stringify(next.relatedWorks)!==JSON.stringify(event.relatedWorks))changes.push({...event,relatedWorks:next.relatedWorks,updatedAt:new Date().toISOString()});
      continue;
    }
    const oldId=eventIdOf(event);
    if(next.tracking.eventId!==oldId&&all.some(e=>e.slug!==event.slug&&(eventIdOf(e)===oldId||eventLinkOf(e)?.relatedTo?.eventId===oldId))){
      held.push({slug:event.slug,review:{reason:'The current event ID already has members or incoming relations; review before reparenting',candidates:[]}});
      continue;
    }
    changes.push({...next,updatedAt:new Date().toISOString()});
  }
  return {checked,changes,held};
}

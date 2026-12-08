import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { events } from '@/data/seed/events';
import { mergeEvents } from './seedStore';
import { RadarDatabase } from './sqlite';
import { findCandidates, linkIncomingEvents } from '@/lib/tracking';
import { eventIdOf, primaryArtifactUrls } from '@/lib/event-id';
import { classifyRelation } from '@/lib/relation-classifier';
import { localizeEvent } from '@/lib/i18n/localize';
import type { ResearchEvent } from '@/types';

const root = events.find(e => e.slug === 'openai-navier-stokes-finite-time-blow-up')!;
const audit = events.find(e => e.slug === 'navier-stokes-lost-in-translation-lean-mismatch')!;
const fetched: ResearchEvent = {...root, id: 'feed-copy', title: 'On the Navier–Stokes Millennium Prize Problem',
  date: '2026-12-02', sourceType: 'news', githubUrl: undefined, provenance: 'automated',
  sources: [{url: root.sourceUrl, tier: 'S1', publishedAt: '2026-12-02'}],
  translations: {zh: {title: '回采的新标题', summary: '回采的新摘要。'}}, updatedAt: '2026-12-08'};

it('recalls the September Navier–Stokes release and never merges its audit into LeanEuclid', async () => {
  const archive = mergeEvents(events, [fetched]);
  const canonical = archive.find(e => e.slug === root.slug)!;
  expect(canonical).toMatchObject({id: root.id, title: root.title, date: '2026-09-08', sourceType: 'blog', githubUrl: root.githubUrl});
  expect(localizeEvent(canonical, 'en').title).toBe(root.title);
  expect(localizeEvent(canonical, 'zh').title).not.toBe('回采的新标题');
  expect(primaryArtifactUrls(canonical)).toContain('https://github.com/openai/NavierStokesAndEuler');
  const pool = archive.filter(e => e.slug !== audit.slug && e.date <= audit.date);
  const incoming = {...audit, slug: '__uncurated_navier_audit', tracking: undefined};
  const candidates = findCandidates(incoming, pool);
  expect(candidates.some(c => eventIdOf(c.event) === eventIdOf(root))).toBe(true);
  expect(await classifyRelation(incoming, candidates, {rulesOnly: true})).toMatchObject({
    relation: 'same-event', updateKind: 'verification', targetEventId: eventIdOf(root),
  });
  const [written] = await linkIncomingEvents([incoming], pool);
  expect(written.tracking).toMatchObject({eventId: eventIdOf(root), kind: 'verification', relation: 'same-event'});
});

it('repairs an imported SQLite overlay with history and protects subsequent automatic writes', () => {
  const parent = path.resolve('.cache/curated-collision'); fs.mkdirSync(parent, {recursive: true});
  const directory = fs.mkdtempSync(path.join(parent, 'archive-'));
  const db = new RadarDatabase(path.join(directory, 'tracker.sqlite'), true);
  try {
    db.putRecords([root], 'seed', true);
    db.putRecords([fetched], 'ingested', true); // simulate the pre-fix migrated archive
    expect(db.repairCuratedOverlays()).toEqual({repaired: [root.slug], conflicts: []});
    expect(db.records('ingested')[0]).toMatchObject({id: root.id, date: '2026-09-08', githubUrl: root.githubUrl});
    const previous = db.connection.prepare('SELECT payload FROM record_history').get() as {payload: string};
    expect(JSON.parse(previous.payload)).toMatchObject({title: fetched.title, date: '2026-12-02'});
    expect(db.repairCuratedOverlays().repaired).toEqual([]);
    expect(db.putRecords([fetched])).toMatchObject({added: 0, updated: 0, skipped: 1});
    const addedEvidence = {url: 'https://example.org/navier-review', tier: 'S2' as const};
    expect(db.putRecords([{...fetched, sources: [...fetched.sources!, addedEvidence]}]).updated).toBe(1);
    expect(db.putRecords([fetched])).toMatchObject({added: 0, updated: 0, skipped: 1});
    expect(db.records('ingested')[0].sources).toContainEqual(addedEvidence);
    expect(() => db.putRecords([{...fetched, sourceUrl: 'https://unrelated.example/work'}])).toThrow('conflicts with curated slug');
    expect(db.records('ingested')[0].title).toBe(root.title);
    db.check();
  } finally {db.close(); fs.rmSync(directory, {recursive: true, force: true});}
});

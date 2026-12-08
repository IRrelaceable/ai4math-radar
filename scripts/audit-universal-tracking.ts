import fs from 'node:fs';
import path from 'node:path';
import { SeedStore } from '@/lib/db/seedStore';
import { buildTrackingIdentities } from '@/lib/tracking/identities';
import { createAllEventDiscovery, createAllEventNewsDiscovery } from '@/lib/sources/eventDiscovery';
import { chineseGaps } from '@/lib/i18n/repair';

/** Live service checks and a complete inventory, with no generation or publication. */
async function main() {
  const all = await new SeedStore().listEvents();
  const identities = buildTrackingIdentities(all);
  const directory = path.resolve('.cache/universal-discovery-audit');
  fs.mkdirSync(directory, { recursive: true });
  const options = { directory, maxBatches: 1 };
  const sources = [createAllEventDiscovery(() => all, options), createAllEventNewsDiscovery(() => all, options)];
  const checks = await Promise.allSettled(sources.map(async (source) => {
    const items = await source.fetchRecent({ limit: 100 });
    fs.writeFileSync(path.join(directory, `${source.id}-materials.json`), JSON.stringify(items, null, 2));
    return { source: source.id, count: items.length, issue: source.lastFetchIssue };
  }));
  const coverage = sources.map(({ id }, i) => checks[i].status === 'fulfilled' ? checks[i] : { source: id, error: String((checks[i] as PromiseRejectedResult).reason) });
  const report = { checkedAt: new Date().toISOString(), archiveRecords: all.length, eventIdentities: identities.length,
    eventsWithoutRepositories: identities.filter(({ repositories }) => !repositories.length).length,
    papersRead: all.filter(({ reading }) => reading?.status === 'read').length,
    chineseGaps: all.filter((record) => chineseGaps(record).missing.length).length,
    sources: coverage, note: 'The inventory covers every event. This service check attempts one rotating partition per service, not every target.' };
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'acceptance.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

import { writeState } from '@/lib/db/state';
import fs from 'node:fs';
import path from 'node:path';
import { SeedStore } from '@/lib/db/seedStore';
import { buildTrackingIdentities } from '@/lib/tracking/identities';
import { backfillDocumentReadings } from '@/lib/documents/backfill';
import { compactReading } from '@/lib/documents/reader';
import { appendIngestedEvents } from '@/lib/db/ingested';
import { reconcileReadings } from '@/lib/tracking/reconcile';

async function main() {
  const args = process.argv.slice(2);
  const value = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const limit = Number(value('limit') ?? 10);
  if (!Number.isInteger(limit) || limit < 1) throw new Error('limit must be a positive integer');
  const all = await new SeedStore().listEvents();
  if (args.includes('--compact')) {
    const records = all.filter(({ reading }) => reading?.status === 'read').map((record) => ({ ...record, reading: compactReading(record.reading) }));
    console.log(JSON.stringify({ compacted: records.length, ...appendIngestedEvents(records) })); return;
  }
  const directory = path.resolve('data/ingested/discovery'); fs.mkdirSync(directory, { recursive: true });
  const identities = buildTrackingIdentities(all);
  writeState(path.join(directory, 'all-events.json'), { generatedAt: new Date().toISOString(), identities });
  if (args.includes('--inventory-only')) {
    console.log(JSON.stringify({ eventIdentities: identities.length, papersRead: all.filter(({ reading }) => reading?.status === 'read').length })); return;
  }
  const report = await backfillDocumentReadings(all, { limit, slug: value('slug'), directory,
    onProgress: ({completed,total,status})=>{if(completed%10===0||completed===total)console.log(`[documents] ${completed}/${total} checkpointed; last=${status}`);} });
  writeState(path.join(directory, 'document-report.json'), report);
  const reconciliation=await reconcileReadings(await new SeedStore().listEvents());
  if(reconciliation.changes.length)appendIngestedEvents(reconciliation.changes);
  writeState(path.join(directory,'tracking-reconciliation.json'),{checkedAt:new Date().toISOString(),checked:reconciliation.checked,
    changed:reconciliation.changes.map(e=>e.slug),held:reconciliation.held});
  console.log(`[tracking] ${reconciliation.checked} cached readings checked, ${reconciliation.changes.length} updated, ${reconciliation.held.length} held for review`);
  console.log(JSON.stringify({ eventIdentities: identities.length, ...report }));
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

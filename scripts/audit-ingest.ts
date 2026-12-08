import path from 'node:path';
import { writeState, readState } from '@/lib/db/state';
import { readSourceStatuses } from '@/lib/db/sourceStatus';
import { writeIngestHealth } from '@/lib/db/ingestHealth';

const report = writeIngestHealth(readSourceStatuses());
writeState(path.resolve('.cache/sqlite-health.json'), report);
writeState(path.resolve('.cache/sqlite-discovery.json'), readState(path.resolve('data/ingested/discovery/full-sweep.json'), {}));
console.log(JSON.stringify({ healthy: report.healthy, ...report.totals, fetchFailures: report.fetchFailures.length }));
// This command is also usable as a CI completion gate; the ordinary sync still
// publishes valid records even when another material is held for retry.
if (!report.healthy) process.exitCode = 2;

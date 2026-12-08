import type { PendingRelation } from '@/lib/db/materials';
import { needsOriginalSource } from '@/lib/sourceProvenance';

/** Failed leading entries cannot crowd out unseen evidence jobs forever. */
export function planEvidenceRetries(entries: PendingRelation[], limit = 5, now = new Date(), force = false) {
  return entries.filter(({ material, evidenceRetry }) => material && needsOriginalSource(material) &&
    (force || !evidenceRetry || Date.parse(evidenceRetry.nextAttemptAt) <= now.valueOf()))
    .sort((a,b) => (a.evidenceRetry?.lastAttemptAt ?? '').localeCompare(b.evidenceRetry?.lastAttemptAt ?? ''))
    .slice(0, limit);
}

export function noteEvidenceAttempt(entry: PendingRelation, improved: boolean, now = new Date()) {
  const attempts = (entry.evidenceRetry?.attempts ?? 0) + 1;
  entry.evidenceRetry = { attempts, lastAttemptAt: now.toISOString(),
    nextAttemptAt: new Date(now.valueOf() + Math.min(24 * 3_600_000, 30 * 60_000 * 2 ** Math.min(attempts - 1, 6))).toISOString(),
    ...(!improved && { lastError: 'No readable original artifact was verified; retain the lead without assigning it to a timeline' }) };
}

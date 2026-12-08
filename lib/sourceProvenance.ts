import type { RawResearchItem } from '@/types';

/** Media feeds supply leads. Custom source ids do not grant permission to
 * publish an untraced report. */
export function needsOriginalSource(item: Pick<RawResearchItem, 'sourceTier' | 'originalSource'>): boolean {
  return item.sourceTier === 'S3' && !item.originalSource;
}

import { expect, it } from 'vitest';
import { publicStatuses } from '@/scripts/prepare-public-state';
import type { SourceSyncStatus } from './sourceStatus';
it('retains successful cursors but freezes unfinished sources and omits private error bodies',()=>{
  const source=(id:string,extra:Partial<SourceSyncStatus>={}):SourceSyncStatus=>({id,label:id,status:'success',cursor:'2026-12-08',...extra});
  const safe=publicStatuses({ready:source('ready'),pending:source('pending',{pendingRelations:1,lastError:'private error',lastFetchError:'private response'}),
    first:source('first',{processingStatus:'pending'})},{pending:source('pending',{cursor:'2026-11-01'})});
  expect(safe.ready.cursor).toBe('2026-12-08');expect(safe.pending.cursor).toBe('2026-11-01');
  expect(safe.pending).not.toHaveProperty('lastError');expect(safe.pending).not.toHaveProperty('lastFetchError');
  expect(safe.first).not.toHaveProperty('cursor');
});

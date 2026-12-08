import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { materialRetryDelay, stageMaterials } from './materials';
import { inspectIngestHealth } from './ingestHealth';
import type { RawResearchItem } from '@/types';

it('retains the reason for deferring independent history without acknowledging unselected records',()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'material-tracking-scope-'));
 try{
  const items:RawResearchItem[]=[{id:'independent',title:'Independent paper',source:'fixture'},{id:'later',title:'Later paper',source:'fixture'}];
  const stage=stageMaterials('fixture',items,false,{directory,limit:1});
  stage.finish([],[{item:stage.items[0],reason:'Deferred: tracking-only scope'}]);
  const entries=JSON.parse(fs.readFileSync(path.join(directory,'materials/source-fixture.json'),'utf8'));
  expect(entries[0]).toMatchObject({handled:true,decision:{status:'excluded',reason:'Deferred: tracking-only scope'}});
  expect(entries[1].handled).toBeUndefined();
  expect(stageMaterials('fixture',[],false,{directory}).items.map(item=>item.id)).toEqual(['later']);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});

it('finishes only the selected batch and leaves unselected materials ready for the next pass',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'material-batch-'));
  try{
    const items=Array.from({length:3},(_,i):RawResearchItem=>({id:`batch-${i}`,title:`Research ${i}`,source:'fixture'}));
    const first=stageMaterials('fixture',items,false,{directory,limit:1});
    expect(first.items.map(i=>i.id)).toEqual(['batch-0']);first.finish();
    const next=stageMaterials('fixture',[],false,{directory,limit:1});
    expect(next.items.map(i=>i.id)).toEqual(['batch-1']);
    expect(inspectIngestHealth(directory).totals.materials).toBe(2);
    next.finish();expect(stageMaterials('fixture',[],false,{directory}).items.map(i=>i.id)).toEqual(['batch-2']);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});

it('keeps retrying after five failures at low frequency, caps slow jobs and clears recovered errors', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'material-retry-'));
  let clock = Date.parse('2026-11-30T00:00:00Z');
  const options = { directory, now: () => clock };
  const item: RawResearchItem = { id: 'retry', title: 'A theorem prover', source: 'fixture', sourceId: 'fixture' };
  try {
    for (let attempt = 1; attempt <= 5; attempt++) {
      const stage = stageMaterials('fixture', [item], false, options);
      expect(stage.items).toEqual([item]);
      stage.finish([{ item, error: 'provider unavailable' }]);
      expect(stageMaterials('fixture', [], false, options).items).toHaveLength(0);
      clock += materialRetryDelay(attempt);
    }
    const pending = inspectIngestHealth(directory, new Date(clock));
    expect(pending.totals).toMatchObject({ materials: 1, slowRetries: 1 });
    expect(pending.materials[0]).toMatchObject({ attempts: 5, due: true });
    const stage = stageMaterials('fixture', [], false, options);
    expect(stage.items).toEqual([item]);
    stage.finish();
    expect(inspectIngestHealth(directory).totals.materials).toBe(0);
    const [saved] = JSON.parse(fs.readFileSync(path.join(directory, 'materials/source-fixture.json'), 'utf8'));
    expect(saved).toMatchObject({ handled: true });
    expect(saved.lastError).toBeUndefined();
    expect(saved.nextAttemptAt).toBeUndefined();
    expect(materialRetryDelay(20)).toBe(7 * 86_400_000);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

it('limits overdue slow retries without crowding out fresh material', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'material-fairness-'));
  try {
    const items = Array.from({ length: 4 }, (_, i): RawResearchItem => ({ id: `slow-${i}`, title: 'A proof', source: 'fixture' }));
    const initial = stageMaterials('fixture', items, true, { directory });
    initial.finish(items.map((item) => ({ item, error: 'failure' })));
    const file = path.join(directory, 'materials/source-fixture.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const item of saved) { item.attempts = 5; item.nextAttemptAt = '2026-01-01T00:00:00Z'; }
    fs.writeFileSync(file, JSON.stringify(saved));
    const next = stageMaterials('fixture', [{ id: 'fresh', title: 'New result', source: 'fixture' }], false, { directory });
    expect(next.items.map((item) => item.id)).toEqual(['fresh', 'slow-0', 'slow-1']);
    expect(stageMaterials('fixture', [], true, { directory }).items).toHaveLength(5);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

it('does not let obsolete retries overwrite a newer snapshot and detects source reversions', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'material-version-'));
  const original: RawResearchItem = {id: 'article', title: 'Original result', source: 'fixture', url: 'https://example.org/result'};
  const revision = {...original, title: 'Corrected result'};
  try {
    stageMaterials('fixture', [original], false, {directory}).finish([{item: original, error: 'provider failed'}]);
    const newer = stageMaterials('fixture', [revision], false, {directory});
    expect(newer.items).toEqual([revision]); newer.finish();
    expect(stageMaterials('fixture', [], false, {directory}).items).toEqual([]);
    expect(stageMaterials('fixture', [revision], false, {directory}).items).toEqual([]);
    const reverted = stageMaterials('fixture', [original], false, {directory});
    expect(reverted.items).toEqual([original]); reverted.finish();
    expect(stageMaterials('fixture', [original], false, {directory}).items).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(directory, 'materials/source-fixture.json'), 'utf8'))).toHaveLength(2);
  } finally { fs.rmSync(directory, {recursive: true, force: true}); }
});

import { RadarDatabase } from "./db/sqlite";
import { events as seeds } from "@/data/seed/events";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import type { ResearchEvent, StaticDataset } from "@/types";

const run = promisify(execFile);
const repo = process.cwd();

it.each(['json','sqlite'])('%s: tracking-only defers independent history before model calls and retains its source snapshot',async storage=>{
 const dir=await fs.mkdtemp(path.join(path.resolve(repo,'.cache'),'tracking-only-'));
 const state=path.join(dir,'data/ingested');await fs.mkdir(state,{recursive:true});
 const database=storage==='sqlite'?new RadarDatabase(path.join(dir,'tracker.sqlite'),true):undefined;
 if(database){database.putRecords(seeds.slice(0,1),'seed',true);database.connection.prepare('INSERT INTO metadata VALUES (?,?)').run('migration_complete','fixture');}
 let modelCalls=0,feedCalls=0;
 const server=createServer((req,res)=>{
  if(req.method==='POST'){modelCalls++;res.writeHead(500).end('No model call expected');return;}
  feedCalls++;res.writeHead(200,{'Content-Type':'application/rss+xml'}).end(`<rss><channel><item>
   <title>ZetaGarden: An Independent Neural Theorem Prover</title><link>https://arxiv.org/abs/2699.99999</link>
   <description>A language model generates formal proofs using a new standalone proof search method.</description>
   <pubDate>Tue, 08 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>`);
 });
 try{
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await fs.writeFile(path.join(state,'custom-sources.json'),JSON.stringify([{id:'tracking-fixture',label:'Tracking fixture',mode:'rss',url:base,sourceType:'arxiv',sourceTier:'S2',defaultEventType:'Research'}]));
  const sync=(extra:string[]=[])=>run(process.execPath,[path.join(repo,'node_modules/tsx/dist/cli.mjs'),'--tsconfig',path.join(repo,'tsconfig.json'),
   path.join(repo,'scripts/ingest.ts'),'--source=tracking-fixture','--tracking-only',...extra],{cwd:dir,timeout:60_000,
   env:{...process.env,RADAR_STORAGE:storage,...(database?{RADAR_DB_PATH:database.file}:{}),DATABASE_URL:'',
    LLM_PROVIDER:'openai-compatible',LLM_API_URL:base,LLM_API_KEY:'test-only',LLM_MODEL:'fixture'}});
  await sync();const fetched=feedCalls;await sync(['--pending-only']);
  const materials=database?database.readState<any[]>('materials/source-tracking-fixture.json'):
   JSON.parse(await fs.readFile(path.join(state,'materials/source-tracking-fixture.json'),'utf8'));
  expect(materials).toHaveLength(1);
  expect(materials[0]).toMatchObject({handled:true,item:{title:expect.stringContaining('ZetaGarden')},
   decision:{status:'excluded',reason:expect.stringContaining('Tracking-only scope')}});
  const stored=database?database.records('ingested'):await fs.readFile(path.join(state,'events.json'),'utf8').then(JSON.parse).catch(()=>[]);
  expect(stored).toEqual([]);expect(modelCalls).toBe(0);expect(feedCalls).toBe(fetched);
  expect(database?database.stateKeys('documents/').length:await fs.readdir(path.join(state,'documents')).then(files=>files.length).catch(()=>0)).toBe(0);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));database?.close();await fs.rm(dir,{recursive:true,force:true});}
},180_000);

it.each(['json', 'sqlite'])('%s: custom media leads stay pending before model enrichment and survive reruns', async storage => {
  const cache = path.resolve(repo, '.cache'); await fs.mkdir(cache, {recursive:true});
  const dir = await fs.mkdtemp(path.join(cache, 'media-gate-'));
  const state = path.join(dir, 'data/ingested'); await fs.mkdir(state, {recursive:true});
  const database = storage === 'sqlite' ? new RadarDatabase(path.join(dir, 'tracker.sqlite'), true) : undefined;
  if (database) {
    database.putRecords(seeds.slice(0, 1), 'seed', true);
    database.connection.prepare('INSERT INTO metadata VALUES (?,?)').run('migration_complete', 'fixture');
  }
  let modelCalls = 0, feedCalls = 0;
  const server = createServer(async (req, res) => {
    if (req.method === 'POST') {modelCalls++; res.writeHead(500).end('No enrichment expected'); return;}
    feedCalls++;
    res.writeHead(200, {'Content-Type':'application/rss+xml'}).end(`<rss><channel><item>
      <title>初中数学：面积公式的证明</title><link>http://unavailable.example/media</link>
      <description>数学课堂上的证明技巧。</description><pubDate>Tue, 08 Dec 2026 00:00:00 GMT</pubDate>
      </item></channel></rss>`);
  });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // An invalid scheme cannot be fetched as a public report, so this test
    // reaches the actual ingest gate without depending on an external site.
    await fs.writeFile(path.join(state, 'custom-sources.json'), JSON.stringify([{id:'custom-cn',label:'Chinese leads',
      mode:'rss',url:base,sourceType:'news',sourceTier:'S3',defaultEventType:'Research',
      defaultResearchArea:'Mathematical Reasoning & LLMs',allowNonAI4Math:true,includeKeywords:['数学','证明']} ]));
    const sync = (extra:string[]=[]) => run(process.execPath, [path.join(repo,'node_modules/tsx/dist/cli.mjs'), '--tsconfig',
      path.join(repo,'tsconfig.json'), path.join(repo,'scripts/ingest.ts'), '--source=custom-cn',...extra],
      {cwd:dir,timeout:60_000,env:{...process.env,RADAR_STORAGE:storage,...(database?{RADAR_DB_PATH:database.file}:{}),
        DATABASE_URL:'',LLM_PROVIDER:'openai-compatible',LLM_API_URL:base,LLM_API_KEY:'test-only',LLM_MODEL:'fixture'}});
    await sync(); await sync();
    const fetchCount=feedCalls;
    const beforeStatus=database?database.readState<any>('source-status.json')['custom-cn']:
      JSON.parse(await fs.readFile(path.join(state,'source-status.json'),'utf8'))['custom-cn'];
    await sync(['--pending-only','--limit=1']);
    const afterStatus=database?database.readState<any>('source-status.json')['custom-cn']:
      JSON.parse(await fs.readFile(path.join(state,'source-status.json'),'utf8'))['custom-cn'];
    expect(feedCalls).toBe(fetchCount);
    expect(afterStatus.lastFetchAttemptAt).toBe(beforeStatus.lastFetchAttemptAt);
    expect(afterStatus.lastFetchSuccessAt).toBe(beforeStatus.lastFetchSuccessAt);
    const queued = database ? database.readState<any[]>('pending-relations.json')!
      : JSON.parse(await fs.readFile(path.join(state,'pending-relations.json'),'utf8'));
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({enrichmentPending:true,material:{sourceId:'custom-cn'},
      review:{reason:expect.stringContaining('verified original artifact')}});
    const stored = database ? database.records('ingested')
      : await fs.readFile(path.join(state,'events.json'),'utf8').then(JSON.parse).catch(()=>[]);
    expect(stored).toEqual([]);
    expect(modelCalls).toBe(0);
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    database?.close(); await fs.rm(dir,{recursive:true,force:true});
  }
}, 180_000);

it.each(["json", "sqlite"])("%s: persists source text, recovers a queued version and resolves a held relation from better evidence", async (storage) => {
  const cache = path.resolve(repo, ".cache");
  await fs.mkdir(cache, { recursive: true });
  const dir = await fs.mkdtemp(path.join(cache, "ingest-integration-"));
  const state = path.join(dir, "data", "ingested");
  await fs.mkdir(state, { recursive: true });
  const database = storage === 'sqlite' ? new RadarDatabase(path.join(dir, 'tracker.sqlite'), true) : undefined;
  if (database) {
    database.putRecords(seeds, 'seed', true);
    database.connection.prepare('INSERT INTO metadata VALUES (?,?)').run('migration_complete', 'fixture');
  }
  const put = async (name: string, value: any) => {
    if (!database || name === 'custom-sources') return fs.writeFile(path.join(state, `${name}.json`), JSON.stringify(value));
    if (name === 'events') database.putRecords(value, 'ingested', true);
    else database.writeState(`${name}.json`, value);
  };
  const get = async (name: string): Promise<any> => !database
    ? JSON.parse(await fs.readFile(path.join(state, `${name}.json`), 'utf8'))
    : name === 'events' ? database.records('ingested') : database.readState(`${name}.json`);


  const slug = "reviewing-lean-proof-search-with-language-models";
  let reference = "We study manuscripts released by OpenAI as part of research on Lean proof search with large language models.";
  let providerStatus = 200;
  let feedStatus = 200;
  let modelCalls = 0;
  const server = createServer(async (req, res) => {
    if (req.method === "GET") {
      if (feedStatus !== 200) { res.writeHead(feedStatus).end('Feed unavailable'); return; }
      res.writeHead(200, { "Content-Type": "application/rss+xml" }).end(
        `<rss version="2.0"><channel><title>Fixture</title>
         <item><title>Reviewing Lean proof search with language models</title>
         <link>https://example.org/analysis</link><description>${reference}</description>
         <pubDate>Mon, 23 Nov 2026 00:00:00 GMT</pubDate></item>
         <item><title>Formal theorem proving with a new Lean search engine</title>
         <link>https://example.org/prover</link><description>A large language model completes Lean theorem proofs.</description>
         <pubDate>Mon, 23 Nov 2026 00:00:00 GMT</pubDate></item></channel></rss>`
      );
      return;
    }
    let request = "";
    for await (const chunk of req) request += chunk;
    const messages = JSON.parse(request).messages as { content: string }[];
    modelCalls += 1;
    if (providerStatus !== 200) {
      res.writeHead(providerStatus).end("Fixture authentication failure");
      return;
    }
    const translate = messages.at(-1)?.content.startsWith("TITLE:");
    const content = translate
      ? "TITLE_ZH: 修订后的标题\nSUMMARY_ZH: 修复了证明的一个缺口。\nWHY IT MATTERS_ZH: 为形式化证明提供了核验依据。"
      : JSON.stringify({
          summary: "A model summary of the study.", significance: "", titleZh: "形式化研究",
          summaryZh: "论文介绍了新的形式化方法。", significanceZh: "",
          aiRole: { level: "unclear" }, entities: { people: [], institutions: [], projects: [], systems: [] },
          direction: "ai4math",
        });
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content } }] }));
  });

  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const sync = () => run(process.execPath, [
      path.join(repo, "node_modules", "tsx", "dist", "cli.mjs"), "--tsconfig", path.join(repo, "tsconfig.json"),
      path.join(repo, "scripts", "ingest.ts"), "--source=fixture",
    ], { cwd: dir, timeout: 60_000, env: { ...process.env, RADAR_STORAGE: storage, ...(database ? {RADAR_DB_PATH: database.file} : {}), DATABASE_URL: "", LLM_PROVIDER: "openai-compatible",
      LLM_API_URL: base, LLM_API_KEY: "test-only", LLM_MODEL: "fixture" } });
    const old: ResearchEvent = {
      id: "evt_old", slug: "fixture-revised-work", title: "First version", summary: "First summary", significance: "",
      sourceType: "arxiv", sourceUrl: "https://example.org/revised", date: "2026-11-12", authors: [], relatedWorks: [],
      provenance: "automated", createdAt: "2026-11-12T00:00:00Z", updatedAt: "2026-11-12T00:00:00Z",
      translations: { zh: { title: "首发标题", summary: "首发摘要。" } },
      tracking: { eventId: "event-evt_old", kind: "initial", relation: "independent", matchedBy: "seed" },
    };
    const legacy = {
      ...old, id: "legacy", slug: "legacy-missing-significance", sourceUrl: "https://example.org/legacy",
      significance: "The work provides reproducible evidence.",
      translations: { zh: { title: "原有中文标题", summary: "原有中文摘要。" } },
    };
    await put("events", [old, legacy]);
    await put("custom-sources", [{ id: "fixture", label: "Fixture", mode: "rss", url: `${base}/feed`, sourceType: "blog", sourceTier: "S2" }]);
    await put("pending-zh", [{
      event: { ...old, title: "Revised title", summary: "This version repairs a proof gap.", translations: undefined, updatedAt: "2026-11-13T00:00:00Z" },
      missing: ["title", "summary"], attempts: 1, firstHeldAt: "2026-11-13T00:00:00Z", lastTriedAt: "2026-11-13T00:00:00Z",
    }]);

    await sync();
    const first: ResearchEvent[] = await get("events");
    expect(first.find((event) => event.slug === old.slug)).toMatchObject({ title: "Revised title", tracking: old.tracking });
    expect(first.find((event) => event.slug === legacy.slug)?.translations?.zh).toMatchObject({
      title: "原有中文标题", summary: "原有中文摘要。", significance: "为形式化证明提供了核验依据。",
    });
    expect(first.some((event) => event.sourceUrl === "https://example.org/prover")).toBe(true);
    expect(first.some((event) => event.slug === slug)).toBe(false);
    const [held] = await get("pending-relations");
    expect(held.enrichmentPending).toBe(true);
    expect(modelCalls).toBe(3); // queued translation, scanned legacy gap, and one new result
    expect(held.review.candidates[0].eventId).toBe("event-evt-openai-math-release");
    expect(await get("materials/source-fixture")).toHaveLength(2);

    reference = "We study the 722 OpenAI manuscripts in Lean proof search experiments with large language models.";
    await sync();
    const second: ResearchEvent[] = await get("events");
    expect(second.find((event) => event.slug === slug)?.tracking?.relatedTo?.eventId).toBe("event-evt-openai-math-release");
    expect(await get("pending-relations")).toEqual([]);
    expect(await get("materials/source-fixture")).toHaveLength(3);
    const list = JSON.parse(await fs.readFile(path.join(dir, 'public/data/zh.json'), 'utf8')) as StaticDataset;
    if (database) {
      expect(modelCalls).toBe(4);
      await sync(); expect(modelCalls).toBe(4); // unchanged source must make zero model calls
    }
    expect(list.events.some((event) => event.slug === "sharing-ai-progress-in-mathematics")).toBe(false);

    reference += " This revision supplies further details.";
    providerStatus = 401;
    const beforeFailure = modelCalls;
    await sync();
    expect(modelCalls - beforeFailure).toBe(1);
    const unfinished = (await get("materials/source-fixture")).filter((entry: { handled?: boolean }) => !entry.handled);
    expect(unfinished).toHaveLength(1);
    expect(unfinished[0]).toMatchObject({ attempts: 1 });
    expect((await get('source-status')).fixture).toMatchObject({ status: 'error', fetchStatus: 'success',
      processingStatus: 'pending', consecutiveFailures: 0, pendingMaterials: 1 });
    expect((await get('ingest-health')).healthy).toBe(false);
    providerStatus = 200;

    // A failed remote fetch must not stop already-staged material from being
    // recovered. Even a legacy five-failure job remains eligible when due.
    const stored = await get('materials/source-fixture');
    for (const entry of stored.filter((entry: { handled?: boolean }) => !entry.handled)) {
      entry.attempts = 5; entry.nextAttemptAt = '2026-01-01T00:00:00Z';
    }
    await put('materials/source-fixture', stored);
    feedStatus = 403;
    await expect(sync()).rejects.toMatchObject({ code: 1 }); // fetch error stays visible to CI
    expect((await get('materials/source-fixture')).every((entry: { handled?: boolean }) => entry.handled)).toBe(true);
    expect((await get('source-status')).fixture).toMatchObject({ status: 'error', fetchStatus: 'error',
      processingStatus: 'complete', pendingMaterials: 0, consecutiveFailures: 1 });
    feedStatus = 200;

    if (database) {
      database.writeState('pending-zh.json', [{event: {slug: 'corrupt'}, missing: 'invalid'}]);
      await expect(sync()).rejects.toMatchObject({stderr: expect.stringContaining('Invalid queue entry')});
      expect(database.readState('pending-zh.json')).toMatchObject([{event: {slug: 'corrupt'}}]);
    } else {
      await fs.writeFile(path.join(state, 'pending-zh.json'), '{truncated');
      await expect(sync()).rejects.toMatchObject({stderr: expect.stringContaining('Cannot read')});
      expect(await fs.readFile(path.join(state, 'pending-zh.json'), 'utf8')).toBe('{truncated');
    }
  } finally {
    database?.close();
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
    if (path.dirname(path.resolve(dir)) === cache) await fs.rm(dir, { recursive: true, force: true });
  }
}, 180_000);

import fs from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { events } from '@/data/seed/events';
import { buildTrackingIdentities, planDiscoveryBatches } from './identities';
import { confirmNewsDelivery, createAllEventDiscovery, createAllEventNewsDiscovery, NEWS_DISCOVERY_FEEDS } from '@/lib/sources/eventDiscovery';
import type { ResearchEvent } from '@/types';

const record = (id: string, type: ResearchEvent['sourceType'], sourceUrl: string): ResearchEvent => ({ ...events[0],
  id, slug: id, title: `${id} independent mathematical research announcement`, sourceType: type, sourceUrl,
  githubUrl: undefined, paperUrl: undefined, tracking: undefined, relatedWorks: [], date: '2026-01-01' });

it('builds identities for repository-free papers, repositories and ecosystem events without borrowing citation identities', () => {
  const paper = { ...record('paper', 'arxiv', 'https://arxiv.org/abs/2610.99991'), githubUrl: 'https://github.com/borrowed/evaluation',
    relatedWorks: [{ title: 'Background', url: 'https://doi.org/10.9999/borrowed', relation: 'related' as const }] };
  const archive = [paper, record('repository', 'github', 'https://github.com/new-lab/new-project'), record('policy', 'policy', 'https://institution.example/statement')];
  const identities = buildTrackingIdentities(archive);
  expect(identities).toHaveLength(3);
  expect(identities.find(({ eventId }) => eventId === 'event-paper')).toMatchObject({ arxivIds: ['2610.99991'], repositories: [], dois: [] });
  expect(identities.every(({ arxivQuery, newsQuery }) => arxivQuery && newsQuery)).toBe(true);
  expect(identities.some(({ arxivQuery }) => arxivQuery.includes('borrowed'))).toBe(false);
});

it('rotates checks so previously checked events cannot crowd out unseen events', () => {
  const identities = buildTrackingIdentities(Array.from({ length: 20 }, (_, i) => record(`event${i}`, 'blog', `https://example.org/${i}`)));
  const first = planDiscoveryBatches(identities, {}, new Date('2026-11-24'), 500)[0];
  const state = Object.fromEntries(first.identities.map(({ eventId }) => [eventId, { lastAttemptAt: '2026-11-24T00:00:00Z', lastSuccessAt: '2026-11-24T00:00:00Z' }]));
  const next = planDiscoveryBatches(identities, state, new Date('2026-11-24T01:00:00Z'), 500)[0];
  expect(next.identities.every(({ eventId }) => !state[eventId])).toBe(true);
});

it('keeps a changelog identity without turning its generic heading into a subject name', () => {
  const [identity] = buildTrackingIdentities([{ ...record('changelog', 'blog', 'https://example.org/changes'),
    title:'Changes – Yang–Mills informalization — 2026-11-13' }]);
  expect(identity.names).toEqual(['Changes – Yang–Mills informalization — 2026-11-13']);
  expect(identity.arxivQuery).not.toContain('all:"Changes"');
  expect(identity.arxivQuery).toContain('Yang–Mills informalization');
});

it.each(['SCOPE', 'ImProver', 'HOList', 'DeepSeek-Prover'])('qualifies the short name %s while retaining independent artifact searches', (name) => {
  const [identity]=buildTrackingIdentities([{...record('subject','arxiv','https://arxiv.org/abs/2610.99991'),
    title:`${name}: A New Method for Formal Proof Search`}]);
  expect(identity.names).toContain(name);
  expect(identity.arxivQuery).toContain('all:"2610.99991" OR ');
  expect(identity.arxivQuery).toContain(`(all:"${name}" AND (`);
  expect(identity.arxivQuery).toContain('all:"theorem proving"');
  expect(identity.arxivQuery).toContain(`all:"${name}: A New Method for Formal Proof Search"`);
});

it('records a real attempted throttle as a failure, preserving last successful coverage and leaving unattempted targets untouched', async () => {
  const base = path.resolve('.cache/test-discovery'); fs.mkdirSync(base, { recursive: true });
  const directory = fs.mkdtempSync(path.join(base, 'discovery-'));
  const fetchFn = vi.fn(async () => new Response(null, { status: 429, headers: { 'retry-after': '600' } }));
  const archive = Array.from({ length: 40 }, (_, i) => record(`target${i}`, 'blog', `https://example.org/${i}`));
  const source = createAllEventDiscovery(() => archive, { fetchFn, sleepFn: async () => {}, directory });
  await expect(source.fetchRecent()).rejects.toThrow('incomplete');
  const inventory = JSON.parse(fs.readFileSync(path.join(directory, 'identities.json'), 'utf8'));
  expect(inventory.total).toBe(40); expect(inventory.successful).toBe(0);
  expect(inventory.identities.some((target: { check: { error?: string } }) => target.check.error)).toBe(true);
  expect(inventory.identities.some((target: { check: { lastAttemptAt?: string } }) => !target.check.lastAttemptAt)).toBe(true);
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

it('resumes a saturated search page without declaring its targets completely checked', async () => {
  const base = path.resolve('.cache/test-discovery'); fs.mkdirSync(base, { recursive: true });
  const directory = fs.mkdtempSync(path.join(base, 'pages-'));
  const starts: number[] = [];
  const fetchFn = vi.fn(async (url: string) => {
    const start = Number(new URL(url).searchParams.get('start')); starts.push(start);
    return new Response(`<feed>${start === 0 ? '<entry><id>http://arxiv.org/abs/2611.00001</id><title>A new mathematical proof</title><published>2026-11-24T00:00:00Z</published><summary>Language models for theorem proving</summary></entry>' : ''}</feed>`);
  });
  const source = createAllEventDiscovery(() => [record('unique', 'arxiv', 'https://arxiv.org/abs/2610.98765')], { fetchFn, directory, maxBatches: 1, sleepFn: async () => {} });
  await source.fetchRecent({ limit: 1 });
  expect(JSON.parse(fs.readFileSync(path.join(directory, 'identities.json'), 'utf8')).successful).toBe(0);
  await source.fetchRecent({ limit: 1 });
  expect(starts).toEqual([0, 1]);
  expect(JSON.parse(fs.readFileSync(path.join(directory, 'identities.json'), 'utf8')).successful).toBe(1);
});

it('preserves discovered documents before advancing checkpoints and redelivers until staging is acknowledged', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'durable-'));
  const document = '<entry><id>http://arxiv.org/abs/2611.00002</id><title>A mathematical model</title><published>2026-11-24T00:00:00Z</published><summary>A proof</summary></entry>';
  const source = createAllEventDiscovery(() => [record('durable', 'arxiv', 'https://arxiv.org/abs/2610.98765')], {
    directory, sleepFn: async () => {}, fetchFn: async () => new Response(`<feed>${document}</feed>`),
  });
  const items = await source.fetchRecent();
  expect(JSON.parse(fs.readFileSync(path.join(directory, 'arxiv-pool.json'), 'utf8'))).toEqual(items);
  const poolFile=path.join(directory,'arxiv-pool.json');
  fs.utimesSync(poolFile,new Date('2020-01-01T00:00:00Z'),new Date('2020-01-01T00:00:00Z'));
  const savedTime=fs.statSync(poolFile).mtimeMs;
  source.confirmStaged?.([]);
  expect(fs.statSync(poolFile).mtimeMs).toBe(savedTime);
  const resumed = createAllEventDiscovery(() => [], { directory });
  expect(await resumed.fetchRecent()).toEqual(items);
  resumed.confirmStaged?.(items);
  expect(await resumed.fetchRecent()).toEqual([]);
});

it('shares arXiv cooldown across partitions and respects a Retry-After longer than the default delay', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'service-cooldown-'));
  const fetchFn = vi.fn(async () => new Response(null, { status: 429, headers: { 'retry-after': '7200' } }));
  const source = createAllEventDiscovery(() => [record('cooldown', 'blog', 'https://example.org/a')], {
    directory, sleepFn: async () => {}, fetchFn,
  });
  const before = Date.now();
  await expect(source.fetchRecent()).rejects.toThrow('incomplete');
  const service = JSON.parse(fs.readFileSync(path.join(directory, 'arxiv-service.json'), 'utf8'));
  expect(Date.parse(service.nextAttemptAt) - before).toBeGreaterThanOrEqual(7_200_000);
  expect(await source.fetchRecent()).toEqual([]);
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(source.lastFetchIssue).toContain('awaiting retry');
});

it('restarts pagination when the exact query changes instead of reusing an unrelated offset', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'query-change-'));
  let title = 'Original release';
  const starts: number[] = [];
  const source = createAllEventDiscovery(() => [{ ...record('changing', 'blog', 'https://example.org/a'), title }], {
    directory, sleepFn: async () => {}, fetchFn: async (url) => {
      starts.push(Number(new URL(String(url)).searchParams.get('start')));
      return new Response('<feed><entry><id>http://arxiv.org/abs/2611.00003</id><title>A mathematical model</title><published>2026-11-24T00:00:00Z</published><summary>A proof</summary></entry></feed>');
    },
  });
  await source.fetchRecent({ limit: 1 });
  title = 'A different release';
  await source.fetchRecent({ limit: 1 });
  expect(starts).toEqual([0, 0]);
});

it('continues other partitions after a network timeout without inventing a service rate limit', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'network-partition-'));
  let calls = 0;
  const source = createAllEventDiscovery(() => Array.from({ length: 40 }, (_, i) =>
    record(`network-target${i}`, 'blog', `https://example.org/${i}`)), {
    directory, sleepFn: async () => {}, fetchFn: async () => {
      if (++calls <= 2) throw new Error('network timeout');
      return new Response('<feed></feed>');
    },
  });
  await source.fetchRecent();
  const inventory = JSON.parse(fs.readFileSync(path.join(directory, 'identities.json'), 'utf8'));
  expect(inventory.successful).toBeGreaterThan(0);
  expect(inventory.identities.some((entry: { check: { error?: string } }) => entry.check.error?.includes('network timeout'))).toBe(true);
  expect(fs.existsSync(path.join(directory, 'arxiv-service.json'))).toBe(true); // later successes, no cooldown
  expect(JSON.parse(fs.readFileSync(path.join(directory, 'arxiv-service.json'), 'utf8')).nextAttemptAt).toBeUndefined();
});

it('bounds repeated failures in a manual pass while retaining untouched partitions', async () => {
  const directory=fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'),'bounded-failure-'));
  const fetchFn=vi.fn(async()=>new Response(null,{status:502}));
  const source=createAllEventDiscovery(()=>Array.from({length:100},(_,i)=>record(`bounded${i}`,'blog',`https://example.org/${i}`)),
    {directory,fetchFn,sleepFn:async()=>{},maxConsecutiveFailures:2,maxBatches:20});
  await expect(source.fetchRecent()).rejects.toThrow('incomplete');
  expect(fetchFn).toHaveBeenCalledTimes(2);
  const inventory=JSON.parse(fs.readFileSync(path.join(directory,'identities.json'),'utf8'));
  expect(inventory.identities.some((i:{check:{lastAttemptAt?:string}})=>!i.check.lastAttemptAt)).toBe(true);
  expect(fs.existsSync(path.join(directory,'arxiv-service.json'))).toBe(false);
});

const newsRss = (title: string, link: string, description = 'Recent coverage.') =>
  new Response(`<rss><channel><item><title>${title}</title><link>${link}</link><pubDate>2026-11-24</pubDate><description>${description}</description></item></channel></rss>`,
    { headers: { 'content-type': 'application/rss+xml' } });

it('discovers outside coverage from media feeds, unwraps a publisher link and keeps the media tier', async () => {
  const base = path.resolve('.cache/test-discovery'); fs.mkdirSync(base, { recursive: true });
  const directory = fs.mkdtempSync(path.join(base, 'news-'));
  const url = 'https://press.example/2026/11/24/checking-helios';
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], {
    directory, fetchFn: async () => newsRss('Independent review of Helios mathematical proof claims',
      `https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent(url)}`),
  });
  const [item] = await source.fetchRecent();
  expect(item).toMatchObject({ url, sourceId: 'event-news-search', sourceTier: 'S3' });
  expect(item.originalSource).toBeUndefined();
});

it('drops feed items that do not name any rotating target', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'noise-'));
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], {
    directory, fetchFn: async () => newsRss('A completely unrelated story about baseball', 'https://press.example/baseball'),
  });
  expect(await source.fetchRecent()).toEqual([]);
});

it('deduplicates the same article appearing in several feeds', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'dedup-'));
  const duplicate = 'https://press.example/helios-audit';
  let call = 0;
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], {
    directory, fetchFn: async () => newsRss(`Helios audit coverage ${++call}`, duplicate),
  });
  const items = await source.fetchRecent();
  expect(items.filter((item) => item.url === duplicate)).toHaveLength(1);
});

it('returns items from working feeds even when others fail', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'partial-'));
  const good = 'https://press.example/helios-working';
  let call = 0;
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], {
    directory, fetchFn: async (input) => {
      const url = String(input);
      if (url.includes('quantamagazine')) return newsRss('Helios independent audit', good);
      throw new Error('feed down');
    },
  });
  const items = await source.fetchRecent();
  expect(items.some((item) => item.url === good)).toBe(true);
});

it('records a retry state when every media feed fails without blocking pooled delivery', async () => {
  const base = path.resolve('.cache/test-discovery'); fs.mkdirSync(base, { recursive: true });
  const directory = fs.mkdtempSync(path.join(base, 'allfail-'));
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], {
    directory, fetchFn: async () => { throw new Error('offline'); },
  });
  expect(await source.fetchRecent()).toEqual([]);
  expect(source.lastFetchIssue).toContain('All news discovery feeds failed');
  const state = JSON.parse(fs.readFileSync(path.join(directory, 'news-state.json'), 'utf8')) as Record<string, { error?: string; nextAttemptAt?: string }>;
  expect(Object.values(state).some((check) => check.error?.includes('offline'))).toBe(true);
  expect(Object.values(state).some((check) => Boolean(check.nextAttemptAt))).toBe(true);
});

it('delivers pooled material while every remote feed is down', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'offline-backlog-'));
  const url = 'https://press.example/helios-backlog';
  let working = true;
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], {
    directory, fetchFn: async () => {
      if (!working) throw new Error('offline');
      return newsRss('Helios independent audit', url);
    },
  });
  const pending = await source.fetchRecent();
  expect(pending.map((item) => item.url)).toEqual([url]);
  expect(source.lastFetchIssue).toBeUndefined();

  working = false;
  const delivered = await source.fetchRecent();
  expect(delivered.map((item) => item.url)).toEqual([url]);
  expect(source.lastFetchIssue).toContain('All news discovery feeds failed');
});

it('pools a headline before its target is due, then matches the full archive without losing the item', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'pool-turn-'));
  const url = 'https://press.example/2026/11/25/helios-review';
  let fetches = 0;
  const fetchFn = async () => { fetches += 1; return newsRss('Independent review of Helios mathematical proof claims', url); };
  const before = createAllEventNewsDiscovery(() => [record('Other', 'policy', 'https://research.example/other')], { directory, fetchFn });
  expect(await before.fetchRecent()).toEqual([]);
  const pool = JSON.parse(fs.readFileSync(path.join(directory, 'news-pool.json'), 'utf8')) as { url: string }[];
  expect(pool.some((entry) => entry.url === url)).toBe(true);

  const after = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], { directory, fetchFn });
  const items = await after.fetchRecent();
  expect(items.some((item) => item.url === url)).toBe(true);
  expect(fetches).toBe(NEWS_DISCOVERY_FEEDS.length * 2);
});

it('matches paper IDs, DOIs and Chinese names as well as capitalised project names', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'anchors-'));
  const archive = [
    { ...record('paper-anchor', 'arxiv', 'https://arxiv.org/abs/2610.99991') },
    { ...record('doi-anchor', 'blog', 'https://example.org/note'), paperUrl: 'https://doi.org/10.1234/helios-proof' },
    { ...record('cn-anchor', 'blog', 'https://example.org/cn'), title: '陶哲轩证明新定理' },
  ];
  const headlines = [
    ['Analysis of 2610.99991', 'https://press.example/paper-id'],
    ['Correction to 10.1234/helios-proof', 'https://press.example/doi-id'],
    ['陶哲轩团队发布新证明', 'https://press.example/chinese-name'],
  ];
  let call = 0;
  const source = createAllEventNewsDiscovery(() => archive, {
    directory, fetchFn: async () => {
      const [title, url] = headlines[call % headlines.length];
      call += 1;
      return newsRss(title, url);
    },
  });
  const items = await source.fetchRecent();
  expect(new Set(items.map((item) => item.url))).toEqual(new Set(headlines.map(([, url]) => url)));
});

it('requires two proper nouns when no ID or leading subject names the event', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'two-anchors-'));
  const archive = [{ ...record('weak', 'blog', 'https://example.org/zephyr'), title: 'The Zephyr Orion Report' }];
  const headlines = ['zephyr orion update', 'Zephyr orion update', 'Zephyr Orion collaboration'];
  const urls = headlines.map((_, index) => `https://press.example/zephyr-${index}`);
  let call = 0;
  const source = createAllEventNewsDiscovery(() => archive, {
    directory, fetchFn: async () => newsRss(headlines[Math.min(call++, headlines.length - 1)], urls[Math.min(call - 1, headlines.length - 1)]),
  });
  const items = await source.fetchRecent();
  expect(items.map((item) => item.url)).toEqual([urls[2]]);
});

it('does not attach generic Title Case words found only in an RSS body', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'body-noise-'));
  const url = 'https://press.example/body-noise';
  const archive = [{ ...record('weak', 'blog', 'https://example.org/zephyr'), title: 'The Zephyr Orion Report' }];
  const source = createAllEventNewsDiscovery(() => archive, {
    directory,
    fetchFn: async () => newsRss('A completely unrelated story about baseball', url,
      'The long report mentions Zephyr and Orion only while describing an unrelated game.'),
  });
  expect(await source.fetchRecent()).toEqual([]);
});

it('does not read lowercase ordinary words as short acronyms in an RSS body', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'acronym-noise-'));
  const url = 'https://press.example/acronym-noise';
  const archive = [{ ...record('core', 'blog', 'https://example.org/core'),
    title: 'CORE: Concept-Oriented Reinforcement for Mathematical Reasoning' }];
  const source = createAllEventNewsDiscovery(() => archive, {
    directory,
    fetchFn: async () => newsRss('A completely unrelated retraction story', url,
      'The core issue is within the scope of a researcher studying breastfeeding.'),
  });
  expect(await source.fetchRecent()).toEqual([]);
});

it('still matches a strong subject named only in the RSS body', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'body-strong-'));
  const url = 'https://press.example/body-strong';
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], {
    directory,
    fetchFn: async () => newsRss('Shipping lanes reopen after storm', url,
      'A review of Helios mathematical claims was published today.'),
  });
  expect((await source.fetchRecent()).map((item) => item.url)).toEqual([url]);
});

it('records failed feeds separately and never marks targets successful on a partial outage', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'partial-state-'));
  const good = 'https://press.example/helios-working';
  let calls = 0;
  const fetchFn = async (input: unknown) => {
    calls += 1;
    if (String(input).includes('quantamagazine')) return newsRss('Helios independent audit', good);
    throw new Error('feed down');
  };
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], { directory, fetchFn });
  expect((await source.fetchRecent()).some((item) => item.url === good)).toBe(true);

  const checks = JSON.parse(fs.readFileSync(path.join(directory, 'news-feeds.json'), 'utf8')) as Record<string, { lastSuccessAt?: string; nextAttemptAt?: string; consecutiveFailures?: number }>;
  expect(checks['quanta-mathematics'].lastSuccessAt).toBeTruthy();
  expect(checks['retraction-watch-math'].nextAttemptAt).toBeTruthy();
  expect(checks['retraction-watch-math'].consecutiveFailures).toBe(1);
  const events = JSON.parse(fs.readFileSync(path.join(directory, 'news-state.json'), 'utf8')) as Record<string, { lastSuccessAt?: string }>;
  expect(Object.values(events).every((check) => !check.lastSuccessAt)).toBe(true);

  const before = calls;
  await source.fetchRecent();
  expect(calls - before).toBe(1);
  const afterRetry = JSON.parse(fs.readFileSync(path.join(directory, 'news-state.json'), 'utf8')) as Record<string, { lastSuccessAt?: string; error?: string }>;
  expect(Object.values(afterRetry).every((check) => !check.lastSuccessAt)).toBe(true);
  expect(Object.values(afterRetry).some((check) => check.error?.includes('awaiting retry'))).toBe(true);
});

it('applies the batch limit after merging all feeds and drains the pool on later runs', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'global-limit-'));
  const byFeed = new Map<string, string>();
  const fetchFn = async (input: unknown) => {
    const url = String(input);
    const id = NEWS_DISCOVERY_FEEDS.find((feed) => feed.url === url)?.id ?? 'unknown';
    const article = `https://press.example/helios-${id}`;
    byFeed.set(id, article);
    return newsRss('Helios independent audit', article);
  };
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], { directory, fetchFn });
  const first = await source.fetchRecent({ limit: 1 });
  expect(first).toHaveLength(1);
  const pool = JSON.parse(fs.readFileSync(path.join(directory, 'news-pool.json'), 'utf8')) as unknown[];
  expect(pool).toHaveLength(NEWS_DISCOVERY_FEEDS.length);
  confirmNewsDelivery(first, directory);

  const seen = new Set(first.map((item) => item.url));
  for (let run = 0; run < NEWS_DISCOVERY_FEEDS.length - 1; run += 1) {
    const next = await source.fetchRecent({ limit: 1 });
    expect(next).toHaveLength(1);
    seen.add(next[0].url);
    confirmNewsDelivery(next, directory);
  }
  expect(seen.size).toBe(NEWS_DISCOVERY_FEEDS.length);
  expect([...seen].sort()).toEqual([...byFeed.values()].sort());
});

it('keeps an unconfirmed lead eligible until the material snapshot is durable', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'undelivered-'));
  const url = 'https://press.example/helios-undelivered';
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], {
    directory, fetchFn: async () => newsRss('Helios independent audit', url),
  });
  const first = await source.fetchRecent();
  expect(first.map((item) => item.url)).toEqual([url]);
  // A dry run or an interrupted save writes no delivery confirmation.
  expect((await source.fetchRecent()).map((item) => item.url)).toEqual([url]);
  confirmNewsDelivery(first, directory);
  expect(await source.fetchRecent()).toEqual([]);
});

it('reprocesses a lead whose title or abstract changes at the same URL', async () => {
  const directory = fs.mkdtempSync(path.join(path.resolve('.cache/test-discovery'), 'revised-'));
  const url = 'https://press.example/helios-revised';
  let description = 'Recent coverage.';
  const rss = () => new Response(`<rss><channel><item><title>Helios independent audit</title><link>${url}</link><pubDate>2026-11-25</pubDate><description>${description}</description></item></channel></rss>`,
    { headers: { 'content-type': 'application/rss+xml' } });
  const source = createAllEventNewsDiscovery(() => [record('Helios', 'policy', 'https://research.example/helios')], {
    directory, fetchFn: async () => rss(),
  });
  const first = await source.fetchRecent();
  expect(first).toHaveLength(1);
  confirmNewsDelivery(first, directory);
  expect(await source.fetchRecent()).toEqual([]);

  description = 'Found a hole in the proof and corrected it.';
  const revised = await source.fetchRecent();
  expect(revised.map((item) => item.url)).toEqual([url]);
  expect(revised[0].abstract).toBe(description);
});

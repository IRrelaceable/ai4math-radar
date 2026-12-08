import { readState, writeState } from '@/lib/db/state';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { RawResearchItem, ResearchEvent } from '@/types';
import { buildTrackingIdentities, planDiscoveryBatches, type DiscoveryState, type TrackingIdentity } from '@/lib/tracking/identities';
import { ArxivRetryBudgetError, createArxivSource } from './arxiv';
import { sourceFetch } from './http';
import type { ResearchSource } from './index';
import { createRssSource } from './rss';

export interface DiscoveryOptions {
  fetchFn?: typeof sourceFetch; sleepFn?: (ms: number) => Promise<void>;
  directory?: string; maxBatches?: number; now?: () => Date;
  /** A whole-archive sweep skips partitions already completed in this round. */
  completedAfter?: string;
  deadlineAt?: number;
  /** Stop a large manual pass after repeated failures, without inventing a rate limit. */
  maxConsecutiveFailures?: number;
  maxQueryCharacters?: number;
  retryBudgetMs?: number;
}

/**
 * Media and commentary feeds used to discover outside reaction, challenges and audits.
 * Bing's news RSS endpoint began returning an HTML anti-bot page instead of a
 * feed, so search-by-query is no longer dependable. These publisher feeds are
 * first-party, stable, and already part of the source catalogue. Every recent
 * item is pooled first; matching against the whole event archive happens later
 * against that durable pool. Headlines remain leads (S3) and must be
 * source-traced before publication.
 */
export const NEWS_DISCOVERY_FEEDS: { id: string; label: string; url: string }[] = [
  { id: 'quanta-mathematics', label: 'Quanta Magazine — Mathematics', url: 'https://www.quantamagazine.org/mathematics/feed/' },
  { id: 'retraction-watch-math', label: 'Retraction Watch', url: 'https://retractionwatch.com/feed/' },
  { id: 'gil-kalai-blog', label: "Gil Kalai's blog", url: 'https://gilkalai.wordpress.com/feed/' },
  { id: 'terence-tao-blog', label: "Terence Tao's blog", url: 'https://terrytao.wordpress.com/feed/' },
  { id: 'timothy-gowers-blog', label: "Timothy Gowers' blog", url: 'https://gowers.wordpress.com/feed/' },
  { id: 'scott-aaronson-blog', label: "Scott Aaronson's blog", url: 'https://scottaaronson.blog/?feed=rss2' },
];

/**
 * Common academic / news vocabulary that appears in almost every research
 * story. Matching on these would pull unrelated retraction and review pieces
 * into discovery, so they never count as naming a specific target.
 */
const DISCOVERY_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'about', 'release', 'released',
  'announcement', 'announced', 'research', 'researchers', 'mathematical', 'mathematics', 'math',
  'proof', 'proofs', 'model', 'models', 'paper', 'papers', 'study', 'studies', 'new',
  'independent', 'formal', 'formalization', 'theorem', 'theorems', 'language', 'learning',
  'scientist', 'scientific', 'science', 'data', 'logic', 'fully', 'automated', 'open', 'ended',
  'towards', 'advancing', 'large', 'scale', 'synthetic', 'through', 'awarded', 'appointed',
  'elected', 'council', 'director', 'department', 'institute', 'faculty', 'members', 'grant',
  'grants', 'discovery', 'problems', 'word', 'natural', 'neural', 'symbolic', 'solver', 'solving',
  'ai', 'llm', 'ml', 'nlp', 'agi',
  // Archive titles are Title Case, so every ordinary English word looks like
  // a proper noun. These never identify one archived event on their own.
  ...`about above across after again against all already also although always among analysis analyzing answer any approximately around as at away back base based basic be because been before behind being below between beyond both bring brings but by case cases certain challenge challenges change changes code coding combining come common comparing complete complex conditions confirm confirmed constructible contain contains context creating current dataset datasets demonstrating described design designed determining develop developed development different distinct do does doing done down during each early either else enough especially evaluating evaluation even ever every example examples experimental explain explains exploring feedback few first following found foundation framework frameworks from further general generated generates generating getting given gives going good great had has have having help here high how however human identifying improve improved improving including includes indeed instead into introducing involving just knowledge large last later least less let likely limits limited looking made many maybe method methods might modeling more most much multi named near need needed neither new next no nor not noting now of off often old on once one only onto or other others our out output over own part particular past patterns performing perhaps place point possible potential problem problems process processes progress project provides providing rather reasoning receive received recent recently report reports representing repository result results same seeking selection sequence set several shot should show shown shows similar simple since single small so software some something sometimes solving solve solved source sources specific standard standards such synthetic system systems taking task tasks team technical than their them then there these they thing things think this those though through thus time together too toward towards training train trained under understanding university up upon us use used uses using usually valid value various very via visual way were what when where whether which while who whom whose why will within without word words work works working would writing written yet`.split(/\s+/),
]);

/** Generic Chinese fragments cannot identify a specific event on their own. */
const CJK_STOPWORDS = new Set([
  '数学', '学家', '证明', '研究', '模型', '论文', '报告', '科学', '团队', '问题', '猜想', '定理',
  '突破', '进展', '方法', '系统', '算法', '数据', '学习', '智能', '人工', '机器', '结果', '发现',
  '发布', '推出', '实验', '评估', '基准', '分析', '框架', '技术', '平台', '项目', '事件', '时间',
  '最新', '我们', '他们', '一个', '关于',
]);

interface IdentityAnchor {
  /** Lower-cased lookup key. */
  term: string;
  /** Capitalised form from the event title; a bare word must keep its case. */
  surface?: string;
  /** One strong anchor is enough to name an event; weak words need two. */
  strong: boolean;
  /** IDs, full names and Chinese names can be matched case-insensitively. */
  loose: boolean;
}

/**
 * Distinctive anchors for one archived event. A headline rarely repeats a full
 * event title, so the index uses the subject's own name, its paper ID, DOI,
 * repository and Chinese name fragments. IDs matter: an exact arXiv ID or DOI
 * in a headline is the strongest possible naming of the target.
 */
function identityAnchors(identity: TrackingIdentity): IdentityAnchor[] {
  const anchors = new Map<string, IdentityAnchor>();
  const add = (value: string, surface?: string, strong = false, loose = false) => {
    const term = value.toLowerCase().replace(/\s+/g, ' ').trim();
    if (term.length < 2 || DISCOVERY_STOPWORDS.has(term) || CJK_STOPWORDS.has(term)) return;
    const existing = anchors.get(term);
    if (existing) {
      if (strong) existing.strong = true;
      if (loose) existing.loose = true;
      if (surface && !existing.surface) existing.surface = surface;
    } else {
      anchors.set(term, { term, surface, strong, loose });
    }
  };
  for (const id of [...identity.arxivIds, ...identity.dois, ...identity.repositories]) add(id, undefined, true, true);
  for (const [nameIndex, name] of identity.names.entries()) {
    // Short all-caps project names are acronyms ("CORE", "SCOPE", "ARCHER"),
    // not ordinary words. Keep their case instead of matching "core issue"
    // or "researcher" as a naming of the project.
    const shortAcronym = /^[A-Z0-9][A-Z0-9._-]{1,7}$/.test(name.trim());
    add(name, undefined, true, !shortAcronym);
    if (shortAcronym) add(name, name, true, false);
    const tokens = name.match(/[A-Za-z][A-Za-z0-9._-]*/g) ?? [];
    for (const [tokenIndex, token] of tokens.entries()) {
      if (DISCOVERY_STOPWORDS.has(token.toLowerCase())) continue;
      // Ordinary words must be long enough to be distinctive. Acronyms need
      // three characters: a two-letter token such as "RE" in "MIP* = RE"
      // would otherwise match "retracted", "research" and most of the feed.
      if (token.length > 3 || (token.length >= 3 && /^[A-Z0-9][A-Z0-9._-]*$/.test(token))) {
        // The leading word of the primary title usually names the subject
        // (DeepSeek-Prover, Helios); a later Title Case word may be generic.
        add(token, token, nameIndex === 0 && tokenIndex === 0);
      }
    }
    for (const run of name.match(/[\u3400-\u9fff]{2,}/g) ?? []) {
      add(run, undefined, run.length >= 3, true);
      // Chinese headlines often shorten a long title to a two-character name.
      for (let index = 0; index + 2 <= run.length; index += 1) add(run.slice(index, index + 2));
    }
  }
  return [...anchors.values()];
}

/** Lower-cased anchors, exported for coverage audits. */
export function identityTerms(identity: TrackingIdentity): string[] {
  return identityAnchors(identity).map(({ term }) => term);
}

interface IndexedAnchor {
  id: string;
  strong: boolean;
  loose: boolean;
  surfacePattern?: RegExp;
}

interface TermIndexEntry {
  anchors: IndexedAnchor[];
  boundary?: RegExp;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A token shared by several archived titles ("Framework", "Search", "What")
 * is not an anchor for any one of them. Archive titles are Title Case, so
 * without this document-frequency cut almost every news item would match
 * dozens of events.
 */
const MAX_TERM_EVENTS = 3;

function buildIdentityTermIndex(identities: TrackingIdentity[]): Map<string, TermIndexEntry> {
  const index = new Map<string, TermIndexEntry>();
  for (const identity of identities) {
    for (const anchor of identityAnchors(identity)) {
      const entry = index.get(anchor.term) ?? { anchors: [] };
      const signature = `${anchor.strong}:${anchor.loose}:${anchor.surface ?? ''}`;
      const exists = entry.anchors.some((item) =>
        item.id === identity.eventId &&
        `${item.strong}:${item.loose}:${item.surfacePattern?.source ?? ''}` === signature);
      if (!exists) {
        entry.anchors.push({
          id: identity.eventId,
          strong: anchor.strong,
          loose: anchor.loose,
          // A bare Title Case word must keep its case; "Search" is not "search".
          surfacePattern: !anchor.loose && anchor.surface
            ? new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(anchor.surface)}(?![A-Za-z0-9])`)
            : undefined,
        });
      }
      index.set(anchor.term, entry);
    }
  }
  for (const [term, entry] of index) {
    if (new Set(entry.anchors.map((anchor) => anchor.id)).size > MAX_TERM_EVENTS) {
      index.delete(term);
      continue;
    }
    // A short plain word must stand alone: "tao" must not match "taoism".
    if (term.length <= 8 && /^[a-z0-9\u3400-\u9fff]+$/.test(term)) {
      entry.boundary = new RegExp(`(?<![a-z0-9])${escapeRegExp(term)}(?![a-z0-9])`);
    }
  }
  return index;
}

interface MatchScope {
  text: string;
  normalized: string;
  /** Long RSS descriptions often mention dozens of unrelated projects. */
  allowWeak: boolean;
}

function anchorMatches(term: string, entry: TermIndexEntry, anchor: IndexedAnchor, scope: MatchScope): boolean {
  if (!anchor.loose && anchor.surfacePattern) return anchor.surfacePattern.test(scope.text);
  if (entry.boundary && /^[a-z0-9\u3400-\u9fff]+$/.test(term)) return entry.boundary.test(scope.normalized);
  return scope.normalized.includes(term);
}

/** Which archived events are named by a pooled headline. */
function matchedEventIds(title: string, abstract: string | undefined, index: Map<string, TermIndexEntry>): string[] {
  const scopes: MatchScope[] = [
    { text: title.replace(/\s+/g, ' '), normalized: title.replace(/\s+/g, ' ').toLowerCase(), allowWeak: true },
    // Only IDs, full names, repositories, capitalised leading subjects and
    // Chinese names may come from the body. Generic Title Case words mentioned
    // in an essay must not attach it to several unrelated archive events.
    { text: (abstract ?? '').replace(/\s+/g, ' '), normalized: (abstract ?? '').replace(/\s+/g, ' ').toLowerCase(), allowWeak: false },
  ];
  const evidence = new Map<string, { strong: boolean; weak: number }>();
  for (const [term, entry] of index) {
    for (const anchor of entry.anchors) {
      const hit = scopes.some((scope) => {
        if (!anchor.strong && !scope.allowWeak) return false;
        return anchorMatches(term, entry, anchor, scope);
      });
      if (!hit) continue;
      const found = evidence.get(anchor.id) ?? { strong: false, weak: 0 };
      if (anchor.strong) found.strong = true;
      else found.weak += 1;
      evidence.set(anchor.id, found);
    }
  }
  // A single generic Title Case word cannot attach a headline to an event.
  return [...evidence].filter(([, found]) => found.strong || found.weak >= 2).map(([id]) => id).sort();
}

interface NewsPoolEntry {
  url: string;
  feedId: string;
  title: string;
  abstract?: string;
  publishedAt?: string;
  discoveredAt: string;
  lastSeenAt: string;
  matchedEventIds: string[];
  /** Audit-only; whether an item may be emitted is decided by durable delivery. */
  emittedAt?: string;
  deliveredAt?: string;
}

interface FeedCheck {
  lastAttemptAt?: string; lastSuccessAt?: string; error?: string;
  nextAttemptAt?: string; consecutiveFailures?: number;
}
type FeedState = Record<string, FeedCheck>;

const NEWS_RETRY_BASE_MS = 30 * 60_000;
const NEWS_RETRY_MAX_MS = 24 * 60 * 60_000;
/** Each feed supplies at most this many recent items per sweep; the pool is bounded. */
const FEED_PAGE_LIMIT = 200;
const NEWS_POOL_LIMIT = 4000;

function readJson<T>(file: string, fallback: T): T { return readState(file, fallback); }
function writeJson(file: string, value: unknown): void { writeState(file, value); }

interface NewsDelivery { fingerprint: string; url: string; at: string }

const DELIVERY_FILE = 'news-delivery.json';

/** Content identity of a lead: a revised title or abstract is a new delivery. */
export function newsItemFingerprint(item: Pick<RawResearchItem, 'url' | 'title' | 'abstract'>): string {
  return createHash('sha256').update(JSON.stringify([item.url ?? '', item.title ?? '', item.abstract ?? ''])).digest('hex');
}

/**
 * Called by the ingest pipeline only after the material snapshot is durable.
 * Until then the lead stays eligible, so a dry run or an interrupted save cannot
 * cause the next real sync to skip it.
 */
export function confirmNewsDelivery(items: RawResearchItem[], directory = path.resolve('data/ingested/discovery')): void {
  const file = path.join(directory, DELIVERY_FILE);
  const stored = readJson<NewsDelivery[]>(file, []);
  const byFingerprint = new Map(stored.map((entry) => [entry.fingerprint, entry]));
  let changed = false;
  for (const item of items) {
    const fingerprint = newsItemFingerprint(item);
    if (byFingerprint.has(fingerprint)) continue;
    byFingerprint.set(fingerprint, { fingerprint, url: item.url ?? '', at: new Date().toISOString() });
    changed = true;
  }
  if (changed) writeJson(file, [...byFingerprint.values()]);
}

function retryDelayMs(failures: number): number {
  return Math.min(NEWS_RETRY_BASE_MS * 2 ** Math.max(0, failures - 1), NEWS_RETRY_MAX_MS);
}

function normalizeArticleUrl(raw: string | undefined): string | undefined {
  if (!raw || !URL.canParse(raw)) return undefined;
  const address = new URL(raw);
  // Some feeds still route through a publisher redirect (e.g. the retired
  // Bing apiclick wrapper); unwrap it to the real article.
  const original = /(^|\.)bing\.com$/.test(address.hostname) ? address.searchParams.get('url') : raw;
  if (!original || !URL.canParse(original)) return undefined;
  const resolved = new URL(original);
  if (resolved.protocol !== 'https:' || /(^|\.)bing\.com$/.test(resolved.hostname)) return undefined;
  resolved.hash = '';
  return resolved.href;
}

/** News discovery pools every recent headline, then matches the whole archive. */
export function createAllEventNewsDiscovery(archive: () => Iterable<ResearchEvent>, options: DiscoveryOptions = {}): ResearchSource {
  const { fetchFn = sourceFetch, directory = path.resolve('data/ingested/discovery'), now = () => new Date() } = options;
  const source: ResearchSource = { id: 'event-news-search', label: 'News discovery for archived events', sourceTier: 'S3', defaultEventType: 'Research',
    async fetchRecent({ limit = 100 } = {}) {
      source.lastFetchIssue = undefined;
      const stateFile = path.join(directory, 'news-state.json');
      const feedFile = path.join(directory, 'news-feeds.json');
      const poolFile = path.join(directory, 'news-pool.json');
      const deliveryFile = path.join(directory, DELIVERY_FILE);
      const state = readJson<DiscoveryState>(stateFile, {});
      const feedState = readJson<FeedState>(feedFile, {});
      const pool = readJson<NewsPoolEntry[]>(poolFile, []);
      const deliveredAt = new Map(readJson<NewsDelivery[]>(deliveryFile, []).map((entry) => [entry.fingerprint, entry.at]));
      const identities = buildTrackingIdentities(archive());
      // Every pooled headline is actually matched against every identity below.
      // This is a bounded publisher-feed scan, not an Internet-wide news search.
      const batches = [{ identities }];
      const attemptedAt = now().toISOString();
      const nowMs = now().valueOf();
      const byUrl = new Map(pool.map((entry) => [entry.url, entry]));
      const errors: string[] = [];
      let attempts = 0;
      let successes = 0;
      const perFeedLimit = Math.max(limit, FEED_PAGE_LIMIT);

      for (const feed of NEWS_DISCOVERY_FEEDS) {
        const previous = feedState[feed.id] ?? {};
        if (previous.nextAttemptAt && Date.parse(previous.nextAttemptAt) > nowMs) continue;
        attempts += 1;
        try {
          const source = createRssSource({ id: 'event-news-search', label: feed.label, feedUrl: feed.url,
            sourceType: 'news', sourceTier: 'S3', allowEmptyFeed: true, discoverMovedFeed: false,
            fetchFn: (input, init) => fetchFn(String(input), init) });
          const items = await source.fetchRecent({ limit: perFeedLimit });
          successes += 1;
          feedState[feed.id] = { lastAttemptAt: attemptedAt, lastSuccessAt: attemptedAt, consecutiveFailures: 0 };
          for (const item of items) {
            const url = normalizeArticleUrl(item.url);
            if (!url) continue;
            const existing = byUrl.get(url);
            if (existing) {
              existing.lastSeenAt = attemptedAt;
              existing.title = item.title;
              existing.abstract = item.abstract;
              existing.publishedAt = item.publishedAt ?? existing.publishedAt;
              continue;
            }
            const entry: NewsPoolEntry = { url, feedId: feed.id, title: item.title, abstract: item.abstract,
              publishedAt: item.publishedAt, discoveredAt: attemptedAt, lastSeenAt: attemptedAt, matchedEventIds: [] };
            byUrl.set(url, entry);
            pool.push(entry);
          }
        } catch (error) {
          const message = `${feed.id}: ${String(error)}`;
          errors.push(message);
          const failures = (previous.consecutiveFailures ?? 0) + 1;
          feedState[feed.id] = { ...previous, lastAttemptAt: attemptedAt, error: message,
            consecutiveFailures: failures, nextAttemptAt: new Date(nowMs + retryDelayMs(failures)).toISOString() };
        }
      }

      writeJson(feedFile, feedState);

      const allFailed = attempts > 0 && successes === 0;
      if (allFailed) {
        const message = `All news discovery feeds failed: ${errors.join('; ')}`;
        // Do not throw: the pool may still hold undelivered material. Report
        // the fetch failure to the caller instead of blocking local delivery.
        source.lastFetchIssue = message;
        console.warn(`[discovery] news: ${message}; continuing with pooled material`);
        for (const batch of batches) for (const { eventId } of batch.identities) state[eventId] = {
          ...state[eventId], lastAttemptAt: attemptedAt, error: message,
          nextAttemptAt: new Date(nowMs + NEWS_RETRY_BASE_MS).toISOString() };
        writeJson(stateFile, state);
      }

      // A partial outage is never a successful sweep of the affected targets.
      // Feeds skipped while still in backoff also keep the sweep incomplete —
      // otherwise one healthy feed would clear an error that is not resolved.
      const recovering = NEWS_DISCOVERY_FEEDS.filter(({ id }) => {
        const check = feedState[id];
        return Boolean(check?.error && check.nextAttemptAt && Date.parse(check.nextAttemptAt) > nowMs);
      }).map(({ id }) => id);
      const incomplete = errors.length > 0 || recovering.length > 0;
      const note = [
        errors.length ? `partial feed failures: ${errors.join('; ')}` : '',
        recovering.length ? `feeds awaiting retry: ${recovering.join(', ')}` : '',
      ].filter(Boolean).join('; ');
      if (incomplete) source.lastFetchIssue = source.lastFetchIssue ?? note;
      if (attempts > 0 && !allFailed) {
        for (const batch of batches) for (const { eventId } of batch.identities) {
          const previousCheck = { ...(state[eventId] ?? {}) };
          delete previousCheck.nextAttemptAt;
          state[eventId] = incomplete
            ? { ...previousCheck, lastAttemptAt: attemptedAt, error: note }
            : { lastAttemptAt: attemptedAt, lastSuccessAt: attemptedAt };
        }
        writeJson(stateFile, state);
      }

      const index = buildIdentityTermIndex(identities);
      const candidates: NewsPoolEntry[] = [];
      const dateOf = (entry: NewsPoolEntry) => entry.publishedAt ?? entry.discoveredAt;
      for (const entry of pool) {
        const fingerprint = newsItemFingerprint(entry);
        entry.deliveredAt = deliveredAt.get(fingerprint);
        // Emission alone proves nothing: only a durable material snapshot
        // confirms delivery. A changed title/abstract has a new fingerprint
        // and is eligible again even at the same URL.
        if (entry.deliveredAt) continue;
        entry.matchedEventIds = matchedEventIds(entry.title, entry.abstract, index);
        if (entry.matchedEventIds.length) candidates.push(entry);
      }
      candidates.sort((a, b) => dateOf(b).localeCompare(dateOf(a)) || a.url.localeCompare(b.url));
      const emitted = candidates.slice(0, limit);
      for (const entry of emitted) entry.emittedAt = attemptedAt;
      if (pool.length > NEWS_POOL_LIMIT) {
        pool.sort((a, b) => Number(Boolean(a.deliveredAt)) - Number(Boolean(b.deliveredAt)) || dateOf(b).localeCompare(dateOf(a)));
        pool.length = NEWS_POOL_LIMIT;
      }
      writeJson(poolFile, pool);
      writeJson(path.join(directory, 'news-scan.json'), {
        checkedAt: attemptedAt, scope: 'registered-publisher-feed-pool', identitiesMatched: identities.length,
        poolSize: pool.length, matchedMaterials: candidates.length, emittedMaterials: emitted.length,
        complete: attempts > 0 && !incomplete && successes === NEWS_DISCOVERY_FEEDS.length,
        feeds: NEWS_DISCOVERY_FEEDS.map(({ id, url }) => ({ id, url, check: feedState[id] ?? {} })),
      });

      return emitted.map((entry) => ({ id: `news-search:${entry.url}`, url: entry.url, title: entry.title,
        abstract: entry.abstract, publishedAt: entry.publishedAt, source: entry.feedId,
        sourceId: 'event-news-search', sourceType: 'news', sourceTier: 'S3' }));
    } };
  return source;
}

/** All-event discovery. Query expansion selects candidates; never supplies a relationship verdict. */
export function createAllEventDiscovery(archive: () => Iterable<ResearchEvent>, options: DiscoveryOptions = {}): ResearchSource {
  const { fetchFn = sourceFetch, sleepFn = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    directory = path.resolve('data/ingested/discovery'), maxBatches = 4, now = () => new Date() } = options;
  const poolFile = path.join(directory, 'arxiv-pool.json');
  const serviceFile = path.join(directory, 'arxiv-service.json');
  const fingerprint = (item: RawResearchItem) => createHash('sha256').update(JSON.stringify(item)).digest('hex');
  const source: ResearchSource = { id: 'event-response-search', label: 'arXiv (all archived event identities)', sourceTier: 'S0',
    confirmStaged(items) {
      if (!items.length) return;
      const delivered = new Set(items.map(fingerprint));
      writeJson(poolFile, readJson<RawResearchItem[]>(poolFile, []).filter((item) => !delivered.has(fingerprint(item))));
    },
    async fetchRecent({ limit = 200, since } = {}) {
      source.lastFetchIssue = undefined;
      const identities = buildTrackingIdentities(archive());
      const file = path.join(directory, 'arxiv-state.json');
      let state: DiscoveryState = {};
      try { state = readState(file, {}); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      const persist = () => {
        writeJson(file, state);
        const inventory = { generatedAt: now().toISOString(), total: identities.length,
          successful: identities.filter(({ eventId }) => state[eventId]?.lastSuccessAt).length,
          identities: identities.map((identity) => ({ ...identity, check: state[identity.eventId] ?? {} })) };
        writeJson(path.join(directory, 'identities.json'), inventory);
      };
      persist();
      const collected = new Map(readJson<RawResearchItem[]>(poolFile, []).map((item) => [fingerprint(item), item]));
      const service = readJson<{ nextAttemptAt?: string; error?: string }>(serviceFile, {});
      if (service.nextAttemptAt && Date.parse(service.nextAttemptAt) > now().valueOf()) {
        source.lastFetchIssue = `arXiv service awaiting retry until ${service.nextAttemptAt}: ${service.error ?? ''}`;
        return [...collected.values()];
      }
      const batches = planDiscoveryBatches(identities, state, now(), options.maxQueryCharacters)
        .filter((batch) => !options.completedAfter || batch.identities.some(({ eventId }) =>
          !state[eventId]?.lastSuccessAt || state[eventId].lastSuccessAt! < options.completedAfter! || Boolean(state[eventId].error)))
        .slice(0, maxBatches);
      const failures: string[] = [];
      let successfulBatches = 0;
      let consecutiveFailures = 0;
      for (const [index, batch] of batches.entries()) {
        if (options.deadlineAt && Date.now() >= options.deadlineAt) break;
        let serviceBlocked = false;
        await sleepFn(3000);
        const attemptedAt = now().toISOString();
        try {
          // A global discovery cursor cannot be used across rotating partitions:
          // a target not searched last run must retain its own search interval.
          const queryKey = createHash('sha256').update(batch.query).digest('hex');
          const sameQuery = batch.identities.every(({ eventId }) => state[eventId]?.queryKey === queryKey);
          const dates = batch.identities.map(({ eventId, firstDate }) =>
            sameQuery && state[eventId]?.searchSince ? state[eventId].searchSince! : state[eventId]?.completedThrough?.slice(0, 10) ??
              state[eventId]?.lastSuccessAt?.slice(0, 10) ?? firstDate);
          const lowerBound = dates.sort()[0] ?? since;
          const offsets = new Set(batch.identities.map(({ eventId }) => state[eventId]?.offset ?? 0));
          // Offsets belong to an exact query and interval, never to a loose set
          // of event IDs that may have changed since the previous run.
          const startOffset = sameQuery && offsets.size === 1 ? [...offsets][0] : 0;
          const items = await createArxivSource({ query: batch.query, fetchFn, sleepFn, retryBudgetMs: options.retryBudgetMs ?? 30_000, startOffset })
            .fetchRecent({ limit, since: lowerBound });
          successfulBatches += 1;
          consecutiveFailures = 0;
          for (const item of items) {
            const material = { ...item, sourceId: 'event-response-search' };
            collected.set(fingerprint(material), material);
          }
          // Search progress cannot outrun durable source capture. Returned
          // records stay here until the caller acknowledges its own staging.
          writeJson(poolFile, [...collected.values()]);
          if (items.length >= limit) {
            for (const { eventId } of batch.identities) state[eventId] = { ...state[eventId], lastAttemptAt: attemptedAt, offset: startOffset + limit,
              queryKey, searchSince: lowerBound,
              error: 'More discovery pages remain; this target is not fully checked' };
            persist(); continue;
          }
          for (const { eventId } of batch.identities) state[eventId] = {
            lastAttemptAt: attemptedAt, lastSuccessAt: attemptedAt, completedThrough: attemptedAt, queryKey };
          writeJson(serviceFile, { lastSuccessAt: attemptedAt });
          console.log(`[discovery] batch ${index + 1}: ${batch.identities.length} identities, ${items.length} records`);
        } catch (error) {
          consecutiveFailures += 1;
          const message = String(error); failures.push(message);
          const retryAt = new Date(Math.max(now().valueOf() + 30 * 60_000,
            error instanceof ArxivRetryBudgetError && error.retryAt ? Date.parse(error.retryAt) : 0)).toISOString();
          for (const { eventId } of batch.identities) state[eventId] = { ...state[eventId], lastAttemptAt: attemptedAt, error: message,
            nextAttemptAt: retryAt };
          serviceBlocked = /HTTP 429|HTTP 503|returned (?:429|503)/i.test(message) ||
            (error instanceof ArxivRetryBudgetError && [429, 503].includes(error.httpStatus ?? 0));
          if (serviceBlocked) writeJson(serviceFile, { error: message, nextAttemptAt: retryAt });
          console.warn(`[discovery] batch ${index + 1}: ${message}`);
        }
        persist();
        // A throttled service should not receive further partition queries in this run.
        if (serviceBlocked) break;
        if (consecutiveFailures >= (options.maxConsecutiveFailures ?? Infinity)) {
          source.lastFetchIssue = `Paused after ${consecutiveFailures} consecutive failed discovery partitions; unattempted targets are retained`;
          break;
        }
      }
      const incomplete = identities.filter(({ eventId }) => state[eventId]?.error);
      if (incomplete.length) source.lastFetchIssue ??= `${incomplete.length} target(s) have errors or unfinished pages`;
      if (failures.length && !successfulBatches && !collected.size) throw new Error(`All-event discovery incomplete: ${failures.join('; ')}`);
      return [...collected.values()];
    },
  };
  return source;
}

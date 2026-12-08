# Ingested events

JSON is the production store. The workflow commits only accepted events,
fingerprints and essential source/watch progress when manually dispatched with
sync enabled. Raw materials, document/discovery caches, retry queues and history
stay local and are ignored by Git. See [storage and publishing](../../docs/json-storage.md).

- `events.json` — accepted events, merged into the seed store by slug and shown
  in `/latest`, search and the timeline. Automatically accepted records use
  `provenance: "automated"` and source-reviewed additions use `"curated"`. Each
  event may carry `entities` (people / institutions / projects / systems named
  by the source), which the detail page turns into its "Event thread".
- `fingerprints.json` — per-slug hash of the source text, so an unchanged item
  is not re-summarized on every run.
- `source-status.json` — per-source last attempt/success, cursor and counts;
  operator state used by the sync pipeline, not shown on the public site.
- `custom-sources.json` — sources added by hand; `npm run sync` picks them up.
- `materials/source-*.json` — original items returned by each source adapter.
  Each distinct snapshot is saved before classification and enrichment.
  Unfinished snapshots can be picked up on the next sync for that source.
- `pending-zh.json` — events whose enrichment succeeded but whose Chinese
  card fields were incomplete. Each sync retries the missing translation.
  The queue compares versions of an already published slug before removing an
  entry. A damaged file stops the sync so a saved fingerprint cannot hide it.
- `pending-relations.json` — materials with plausible but inconclusive
  matches or a target awaiting publication. Their candidates and source text
  are saved and re-evaluated during subsequent syncs. Unchanged snapshots
  keep their enrichment and can re-enter matching without a new model call.
- `watch-state.json` — dated Markdown snapshots and pending revisions.
  `npm run sync:watch` finds explicit GitHub changelog links in archived primary
  records and requests each linked document once. A section must match a single
  candidate event line to publish. `data/watch/targets.json` preserves existing
  snapshot IDs and can set `backfillAfter` for an initial historical pass.

New records are matched using candidate retrieval and deterministic relation
rules, with the original material used as evidence when available. Specific
paper versions get their own dated timeline steps. Supplementary reporting
remains reachable from the event detail and is omitted from public event
lists. A refreshed source keeps its stored assignment. `npm run
replay:cross-event` checks the assignment path on reviewed historical records
and counterexamples.

Normal syncs also make a relation decision from the original material before
model enrichment. Inconclusive records enter the relation queue with
`enrichmentPending`; after their evidence becomes sufficient they enter
enrichment and the Chinese publication gate. Existing enriched queue entries
keep their results. Independent new records remain eligible for enrichment.
The response-search adapter's identity alone does not require a pending
decision. Repository identity belongs to the source artifact, a repository
explicitly marked `original-artifact`, or a named repository matching the
work's title. Other repository links remain citation context.

Every ordinary sync scans published records for missing Chinese card fields,
including historical records, while taking editorial translations into account.
Only missing fields enter the translation queue. Pending relation records keep
a fingerprint of their original evidence and the archive used in matching;
unchanged decisions are reused until evidence changes or `--force` is supplied.
Materials excluded during pending recovery retain their exclusion reason beside
the original snapshot.

Model requests share four slots per process. Each enrichment and its immediate
Chinese repair share a 180-second execution budget. Chinese repair uses two
workers and requests only missing fields. Transport failures retain source
snapshots for retry, without falling through to four more extraction calls.
Snapshots back off between attempts and stop automatic processing after five
failed passes, remaining available for explicit `--force` retries. HTTP 401/403
pauses that endpoint's model requests for the current process. HTTP 429 pauses
requests for at least 30 seconds and respects a longer `Retry-After`.

`[llm]` logs contain task identity, queue time, request duration, outcome and
reported token usage. `calls` counts dispatched requests, including failures;
`failedCalls` counts failed requests. `[stage]` logs measure source fetching,
classification/matching/enrichment, and translation/publication separately.

`npm run replay:coverage` starts with four initial records and reconstructs
known source responses, then checks discovery, traceable attribution, timeline
counts, and duplicate prevention. It includes a reference-only counterexample
that must remain an independent record. It uses offline fixtures and a deterministic watcher
verdict, with no model API calls or writes to the live archive.

`npm run audit:coverage` runs a live 722 coverage audit against arXiv,
AHM, AGMAI, MathVet, selected researcher feeds and the Isaac Newton Institute
RSS feed. It starts with initial release records and compares returned items
with reviewed historical links after discovery. The report in
`.cache/coverage-722.json` records missing items, rejected classifications,
held relations and accepted assignments. The audit uses mock enrichment and
does not publish records. A source returning successfully does not establish
historical coverage beyond the items that its current feed exposes.

The `arxiv-followups` adapter in the ordinary sync derives a deduplicated list
of arXiv paper IDs from archived work. It checks batches for later versions
independently of the discovery query and uses the regular version-matching path.
The first check looks back 30 days by default. An explicit `--since` can extend
the window for a backfill. The latest feed groups the resulting source records
by Event and sorts by the latest substantive update. The timeline still exposes
individual records and supplementary coverage does not move feed positions.

`ahm-statements` and `agmai-responses` read individual dated statements from
the issuing organizations. `mathvet-review` reads the independent audit and its
cited commit. Statements with an identified subject link only when it resolves
to a single archived event. `event-response-search` looks across arXiv categories
using the repositories of archived releases. An original repository can
enter this search before its first follow-up if it is the main source or is
explicitly marked as an `original-artifact` on the initial paper or announcement.
Releases with a documented follow-up can also use their linked repository.
Versioned full text can supply a cited
commit or the authors' own release repository. Hits without enough evidence
stay in the relation queue. Already archived arXiv works are checked separately
for revisions by `arxiv-followups`.

Full-text reference links are collected for research response hits even when
the abstract has no audit keyword. A direct citation can establish a related
research edge while an audit requires a scoped statement of what was checked.
HTML-unavailable papers retain their original material for later evidence.

`crossref` checks DOI-linked publisher notices using Crossref's `updates` filter.
It accepts distinct notices with a dated correction or retraction relation to a
known paper. It rechecks the archived DOI set on each sync so a late deposit can
still appear. Notices that resolve to multiple event lines stay pending. This
channel covers registered DOI relations. arXiv versions, repository changes and
external statements use their own sources. Logs distinguish fetched records,
accepted candidates and records written to the archive.

Quanta Mathematics and Retraction Watch are discovery feeds. News tracing
checks public links cited in the article and stores a verified `originalSource`
alongside the article URL. The public original-source action uses the verified
link. Coverage of an already recorded change adds a supplementary source.
The resolver leaves missing or ambiguous links unassigned. An original paper
or official announcement with sufficient metadata can enter the regular ingest
pipeline as its own record. To preview an article from Quanta, Retraction Watch
or Nature News, use `npm run sync -- --news-url=<url> --dry`.

`npm run sync:shadow` runs the regular sync and writes a report under
`.cache/relation-shadow/` with the candidates, rule verdict, supporting evidence,
and final assignment for each record that reaches matching. Add `--shadow --dry`
to a source-specific sync to write only the report.
When the Pages workflow runs ingestion, it also saves the report as a
`relation-shadow` artifact for 30 days.

Regenerate the site's client dataset with `npm run data`. Deleting
`events.json` resets the pipeline cache (the next run re-fetches, but only what
the sources still expose).

Paper processing now screens the original abstract, deduplicates, then reads
HTML or PDF before relationship matching and enrichment. Original abstracts
remain unchanged. `documents/` contains versioned body snapshots, citation
contexts and the exact selected sections supplied to models. An unreadable
body is retried without publishing an abstract-only replacement. Reading
excerpts never establishes that a mathematical proof is correct.

`discovery/all-events.json` and `discovery/identities.json` inventory the whole
event archive, including subjects without repositories. The arXiv discovery
source rotates stable partitions, with per-event attempt, success, failure and
pagination checkpoints. A target inventory is not a claim that every target
was checked.

News discovery reads the publisher feeds in `NEWS_DISCOVERY_FEEDS` (Quanta,
Retraction Watch and mathematics blogs). Every recent headline is first pooled
in `discovery/news-pool.json`, then the pool is matched against the **whole**
event archive — not only the targets whose turn it is. An item seen before its
subject is known therefore stays available; confirmed content revisions are delivered once, in
newest-first batches bounded by the global `--limit`. Emission is not delivery:
`discovery/news-delivery.json` is written by the ingest pipeline only after the
material snapshot exists, so a dry run or interrupted save leaves the lead
eligible. A changed title or abstract has a new content fingerprint and is
processed again at the same URL. Matching anchors include
proper nouns, paper IDs, DOIs, repositories and Chinese name fragments. An ID,
DOI, repository or leading subject name is sufficient; otherwise two distinct
proper nouns in the headline must name the same archived event. The RSS body is
searched only for strong anchors (IDs, full names, repositories, capitalised
leading subjects and Chinese names); generic Title Case words appearing in a
long essay cannot attach it to unrelated events. Short all-caps names such as
`CORE` / `SCOPE` keep their case, so "core issue" and "scope of work" do not
become project mentions. Generic words shared by several archived titles are
discarded, so an unrelated news item cannot attach to an event by one word.
`discovery/news-feeds.json` records per-feed attempts, failures and exponential
backoff, while `discovery/news-state.json` keeps the per-event audit checkpoints:
a partial outage never marks the affected targets successful — feeds still in
backoff also keep the sweep incomplete. When every feed fails, the source
reports `lastFetchIssue` instead of throwing: already pooled, undelivered leads
continue through ingest while the source status records the fetch error and a
retry checkpoint, so local work does not wait for the publisher feeds.
A retired Bing
news RSS endpoint began returning an HTML page instead of a feed and is no
longer used. Media headlines remain unpublished S3 leads until an original
artifact is verified. Posts fetched from the four registered academic blog
publishers are original commentary and retain their catalogue's S2 blog role;
they do not need an invented external original-source link. Their full article
body is screened for AI4Math relevance, excluding reader comments and injected
recommendations. Generic human training or prompt journal decisions do not
establish an AI component. Classic WordPress entry containers are supported.
Existing institutional primary links, paper IDs, DOIs and
repositories can all be traced.

Several background citations are contextual references, not competing parent
events: the new work remains its own event and retains links to the cited
archived works. Competing claims to update or independently verify different
event lines remain deferred. A canonical source URL already archived cannot
create another progress step just because its title or trailing slash differs.
Pending media evidence jobs rotate oldest attempts first, five per sync, with
30-minute exponential retry backoff capped at 24 hours. A failed leading job
does not prevent unseen jobs from receiving their turn.

Run `npm run sync:documents -- --limit=20` to resume historical paper reading
without model calls or rewriting editorial summaries. Full ingestion also
advances this queue in five-paper batches. Failed reads keep their retry state.
Run `npx tsx scripts/audit-universal-tracking.ts` for a read-only inventory and
one live discovery partition per service; its report explicitly separates
inventory coverage from successfully checked targets.

arXiv search queries use its metadata index; they are not a full-text citation
index. A reference appearing only in a paper's body is evaluated when that
paper arrives through discovery feeds or traced reporting. No successful
query or target inventory certifies exhaustive external coverage.

### Failure recovery and whole-archive acceptance

`npm run audit:ingest` writes `ingest-health.json`, with unresolved material,
Chinese-completion and relation queues listed separately from remote fetch
failures. It returns exit code 2 while work remains and emits a GitHub Actions
warning. Source status separates `fetchStatus` from `processingStatus`; a
successful HTTP fetch cannot clear unfinished model work. Only fetch failures
increase the source cooldown. Already-staged material can be processed while
remote retrieval is failing or cooling down.

Material failures 1–4 retry with short exponential delays. Failure 5 moves a
job to a 24-hour retry interval, doubling to at most seven days; jobs are never
silently abandoned. At most two overdue slow retries per source run alongside
fresh work. `--force` explicitly overrides delays and the slow-retry limit.
Valid records continue to publish while incomplete records remain queued.
Local JSON retains full health/discovery reports and recovery queues. Public
Actions commits only safe event and source/watch checkpoints; unfinished cursors
stay at their previous boundary so a clean runner can refetch incomplete work.

`npm run sync:discovery` starts or resumes a frozen whole-archive rotation.
`discovery/full-sweep.json` records the round's target IDs, successful checks,
failures, remaining pages and unattempted targets. `--new-round` explicitly
starts a fresh inventory; otherwise an incomplete round keeps its targets and
starting timestamp. Each invocation has a 15-minute collection budget.
`--report-only` refreshes the existing report and queue counts without network
requests. Source
rate limits and `Retry-After` are respected, and a service cooldown pauses all
arXiv partitions. Run the same command again after cooldown to resume. The
whole-archive rotation is a separate manual operation; ordinary Actions
collection runs bounded source partitions. An incomplete rotation does not
prevent valid stored materials from being processed.

arXiv source documents are saved to `discovery/arxiv-pool.json` before search
checkpoints advance. They are acknowledged only after downstream staging, so
an interruption cannot lose a document between query completion and ingest.
Pagination offsets belong to an exact query and time interval; changed queries
restart at page zero. `discovery/news-scan.json` records a bounded scan of the
six registered publisher feeds against every event identity. It is not an
Internet-wide search. These commands perform no model generation or publication;
discovered documents still require normal ingestion and relationship judgement.

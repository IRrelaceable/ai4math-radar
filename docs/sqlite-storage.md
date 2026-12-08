# SQLite storage and static publishing

> Archived implementation notes. Production has returned to JSON; see [JSON storage and publishing](json-storage.md). SQLite is retained locally for backup and migration comparison. The workflow described below is historical and is no longer active.

The operational archive is `data/runtime/tracker.sqlite`. Normal collection reads and writes SQLite; legacy `data/ingested/*.json` files are retained as initial migration/rollback inputs, never synchronized back from the database. `RADAR_STORAGE=json` is an explicit offline compatibility mode for migration comparisons and golden fixtures.

## Architecture

1. GitHub Actions restores the newest completed `radar-state-*` Release checkpoint.
2. SQLite stores source records, fingerprints, material snapshots, retries, watch revisions and discovery checkpoints. Raw document snapshots are compressed BLOBs.
3. Collection stages raw material before advancing discovery delivery. Events, fingerprints and material completion commit together. Watch publication and revision acknowledgement also commit together. Network/model requests run outside write transactions.
4. The build creates a fresh, whitelisted public database: `public/data/site-<hash>.sqlite`. `current.txt` identifies its immutable filename. It contains only localized list records, feed groups, facets and public statistics, not raw documents or queues.
5. The browser loads a gzip transport copy (with an uncompressed fallback) through sql.js in a Web Worker. Feed filtering/paging, timeline filtering and site search execute parameterized SQL. Detail pages are statically generated from the operational archive.
6. GitHub Pages serves only static HTML, JS, WASM and the public database. Neither visitors nor a running site need the developer's computer or a database server.

Public repository Releases are downloadable too. API keys and authorization headers must never enter the archive. API credentials remain in Actions Secrets and are passed only to the ingestion step.

## Initial migration

```powershell
npm install
npm run db:migrate
npm run data
npm run dev
```

Migration imports the curated seed layer and the complete ingested layer separately, preserving IDs, slugs, original ordering, translations and tracking. It also imports fingerprints, every material/document snapshot, queues and source/discovery/watch state. The public merged archive is compared against the legacy baseline before a temporary database is promoted. Existing JSON inputs are preserved. Running migration again validates/upgrades the existing archive rather than importing stale JSON over it.

An absent/corrupt SQLite archive fails closed during normal operation. `npm run data` and the collection npm commands run the explicit migration prerequisite; a missing legacy input also fails, never bootstraps an empty corpus. `RADAR_DB_PATH` can select an isolated archive, particularly for tests.

The initial local migration contained 1095 effective source records, including 964 ingested records; 1093 records are eligible for the public dataset. These are migration baseline counts, not permanent UI constants.

## Storage layout and identity

- `records`: separate seed/ingested layers, stable record ID/slug, owned-source identity, event-line ID, payload and content hash. `ordinal` preserves deterministic legacy tie-breaking.
- `record_history`: previous content on updates. Timestamp-only refreshes do not manufacture revisions.
- `fingerprints`: persisted source fingerprints used before model enrichment.
- `collection_items`: separately keyed materials, translation/relation retries, source statuses and watch documents; retry status/attempts/due time are indexed.
- `state`: individually keyed compressed document/discovery snapshots.
- `metadata`: schema, migration baseline and change revision.

Canonical URLs remove tracking parameters, keep identity-bearing query parameters and retain paper versions. arXiv PDF/abstract/v1 aliases identify the same source record; v2 and later remain separate dated records. Watched revisions retain their own stable keys. References in a paper do not confer ownership of the cited work's identity.

Unchanged content skips writes and model enrichment. Updated owned-source records keep their original ID/slug/creation time and save the old content. An automated refresh cannot overwrite curated prose. Existing event relation rules still determine whether another source is supplementary reporting, a follow-up, independent verification, or an independent event. Ambiguous matches remain queued.

Curated protection applies across the seed and ingested layers, including same-slug collisions. An automatic record from the same owned source may add evidence, while curated titles, dates, translations, repository links and source roles remain authoritative. A same-slug record from a different owned source is rejected rather than attached on slug alone. Migration repairs older automatic overlays and preserves their previous payloads in `record_history`.

Material heads identify the newest observed snapshot of each owned source record. Obsolete retries retain a superseded decision rather than overwriting newer content. A source reverting to an earlier snapshot is eligible again; repeatedly receiving the current snapshot is a no-op.

S3 media sources, including custom RSS channels, provide discovery leads. Untraced reports remain in the relation queue before model enrichment, and share the same evidence-retry backoff. Publication requires a verified original artifact; broad source-level topic defaults cannot bypass this gate. Chinese article links use the same tracing checks.

Reviewed automatic false positives can be removed from the active archive with `excludeIngestedRecord`. The previous payload remains in `record_history`, and `excluded-records/<slug>.json` is a compressed logical SQLite state key containing the record, reason and timestamp. Raw materials and fingerprints remain available; curated records cannot be excluded by this operation.

## Validation and backup

```powershell
npm run typecheck
npm test
npm run replay:cached-evidence # verify relations using exact-version body snapshots, without network/model calls
npm run audit:sqlite:baseline  # once, before further collection changes the baseline
npm run db:backup
npm run build:site
```

On this Windows sandbox, tests that replace files in the redirected system Temp directory may need `TEMP` and `TMP` set to a directory under `.cache`. SQLite tests and browser-query tests already use isolated workspace directories.

The summary-only relation replay and the cached-body replay measure different inputs. Four historical papers needed their full-text citations before the existing matcher could confirm related-event edges. Their exact-version snapshots now live in SQLite; the cached replay resolves 22/22 reviewed cases, with no wrong attachments. This is a relation-replay result for those cases, not a claim that discovery covers every future publication.

`db:backup` uses SQLite's backup API to produce `.cache/sqlite-checkpoint/tracker.sqlite` and a SHA-256 sidecar. It validates schema, migration completion, nonempty records and SQLite integrity. This is a consistent database snapshot, not an uncontrolled copy of an open database/WAL file.

To restore manually, stop local collection/dev processes, preserve the current database, verify a checkpoint checksum, and restore the validated database to `data/runtime/tracker.sqlite`. Do not merge two `.sqlite` binaries with Git.

## GitHub workflow

Full operational archive uploads are disabled by default. The current master remains local; publishing it requires a separate explicit decision and repository variable `PUBLISH_SQLITE_CHECKPOINT=true`. This is distinct from the whitelisted public database served to browsers.

The workflow can restore the most recently published checkpoint, then runs explicit migration/validation. With no checkpoint, committed legacy inputs bootstrap a build; they may lag the current local archive. A code-only synchronization therefore does not imply that the deployed site contains every local update. The current synchronization skips automatic publication.

When full-archive publishing is explicitly enabled, completed progress can be persisted even when some sources failed. A new prerelease starts as a draft; the database and checksum are uploaded before publication. Incomplete drafts are never selected for restore. A restore failure or checksum/schema mismatch stops the job. A matching unchanged checkpoint is not republished.

The existing workflow concurrency group serializes writers; only main persists authoritative checkpoints. Data checkpoints use the GitHub Release API, so collection does not commit or push data changes to `main`. Code updates no longer race with a bot `git push`. Health/shadow reports remain disposable workflow artifacts, not the authoritative database.

The workflow still has no schedule trigger. Manual dispatch with sync enabled runs collection; code pushes build from the restored archive. Save/restore require the workflow's `GITHUB_TOKEN` and `contents: write`. No cloud upload or deployment is performed merely by migrating locally or building the site.

## Intentional boundaries

Prisma/PostgreSQL files remain for previous experiments; the production path selects SQLite. Curated taxonomy, translations and source configuration remain versioned code/configuration. Legacy JSON inputs can be retired after the initial remote SQLite checkpoint is verified. The browser has no write API and never uploads visitor modifications into the operational archive.

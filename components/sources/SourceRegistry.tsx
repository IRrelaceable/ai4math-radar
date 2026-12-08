import type { CategoryBoard } from "@/lib/db/sourceStatus";
import type { PagesDict } from "@/lib/i18n/dict.pages";

type Labels = PagesDict["sources"];

/**
 * Public source registry for the About page.
 *
 * A deployed site is read by researchers, not operators. This answers the only
 * question a reader has about provenance — "which public channels do these
 * records come from?" — with a name and a source tier per channel. It carries
 * no sync state, cursors, failure counts, ingest results or local controls;
 * those live in data/ingested/source-status.json and the Actions run log.
 */
export function SourceRegistry({
  boards,
  labels,
}: {
  boards: CategoryBoard[];
  labels: Labels;
}) {
  // One source can feed several event classes, so board membership is not
  // unique. The headline total counts distinct channels, not board rows.
  const allSources = [...new Map(boards.flatMap((b) => b.sources).map((s) => [s.id, s])).values()];

  return (
    <div>
      <div className="grid grid-cols-3 gap-px overflow-hidden rounded-md border border-ink-200 bg-ink-200">
        {[
          [String(allSources.length), labels.totalSources],
          [String(boards.length), labels.classCount],
          ["S0–S4", labels.tierAxis],
        ].map(([value, label]) => (
          <div key={label} className="min-w-0 bg-sheet px-3 py-4 sm:px-5">
            <div className="font-mono text-[21px] font-semibold tracking-tight text-ink-900 sm:text-[25px]">
              {value}
            </div>
            <div className="mt-1 text-xs leading-relaxed text-ink-500">{label}</div>
          </div>
        ))}
      </div>

      <p className="mt-5 max-w-3xl text-xs leading-relaxed text-ink-500">{labels.registryHint}</p>
      <div className="mt-5 divide-y divide-ink-200 border-y border-ink-200">
        {boards.map((board) => (
          <details key={board.category} className="source-disclosure group">
            <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-2 py-4 transition-colors hover:bg-ink-100/60 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 sm:px-4">
              <span className="type-bar h-5" data-type={board.category} aria-hidden="true" />
              <h3 className="h-item">{labels.categories[board.category]}</h3>
              <span className="ml-auto shrink-0 text-xs text-ink-500"><span className="font-mono">{board.sources.length}</span> {labels.focusSources}</span>
              <svg className="ml-2 shrink-0 text-ink-500 transition-transform group-open:rotate-180" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" /></svg>
            </summary>
            {board.sources.length === 0 ? (
              <p className="pt-3 text-xs text-ink-500">{labels.empty}</p>
            ) : (
              <ul className="grid gap-x-8 border-t border-ink-200 px-2 py-3 sm:grid-cols-2 sm:px-4 lg:grid-cols-3">
                {board.sources.map((source) => (
                  <li key={source.id} className="flex items-baseline justify-between gap-3 border-b border-ink-100 py-2.5 text-[13px]">
                    <span className="min-w-0 break-words text-ink-700">{source.label}</span>
                    <span className="trust-tier shrink-0" data-level={source.sourceTier} title={labels.tiers[source.sourceTier].blurb}>
                      {source.sourceTier}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </details>
        ))}
      </div>
    </div>
  );
}

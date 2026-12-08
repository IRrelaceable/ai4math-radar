import { withStorageTransaction } from '@/lib/db/sqlite';
import { loadEnv } from "./env";
import { SeedStore } from "@/lib/db/seedStore";
import { appendIngestedEvents } from "@/lib/db/ingested";
import { writeStaticData } from "@/lib/buildDataset";
import {
  detectWatchChanges,
  judgeWatchChange,
  watchChangeToEvent,
} from "@/lib/watch";
import { readWatchState, readWatchTargets, writeWatchState } from "@/lib/watch/store";
import { planWatchTargets } from "@/lib/watch/targets";
import { missingChineseCardFields } from "@/lib/i18n/quality";
import type { ResearchEvent } from "@/types";

/**
 * Automatic watch sync: monitor the configured source documents, ask the LLM
 * whether each dated section is a genuine development of its bound Event, and
 * append accepted changes as progress steps to that Event.
 *
 *   npm run sync:watch            # detect + judge + persist + rebuild data
 *   npm run sync:watch -- --dry   # detect + judge, print decisions, write nothing
 *
 * A section is acknowledged after a clear rejection or after its bilingual
 * record has been saved and the datasets rebuilt. Other decisions are retried.
 */

interface Options {
  dry: boolean;
}

function parseArgs(argv: string[]): Options {
  const options: Options = { dry: false };
  for (const arg of argv) {
    if (arg === "--dry") options.dry = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

async function main() {
  loadEnv();
  const options = parseArgs(process.argv.slice(2));
  const configured = readWatchTargets();
  const allEvents = await new SeedStore().listEvents();
  const plans = planWatchTargets(allEvents, configured);
  const byTarget = new Map(plans.map(({ document, contexts }) => [document.id, contexts]));
  const targets = plans.map(({ document }) => document);
  if (targets.length === 0) {
    console.log("No dated changelog targets found in the archive or configuration.");
    return;
  }
  console.log(`[watch] ${targets.length} documents across ${new Set(plans.flatMap(({ contexts }) => contexts.map(({ target }) => target.eventId))).size} event lines`);

  const state = readWatchState();
  const { changes, nextState, trace } = await detectWatchChanges(targets, state);
  for (const line of trace) console.log(`[watch] ${line}`);
  // Save before judging so a restart can resume even if the source changes.
  if (!options.dry && JSON.stringify(state) !== JSON.stringify(nextState)) {
    writeWatchState(nextState);
  }

  const existing = new Set(allEvents.map((event) => event.slug));
  const accepted: ResearchEvent[] = [];
  const completed = new Set<string>();
  let rebuild = false;
  let skipped = 0;

  for (const change of changes) {
    const contexts = byTarget.get(change.targetId);
    if (!contexts) continue;
    if (existing.has(`watch-${change.id}`)) {
      completed.add(change.id);
      rebuild = true;
      continue;
    }
    const candidates = contexts.filter(({ event }) => event.date <= change.date);
    const decisions = await Promise.all(candidates.map(async ({ target, event }) => ({
      target, decision: await judgeWatchChange(change, target, event),
    })));
    const retry = decisions.find(({ decision }) => decision.status === "retry")?.decision;
    if (retry?.status === "retry") {
      console.warn(`[watch] ${change.id}: pending retry (${retry.reason})`);
      continue;
    }
    const matches = decisions.flatMap(({ target, decision }) => decision.status === "decided" && decision.verdict.belongs
      ? [{ target, verdict: decision.verdict }] : []);
    if (matches.length > 1) {
      console.warn(`[watch] ${change.id}: pending retry (multiple event lines claim this section)`);
      continue;
    }
    const match = matches[0];
    if (!match) {
      console.log(`[watch] ${change.id}: not a development of any candidate; skipped`);
      skipped += 1;
      completed.add(change.id);
      continue;
    }
    const { target, verdict } = match;
    const event = watchChangeToEvent(change, target, verdict);
    const missing = missingChineseCardFields(event);
    if (missing.length > 0) {
      console.warn(`[watch] ${change.id}: pending retry (incomplete Chinese: ${missing.join(", ")})`);
      continue;
    }
    console.log(
      `[watch] ${change.id}: ${verdict.kind} -> ${target.eventId} (${verdict.title ?? event.title})`
    );
    accepted.push(event);
    completed.add(change.id);
  }

  const pending = changes.length - completed.size;
  if (options.dry) {
    console.log(
      `\nDry run: ${accepted.length} would be appended, ${skipped} rejected, ${pending} pending. Nothing written.`
    );
    return;
  }

  withStorageTransaction(() => {
    if (accepted.length > 0) {
      const result = appendIngestedEvents(accepted);
      console.log(`\nStored +${result.added} ~${result.updated} watch update(s).`);
      rebuild = true;
    }
    if (completed.size > 0) {
      for (const target of targets) {
        const entry = nextState[target.id];
        if (entry?.pending) entry.pending = entry.pending.filter(change => !completed.has(change.id));
      }
      writeWatchState(nextState);
    }
  });
  if (rebuild) {
    for (const row of await writeStaticData()) console.log(`[data] ${row.lang}: ${row.events} events, ${row.kb} KB`);
  }
  console.log(`Done: ${accepted.length} appended, ${skipped} rejected, ${pending} pending.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

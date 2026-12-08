import { createHash } from "node:crypto";
import { eventIdOf, eventLinkOf } from "@/lib/event-id";
import type { ResearchEvent } from "@/types";
import type { WatchTarget } from "@/lib/watch";

type WatchContext = { target: WatchTarget; event: ResearchEvent };

function githubLog(raw: string) {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.port || url.username || url.password || !/^(?:www\.)?github\.com$/.test(url.hostname)) return undefined;
  const match = /^\/([\w.-]+\/[\w.-]+)\/blob\/([\w.-]+)\/((?:[\w.-]+\/)*(?:history|changes|changelog)\.md)$/i.exec(url.pathname);
  if (!match) return undefined;
  const [, repo, ref, file] = match;
  const repository = repo.toLowerCase();
  return {
    sourceUrl: `https://github.com/${repository}/blob/${ref}/${file}`,
    fetchUrl: `https://raw.githubusercontent.com/${repository}/${ref}/${file}`,
  };
}

function htmlLog(raw: string) {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
    !/\/(?:changelog|changes)\.html?$/i.test(url.pathname)) return undefined;
  url.hash = ''; url.search = '';
  return { sourceUrl: url.href, fetchUrl: url.href };
}

/** Use explicit archived changelog links, consolidated into one fetch per document. */
export function planWatchTargets(events: ResearchEvent[], configured: WatchTarget[]) {
  const initials = new Map<string, ResearchEvent>();
  for (const event of events) {
    if ((eventLinkOf(event)?.kind ?? "initial") !== "initial") continue;
    const id = eventIdOf(event);
    const first = initials.get(id);
    if (!first || event.date < first.date) initials.set(id, event);
  }
  const plans = new Map<string, { document: WatchTarget; contexts: Map<string, WatchContext> }>();
  function add(key: string, target: WatchTarget, event: ResearchEvent) {
    let plan = plans.get(key);
    if (!plan) {
      plan = { document: target, contexts: new Map() };
      plans.set(key, plan);
    }
    if (!plan.contexts.has(target.eventId)) plan.contexts.set(target.eventId, { target, event });
  }

  // Configured targets keep their snapshot ids and any historical backfill boundary.
  const disabled = new Set<string>();
  for (const target of configured) {
    const key = (githubLog(target.sourceUrl) ?? htmlLog(target.sourceUrl))?.sourceUrl ?? target.fetchUrl;
    if (!target.enabled) {
      disabled.add(`${key}\n${target.eventId}`);
      continue;
    }
    const event = initials.get(target.eventId);
    if (event) add(key, target, event);
  }
  for (const record of events) {
    if (eventLinkOf(record)?.kind === "report" || record.sourceTier === "S3") continue;
    const eventId = eventIdOf(record);
    const event = initials.get(eventId);
    if (!event?.researchArea) continue;
    const urls = [record.sourceUrl, ...(record.sources ?? []).filter((source) => source.tier === "S0").map(({ url }) => url)];
    for (const url of urls) {
      const log = githubLog(url) ?? htmlLog(url);
      if (!log || disabled.has(`${log.sourceUrl}\n${eventId}`)) continue;
      const id = `${new URL(log.sourceUrl).hostname === 'github.com' ? 'github' : 'html'}-log-${createHash("sha256").update(log.sourceUrl).digest("hex").slice(0, 16)}`;
      add(log.sourceUrl, {
        ...log,
        id,
        eventId,
        label: log.sourceUrl,
        sourceTier: "S0",
        researchArea: event.researchArea,
        subArea: event.subArea,
        direction: event.direction,
        enabled: true,
      }, event);
    }
  }
  return [...plans.values()].map(({ document, contexts }) => ({ document, contexts: [...contexts.values()] }));
}

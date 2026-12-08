import type { RawResearchItem, ResearchEvent } from '@/types';
import { primaryArtifactUrls } from '@/lib/event-id';

/** Bind a self-announced, author-linked model version to its own archived repository. */
export function bindDeclaredRelease(item: RawResearchItem, archive: Iterable<ResearchEvent>): RawResearchItem {
  const version = /^([\w.-]+)-v(\d+(?:\.\d+)*):/i.exec(item.title);
  if (!version || !/\bwe (?:introduce|release)\b/i.test(item.abstract ?? '') || /\b(?:audit|critique|mismatch|withdraw)\b/i.test(item.abstract ?? '')) return item;
  const name = `${version[1]}-v${version[2]}`.toLowerCase();
  const own = item.reading?.declaredRepositories?.find((url) => new URL(url).pathname.split('/').filter(Boolean).at(-1)?.toLowerCase() === name);
  if (!own) return item;
  const root = own.replace(new RegExp(`-v${version[2].replace(/\./g, '\\.')}/?$`, 'i'), '');
  const matched = [...archive].some((event) => primaryArtifactUrls(event).some((url) => url.replace(/\/$/, '').toLowerCase() === root.toLowerCase()));
  return matched ? { ...item, githubUrl: own, responseEvidence: { kind: 'followup', targetUrl: root } } : item;
}

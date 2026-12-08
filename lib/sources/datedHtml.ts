import { decodeEntities } from './rss';

/** Dated changelog headings, preserving real anchors and outbound citations. */
export function datedHtmlSections(html: string) {
  const headings = [...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)];
  return headings.flatMap((heading, index) => {
    const label = decodeEntities(heading[1].replace(/<[^>]+>/g, ' '));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(label)) return [];
    const date = new Date(`${label}T00:00:00Z`);
    if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== label) return [];
    const body = html.slice(heading.index! + heading[0].length, headings[index + 1]?.index)
      .replace(/<(script|style|nav|footer)\b[\s\S]*?<\/\1>/gi, ' ');
    const text = decodeEntities(body.replace(/<[^>]+>/g, ' '));
    if (!text) return [];
    const anchor = /<a\b[^>]*\bid=["']([^"']+)["']/i.exec(heading[1])?.[1]
      ?? /\bid=["']([^"']+)["']/i.exec(heading[0])?.[1] ?? label;
    return [{ date: label, text, anchor, html: body }];
  });
}

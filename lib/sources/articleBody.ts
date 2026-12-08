/** Extract the publisher's article without swallowing nested divs or reader comments. */
export function articleBody(html: string): string {
  let clean = html.replace(/<(script|style|nav|aside|footer)\b[\s\S]*?<\/\1>/gi, '');
  // WordPress inserts recent AI-related recommendations into old posts. They
  // are site chrome, not evidence that the old article was about AI.
  const widgets = /<(div|section)\b[^>]*(?:id|class)=["'][^"']*(?:jp-post-flair|jp-relatedposts|sharedaddy|really_simple_share|related-posts|comments-area)[^"']*["'][^>]*>/i;
  for (let widget; (widget = widgets.exec(clean));) {
    const tags = new RegExp(`<\\/?${widget[1]}\\b[^>]*>`, 'gi');
    tags.lastIndex = widget.index + widget[0].length;
    let depth = 1, end = tags.lastIndex;
    for (let match; depth && (match = tags.exec(clean));) {
      depth += match[0].startsWith('</') ? -1 : match[0].endsWith('/>') ? 0 : 1;
      end = tags.lastIndex;
    }
    if (depth) break;
    clean = clean.slice(0, widget.index) + clean.slice(end);
  }
  const entry = [...clean.matchAll(/<div\b[^>]*class=["']([^"']*)["'][^>]*>/gi)]
    .find((match) => match[1].split(/\s+/).some((name) => ['entry-content', 'entrytext', 'entry', 'post-content'].includes(name)));
  const opening = /<article\b[^>]*>/i.exec(clean)
    ?? entry
    ?? /<main\b[^>]*>/i.exec(clean);
  if (!opening) return '';
  const tag = /^<(\w+)/.exec(opening[0])![1];
  const tags = new RegExp(`<\\/?${tag}\\b[^>]*>`, 'gi');
  tags.lastIndex = opening.index + opening[0].length;
  const start = tags.lastIndex;
  let depth = 1;
  for (let match; (match = tags.exec(clean));) {
    if (match[0].startsWith('</')) depth -= 1;
    else if (!match[0].endsWith('/>')) depth += 1;
    if (depth === 0) return clean.slice(start, match.index);
  }
  return ''; // An incomplete wrapper is not evidence of a readable article.
}

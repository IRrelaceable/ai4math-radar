import { expect, it } from 'vitest';
import { articleBody } from './articleBody';

it('reads classic WordPress entries with nested divs and excludes comments', () => {
  const body = articleBody('<div class="post"><div class="entry"><p>The author discusses AI.</p><div><p>A cited result.</p></div></div><div id="comments"><p>Reader claims a proof.</p></div></div>');
  expect(body).toContain('A cited result.');
  expect(body).not.toContain('Reader claims');
});

it('does not accept an unfinished wrapper or navigation as article evidence', () => {
  expect(articleBody('<nav><article>Menu</article></nav>')).toBe('');
  expect(articleBody('<div class="entry"><p>Truncated response.</p>')).toBe('');
});

it('ignores thumbnails and AI recommendations injected into an unrelated old post', () => {
  const body = articleBody('<div class="entry-thumbnail">AI thumbnail</div><div class="entry-content"><p>A new combinatorics journal.</p><div id="jp-post-flair"><div id="jp-relatedposts">Latest: AI proves a theorem.</div></div></div>');
  expect(body).toContain('A new combinatorics journal.');
  expect(body).not.toContain('AI');
});

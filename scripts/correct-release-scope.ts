import { readState, writeState } from '@/lib/db/state';
import fs from 'node:fs';
import type { ResearchEvent } from '@/types';
import { readWatchState, readWatchTargets } from '@/lib/watch/store';
import { contentFingerprint, watchChangeToEvent } from '@/lib/watch';

// Original: https://openai.com/index/building-scientific-understanding-with-academic-communities/
// The first paragraph announces three new discoveries; the October 6 link
// describes a reused release strategy. Preserve their distinct result identity.
const file = 'data/ingested/events.json';
const records = readState(file, []) as ResearchEvent[];
const record = records.find(({ slug }) => slug === 'working-with-academic-communities-to-build-scientific-understanding');
if (!record) throw new Error('Missing October 26 announcement');
record.summary = 'OpenAI announces three new discoveries concerning local smoothing and the Kakeya conjecture, the Exponential Time Hypothesis, and quantum chromodynamics. The announcement describes different collaboration and publication arrangements for the three results and explicitly compares its approach with OpenAI’s October 6, 2026 release. The mathematics and computer science artifacts are publicly available, while the physics collaboration deferred releasing its AI-produced artifacts. These are separate mathematical claims; sharing a repository or a publication strategy does not establish revisions to the original 722 manuscripts.';
record.translations = { ...record.translations, zh: { ...record.translations?.zh,
  summary: 'OpenAI 公布三项新发现，分别涉及局部光滑性与挂谷猜想、指数时间假设及量子色动力学。公告介绍了三项成果采用的不同合作与发布方式，并与 2026 年 10 月 6 日的发布策略作比较。数学和计算机科学成果已公开材料，物理合作组则暂缓公开 AI 产出的材料。它们属于单独的数学主张，共用仓库或发布策略不能据此视为原先 722 篇手稿的修订。',
} };
record.tracking = { eventId: 'event-openai-three-discoveries-20261026', kind: 'initial', relation: 'related-event', matchedBy: 'curated',
  relatedTo: { eventId: 'event-evt-openai-math-release', kind: 'related', reason: 'Compares a new release of three discoveries with the earlier publication strategy.' } };
// Keep the independently documented collection maintenance on its own dated
// source, so separating the announcement does not erase the actual log update.
const target = readWatchTargets().find(({ eventId }) => eventId === 'event-evt-openai-math-release');
const date = '2026-10-26';
const text = target && readWatchState()[target.id]?.sections?.[date];
if (!target || !text) throw new Error('A captured October 26 original log section is required');
const id = `${target.id}-${contentFingerprint(`${date}\n${text}`).slice(0, 16)}`;
if (!records.some(({ slug }) => slug === `watch-${id}`)) {
  const notice = watchChangeToEvent({ id, targetId: target.id, text, date, anchor: 'october-26-2026', detectedAt: new Date().toISOString() }, target, {
    belongs: true, kind: 'followup', title: 'openai/math records manuscript additions and formalization updates',
    titleZh: 'openai/math 记录新增手稿与形式化材料更新',
    summary: 'The October 26 revision log records two additional manuscripts with Lean formalizations, a formalization of the CM abelian varieties Hodge result, Comparator fixes, and restored computational files for mutually unbiased bases.',
    summaryZh: '10 月 26 日修订日志记录了两篇附带 Lean 形式化的新手稿、CM 阿贝尔簇霍奇结果的形式化、Comparator 配置修复，以及互无偏基计算所需的源代码与数值记录恢复。',
    reason: 'A dated original revision log explicitly records additions and repairs to the collection artifacts.',
  });
  notice.provenance = 'curated';
  notice.tracking = { ...notice.tracking!, matchedBy: 'curated', evidence: {
    sourceUrl: notice.sourceUrl, quote: 'We have added two new manuscripts with accompanying Lean formalizations',
  } };
  records.push(notice);
}
writeState(file, records);
console.log('Corrected October 26 source scope and Chinese summary.');

"use client";

import { useState } from 'react';
import { assetUrl } from '@/lib/site';
import type { Lang } from '@/lib/i18n/dict';
import type { LabTestReport, TestVerdict } from '@/data/lab-archive/reports';

const verdicts: Record<TestVerdict, {zh: string; en: string; style: string}> = {
  correct: {zh: '正确', en: 'Correct', style: 'border-emerald-200 bg-emerald-50 text-emerald-800'},
  incorrect: {zh: '证明错误', en: 'Incorrect', style: 'border-red-200 bg-red-50 text-red-800'},
  partial: {zh: '部分完成', en: 'Partial', style: 'border-amber-200 bg-amber-50 text-amber-900'},
  'system-failure': {zh: '系统失败 / 无答卷', en: 'System failure / no answer', style: 'border-amber-200 bg-amber-50 text-amber-900'},
  ungraded: {zh: '未判', en: 'Ungraded', style: 'border-slate-200 bg-slate-50 text-slate-700'},
};

export function ArchiveTestReport({report, lang}: {report: LabTestReport; lang: Lang}) {
  const [preview, setPreview] = useState(false);
  const zh = lang === 'zh';
  const reader = assetUrl(report.reader);
  return (
    <section id={`archive-report-${report.number}`} aria-labelledby={`archive-report-${report.number}-title`}
      className="mt-5 min-w-0 rounded-md border border-ink-200 bg-ink-50 p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`archive-report-${report.number}-title`} className="text-sm font-semibold text-ink-900">
          {zh ? `本地复测 · 第 ${report.number} 题` : `Local test · Problem ${report.number}`}
        </h3>
        <span className="font-mono text-[11px] text-ink-500">{report.date}</span>
      </div>
      <p className="mt-2 text-[13px] font-medium text-ink-800">{report.title[lang]}</p>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-700">{report.summary[lang]}</p>
      <div className="mt-3 max-w-full overflow-x-auto rounded border border-ink-200 bg-white" role="region"
        aria-label={zh ? '逐模型测试结果，可横向滚动' : 'Per-model results; scroll horizontally'} tabIndex={0}>
        <table className="w-full min-w-[580px] border-collapse text-left text-xs">
          <caption className="sr-only">{report.title[lang]}</caption>
          <thead className="border-b border-ink-200 bg-ink-50 text-ink-600">
            <tr>{(zh ? ['模型 / 方式', '报告判定', '核验要点', '总 token / 耗时'] : ['Model / mode', 'Report verdict', 'Review notes', 'Total tokens / time']).map(label =>
              <th key={label} scope="col" className="px-3 py-2 font-medium">{label}</th>)}</tr>
          </thead>
          <tbody>{report.runs.map((run, index) => {
            const verdict = verdicts[run.verdict];
            return <tr key={`${run.model}-${index}`} className="border-b border-ink-100 align-top last:border-0">
              <th scope="row" className="px-3 py-2 font-medium text-ink-800">
                {run.model}<span className="mt-1 block font-normal text-ink-500">{run.mode[lang]}</span>
              </th>
              <td className="px-3 py-2"><span className={`inline-block rounded border px-1.5 py-0.5 ${verdict.style}`}>{verdict[lang]}</span></td>
              <td className="max-w-xs px-3 py-2 leading-relaxed text-ink-700">{run.note[lang]}</td>
              <td className="whitespace-nowrap px-3 py-2 font-mono text-ink-600">
                {run.tokens === undefined ? '—' : run.tokens.toLocaleString('en-US')}<br />{run.duration ?? '—'}
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-ink-600">{report.scope[lang]}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <button type="button" className="link-quiet" aria-expanded={preview} aria-controls={`report-preview-${report.number}`}
          onClick={() => setPreview(value => !value)}>{preview ? (zh ? '收起完整报告' : 'Hide full report') : (zh ? '在此阅读完整报告' : 'Read full report here')}</button>
        <a href={reader} target="_blank" rel="noreferrer noopener" className="link-quiet">{zh ? '单独打开' : 'Open separately'} ↗</a>
        <a href={assetUrl(report.original)} download className="link-quiet">{zh ? `下载原始 ${report.format}` : `Download original ${report.format}`}</a>
        <span className="text-ink-500">{report.pages ? (zh ? `${report.pages} 页 · 中文原报告` : `${report.pages} pages · Chinese original`) : (zh ? '中文原报告' : 'Chinese original')}</span>
      </div>
      {preview && <div id={`report-preview-${report.number}`} className="mt-3 overflow-hidden rounded border border-ink-200 bg-white">
        <iframe title={`${zh ? '完整测试报告' : 'Full test report'}: ${report.title[lang]}`} src={reader}
          className="h-[65vh] min-h-[400px] w-full border-0" />
      </div>}
    </section>
  );
}

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { LAB_ARCHIVE } from './records';
import { LAB_TEST_REPORTS, testReportFor } from './reports';

it('attaches each report to the matching mathematical topic, preserving original archive records', () => {
  const topics = ['GSM8K', 'IMO', 'IMO2025', '凸优化', '四阶矩', 'NICD', 'Nesterov', '凸体追逐'];
  expect(LAB_TEST_REPORTS).toHaveLength(8);
  expect(new Set(LAB_TEST_REPORTS.map(report => report.archiveId)).size).toBe(8);
  LAB_TEST_REPORTS.forEach((report, index) => {
    expect(report.number).toBe(index + 1);
    const record = LAB_ARCHIVE.find(record => record.id === report.archiveId)!;
    expect(`${record.title.zh} ${record.problem} ${record.result.zh}`).toContain(topics[index]);
    expect(testReportFor(record.id)).toBe(report);
    expect(report.date > record.date).toBe(true);
  });
  expect(testReportFor('lab-01')).toBeUndefined();
});

it('keeps mathematical errors distinct from a failed system or an unsubmitted correct draft', () => {
  expect(testReportFor('lab-02')!.runs.map(run => run.verdict)).toEqual(['correct', 'system-failure']);
  expect(testReportFor('lab-09')!.runs[0].verdict).toBe('partial');
  expect(testReportFor('lab-11')!.runs.filter(run => run.verdict === 'incorrect')).toHaveLength(5);
  expect(testReportFor('lab-11')!.runs.at(-1)!.verdict).toBe('ungraded');
  expect(testReportFor('lab-12')!.runs.filter(run => run.verdict === 'correct')).toHaveLength(2);
  expect(testReportFor('lab-13')!.runs.every(run => run.verdict === 'incorrect')).toBe(true);
  expect(testReportFor('lab-15')!.runs.every(run => run.verdict === 'correct')).toBe(true);
});

it('retains original report bytes and provides both a full reader and an original download', () => {
  const manifest = JSON.parse(fs.readFileSync(path.resolve('public/reports/math-archive/manifest.json'), 'utf8')) as {number: number; asset: string; sha256: string}[];
  for (const report of LAB_TEST_REPORTS) {
    expect(fs.existsSync(path.resolve('public', '.' + report.reader))).toBe(true);
    const original = fs.readFileSync(path.resolve('public', '.' + report.original));
    expect(createHash('sha256').update(original).digest('hex')).toBe(manifest.find(entry => entry.number === report.number)!.sha256);
    if (report.format === 'PDF') expect(original.subarray(0, 5).toString()).toBe('%PDF-');
  }
  const reader = fs.readFileSync('public/reports/math-archive/problem-01.html', 'utf8');
  expect(reader).toContain('<table>');
  expect(reader).toContain('E_RESEARCH_ORIGINAL_TARGET_CHANGED');
  expect(reader).not.toMatch(/href="(?:[A-Za-z]:\/|file:)/);
});

it('uses the reported total tokens without adding reasoning a second time', () => {
  expect(testReportFor('lab-13')!.runs.reduce((sum, run) => sum + (run.tokens ?? 0), 0)).toBe(392757);
  expect(testReportFor('lab-15')!.runs.reduce((sum, run) => sum + (run.tokens ?? 0), 0)).toBe(173263);
});

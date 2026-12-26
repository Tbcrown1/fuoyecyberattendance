import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../public/js/reports.js', import.meta.url), 'utf8');
const { groupForReport, buildPdf, buildDocx } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const record = (matric, course, dayKey) => ({ matric, matricNormalized: matric, course, dayKey, name: 'ADA', time: 'now' });

test('a student appears once per course per day, and separate days are kept', () => {
  const groups = groupForReport([record('M1', 'CSC303', '2026-01-01'), record('M1', 'CSC303', '2026-01-01'),
    record('M1', 'CSC303', '2026-01-02'), record('M1', 'MTH101', '2026-01-01')]);
  assert.deepEqual(groups.map(g => g.rows.length), [1, 1, 1]);
});

test('builds PDF and DOCX files', () => {
  assert.equal(Buffer.from(buildPdf([record('M1', 'CSC303', '2026-01-01')])).subarray(0, 5).toString(), '%PDF-');
  assert.equal(Buffer.from(buildDocx([record('M1', 'CSC303', '2026-01-01')])).subarray(0, 2).toString(), 'PK');
});

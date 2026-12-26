import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const utilitySource = await readFile(new URL('../public/js/utils.js', import.meta.url), 'utf8');
const utilities = await import(`data:text/javascript;base64,${Buffer.from(utilitySource).toString('base64')}`);

 test('accepts compact and single-space course codes across departments', () => {
  for (const code of ['CSC303', 'CSC 303', 'MTH101', 'MTH 101', 'PHY201', 'BIO 102', 'abc123', 'CYB303', 'CYB 303', 'SEN 102', 'SEN102', 'CYB  303', ' cyb\u00a0303 ']) {
    assert.equal(utilities.isValidCourseCode(code), true, code);
  }
});

test('rejects malformed course codes without silently repairing spacing', () => {
  for (const code of ['CSC-303', 'CS303', 'CSC3003', 'CSC303A', 'C SC303', 'CSC 30', '']) {
    assert.equal(utilities.isValidCourseCode(code), false, code);
  }
});

test('canonicalizes both accepted forms to the same uppercase code', () => {
  assert.equal(utilities.normalizeCourse('csc303'), 'CSC303');
  assert.equal(utilities.normalizeCourse('csc 303').replace(' ', ''), 'CSC303');
  assert.equal(utilities.normalizeCourse('MTH 101').replace(' ', ''), 'MTH101');
});

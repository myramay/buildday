// Unit tests for SYN child-ref resolution (pure part) and the cross-case list (list-cases).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isChildRef,
  caseByRefJql,
  listCasesJql,
  pickCaseByRef,
  caseListRow,
  summarizeCaseList,
} from '../src/intake/logic.js';
import { CBC_DEMO_1 } from '../src/intake/scales.js';

test('isChildRef accepts SYN-dddd only (case-insensitive)', () => {
  assert.equal(isChildRef('SYN-0002'), true);
  assert.equal(isChildRef(' syn-0007 '), true);
  assert.equal(isChildRef('CNST-10'), false);
  assert.equal(isChildRef('SYN-12'), false);
  assert.equal(isChildRef('SYN-00021'), false);
  assert.equal(isChildRef(''), false);
  assert.equal(isChildRef(null), false);
});

test('caseByRefJql builds a phrase search scoped to the project and case label', () => {
  assert.equal(
    caseByRefJql('CNST', 'syn-0002'),
    'project = "CNST" AND labels = "constellate-case" AND summary ~ "\\"SYN-0002\\"" ORDER BY created DESC',
  );
  assert.throws(() => caseByRefJql('CNST', 'SYN-2" OR project = X'));
  assert.throws(() => caseByRefJql('cn st', 'SYN-0002'));
});

test('listCasesJql lists cases oldest first', () => {
  assert.equal(listCasesJql('CNST'), 'project = "CNST" AND labels = "constellate-case" ORDER BY created ASC');
  assert.throws(() => listCasesJql('" OR 1=1'));
});

test('pickCaseByRef prefers the exact childRef property, then an exact summary match', () => {
  const issues = [
    { key: 'CNST-30', fields: { summary: 'Evaluation case — SYN-00021 (Synthetic)' }, properties: {} },
    { key: 'CNST-20', fields: { summary: 'Evaluation case — SYN-0002 (Synthetic)' }, properties: {} },
    { key: 'CNST-10', fields: { summary: 'Something else' }, properties: { 'constellate.case': { childRef: 'SYN-0002' } } },
  ];
  assert.equal(pickCaseByRef(issues, 'syn-0002'), 'CNST-10');
  assert.equal(pickCaseByRef(issues.slice(0, 2), 'SYN-0002'), 'CNST-20');
  assert.equal(pickCaseByRef(issues.slice(0, 1), 'SYN-0002'), null);
  assert.equal(pickCaseByRef([], 'SYN-0002'), null);
  assert.equal(pickCaseByRef(issues, 'CNST-10'), null);
});

const ratings = (informant, perDomain) => ({
  scale: 'cbc-demo-1',
  informant,
  items: CBC_DEMO_1.items.map((it) => ({ ...it, value: perDomain[it.domain] })),
});

const ctx = (ref, key, caseData, extra = {}) => ({
  caseKey: key,
  caseStatus: 'To Do',
  caseData: { childRef: ref, ageYears: 9, grade: '4', referralReason: 'Synthetic', ...caseData },
  children: {},
  draft: null,
  review: null,
  brief: null,
  ...extra,
});

test('caseListRow and summarizeCaseList answer cross-case questions', () => {
  const conflict = ctx('SYN-0003', 'CNST-3', {
    parentRatings: ratings('parent', { attention: 1, hyperactivity: 3, mood: 3, social: 1, learning: 1 }),
    teacherRatings: ratings('teacher', { attention: 1, hyperactivity: 1, mood: 1, social: 1, learning: 1 }),
  });
  const noTeacher = ctx('SYN-0002', 'CNST-2', {
    parentRatings: ratings('parent', { attention: 2, hyperactivity: 2, mood: 2, social: 2, learning: 2 }),
  });
  const rows = [caseListRow(noTeacher), caseListRow(conflict, { threshold: 1 })];
  assert.equal(rows[0].forms.teacher, 'missing');
  assert.equal(rows[0].conflictsAvailable, false);
  assert.deepEqual(rows[1].informantConflicts.map((c) => c.domain).length, 2);

  const out = summarizeCaseList(rows, { threshold: 1 });
  assert.equal(out.count, 2);
  assert.deepEqual(out.casesWithConflicts, ['SYN-0003']);
  assert.match(out.message, /Teacher form missing: SYN-0002 \(CNST-2\)/);
  assert.match(out.message, /SYN-0003 \(CNST-3\)/);
  assert.match(out.message, /synthetic/i);
  assert.doesNotMatch(out.message, /diagnos/i);
});

test('summarizeCaseList handles no cases and no conflicts', () => {
  const out = summarizeCaseList([], { threshold: 1 });
  assert.equal(out.count, 0);
  assert.match(out.message, /^0 Constellate cases/);
  assert.match(out.message, /No case has parent–teacher differences/);
});

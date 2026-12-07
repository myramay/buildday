// The review resolver must only trust the issue key Forge signs into the context.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trustedIssueKey } from '../src/review/logic.js';

const ctx = (key) => ({ extension: key ? { issue: { key } } : { type: 'jira:globalPage' } });

test('uses the signed context issue key', () => {
  assert.equal(trustedIssueKey({}, ctx('CNST-12')), 'CNST-12');
  assert.equal(trustedIssueKey({ issueKey: 'CNST-12' }, ctx('CNST-12')), 'CNST-12');
});

test('refuses a payload key without a signed issue context (e.g. the global page)', () => {
  assert.throws(() => trustedIssueKey({ issueKey: 'CNST-12' }, ctx(null)), (e) => e.code === 'NO_ISSUE');
  assert.throws(() => trustedIssueKey({}, undefined), (e) => e.code === 'NO_ISSUE');
});

test('refuses a payload key that differs from the signed context', () => {
  assert.throws(() => trustedIssueKey({ issueKey: 'CNST-99' }, ctx('CNST-12')), (e) => e.code === 'ISSUE_MISMATCH');
});

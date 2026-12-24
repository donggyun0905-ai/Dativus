import test from 'node:test';
import assert from 'node:assert/strict';
import { examLine } from './helperDraft.js';

test('나아졌을 때만 나아졌다고 말한다', () => {
  assert.match(examLine({ questions: 3, kept: 3, base: 0.75, helper: 1 }), /3개로 시험해 3개.*75% → 100%/);
  assert.match(examLine({ questions: 3, kept: 3, base: 1, helper: 1 }), /비슷했어요/);
  assert.equal(examLine(null), '');
});

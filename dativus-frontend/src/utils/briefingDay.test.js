import test from 'node:test';
import assert from 'node:assert/strict';
import { briefingDay } from './briefingDay.js';

test('새벽 5시부터 새 하루', () => {
  assert.equal(briefingDay(new Date(2026, 11, 24, 4, 59)), '2026-12-23');
  assert.equal(briefingDay(new Date(2026, 11, 24, 5, 0)), '2026-12-24');
  assert.equal(briefingDay(new Date(2027, 0, 1, 1, 0)), '2026-12-31');
});

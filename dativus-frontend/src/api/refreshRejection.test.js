import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRefreshRejection } from './refreshRejection.js';

test('400·401 + 우리 서버 오류 본문만 거절', () => {
  const err = { error: '유효하지 않은 Refresh Token입니다.' };
  assert.equal(isRefreshRejection(401, err), true);
  assert.equal(isRefreshRejection(400, err), true);
  for (const code of [403, 404, 408, 429, 500, 502, 503]) {
    assert.equal(isRefreshRejection(code, err), false, String(code));
  }
});

test('형식이 다르거나 본문이 없으면 거절이 아니다', () => {
  assert.equal(isRefreshRejection(401, { message: 'x' }), false);
  assert.equal(isRefreshRejection(401, null), false);
  assert.equal(isRefreshRejection(401, '<html>'), false);
});

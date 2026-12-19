import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addCiteMarks } from './citeMarks.js';

const fence = String.fromCharCode(96, 96, 96);

test('출처가 있는 문장 끝에 번호, 안 맞는 문장에 확인 필요', () => {
  const text = 'Kafka는 LinkedIn이 만들었어요. 기본 보관은 30일이에요.';
  const cites = { sentences: [
    { text: 'Kafka는 LinkedIn이 만들었어요.', cite: [1], verdict: 'ok' },
    { text: '기본 보관은 30일이에요.', cite: [1], verdict: 'check' },
  ] };
  assert.equal(addCiteMarks(text, cites),
    'Kafka는 LinkedIn이 만들었어요. [1](#cite-1) 기본 보관은 30일이에요. [확인 필요](#cite-check)');
});

test('출처 없는 답(none)과 빈 cites는 글을 바꾸지 않는다', () => {
  const text = 'Kafka는 1924년에 나왔어요.';
  assert.equal(addCiteMarks(text, { sentences: [{ text, cite: [], verdict: 'none' }] }), text);
  assert.equal(addCiteMarks(text, null), text);
  assert.equal(addCiteMarks('', { sentences: [] }), '');
});

test('코드 블록과 표 줄 안은 건드리지 않는다', () => {
  const text = `${fence}\nx = 1이에요.\n${fence}\nx = 1이에요.\n| a | b |`;
  const cites = { sentences: [
    { text: 'x = 1이에요.', cite: [2], verdict: 'ok' },
    { text: '| a | b |', cite: [1], verdict: 'ok' },
  ] };
  assert.equal(addCiteMarks(text, cites), `${fence}\nx = 1이에요.\n${fence}\nx = 1이에요. [2](#cite-2)\n| a | b |`);
});

test('같은 문장이 두 번 나오면 차례대로 붙인다', () => {
  const text = '좋아요 3개. 좋아요 3개.';
  const cites = { sentences: [
    { text: '좋아요 3개.', cite: [1], verdict: 'ok' },
    { text: '좋아요 3개.', cite: [2], verdict: 'ok' },
  ] };
  assert.equal(addCiteMarks(text, cites), '좋아요 3개. [1](#cite-1) 좋아요 3개. [2](#cite-2)');
});

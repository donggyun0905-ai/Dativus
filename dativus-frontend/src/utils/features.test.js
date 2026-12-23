import test from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES, featuresFor, placeholderAt, nextSteps } from './features.js';

test('팀 화면에는 개인 기능이 없다', () => {
  assert.ok(featuresFor(true).length === FEATURES.length);
  assert.ok(featuresFor(false).every(f => !f.privateOnly));
});
test('입력창 예시는 돌아가며 나온다', () => {
  assert.match(placeholderAt(0, true), /^예: /);
  assert.notEqual(placeholderAt(0, true), placeholderAt(1, true));
  assert.equal(typeof placeholderAt(999, false), 'string');
});
test('이어서 버튼은 그것만으로 뜻이 통하는 질문', () => {
  const plan = '3단계 계획이에요 (전체 13주).\n| 단계 | 할 일 | 기간 |\n|---|---|---|';
  assert.deepEqual(nextSteps('3개월 영어 공부 계획 짜줘', plan), ['1단계를 더 자세히 알려줘', '6주 영어 공부 계획 짜줘']);
  assert.equal(nextSteps('영어 공부 계획 짜줘', plan).length, 1);
  assert.deepEqual(nextSteps('React랑 Vue 중 뭐가 나아?', '**추천:** Vue. Vue 장점: 학습 곡선이 낮으며 [2].'), ['Vue 단점은 뭐야?']);
  assert.deepEqual(nextSteps('https://a.b/c 요약해줘', '이 글은 이런 내용입니다. '.repeat(4)), ['https://a.b/c 세 줄로 요약해줘']);
  assert.deepEqual(nextSteps('안녕', '안녕하세요!'), []);
  assert.deepEqual(nextSteps('', '긴 답'.repeat(30)), []);
});

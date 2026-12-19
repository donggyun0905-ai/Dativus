import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasTableableContent } from './answerShape.js';

test('한 줄 답에는 표로 보기를 붙이지 않는다', () => {
  assert.equal(hasTableableContent('안녕하세요! 무엇을 도와드릴까요?'), false);
  assert.equal(hasTableableContent('오늘 활동 기록이 없어요.'), false);
  assert.equal(hasTableableContent('오늘은 2026년 12월 19일이에요.'), false);
  assert.equal(hasTableableContent(''), false);
  assert.equal(hasTableableContent(undefined), false);
});

test('표·목록·숫자 여러 줄이면 붙인다', () => {
  assert.equal(hasTableableContent('| 항목 | React | Vue |\n|---|---|---|\n| 학습 | 중 | 쉬움 |'), true);
  assert.equal(hasTableableContent('추천:\n- React\n- Vue\n- Svelte'), true);
  assert.equal(hasTableableContent('1. 설치\n2. 설정\n3. 배포'), true);
  assert.equal(hasTableableContent('간식 120,000원\n음료 45,000원\n과일 30,000원'), true);
});

test('목록 2개뿐인 짧은 답은 붙이지 않는다', () => {
  assert.equal(hasTableableContent('두 가지예요.\n- 하나\n- 둘'), false);
});

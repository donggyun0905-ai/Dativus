import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleFromQuery, withQueryTitle, isGenericTitle } from './canvasTitle.js';

test('비교 질문은 A vs B 제목으로', () => {
  assert.equal(titleFromQuery('React랑 Vue 중 관리자 페이지에 뭐가 나아?'), 'React vs Vue 관리자 페이지');
  assert.equal(titleFromQuery('Kafka와 RabbitMQ 중 실시간 로그 수집에는 뭐가 좋아?'), 'Kafka vs RabbitMQ 실시간 로그 수집');
});

test('부탁 꼬리말과 되묻기 덧붙임을 뗀다', () => {
  assert.equal(titleFromQuery('자체 서버와 클라우드의 비용을 비교해줘'), '자체 서버와 클라우드의 비용');
  assert.equal(titleFromQuery('React랑 Vue 중 관리자 페이지에 뭐가 나아? [추가 정보: 소규모 팀]'), 'React vs Vue 관리자 페이지');
  assert.equal(titleFromQuery('[skip] 이번 달 예산 정리해줘'), '이번 달 예산');
});

test('낱말 끝 글자는 조사로 착각해 떼지 않는다', () => {
  assert.equal(titleFromQuery('React와 Vue의 차이'), 'React와 Vue의 차이');
  assert.equal(titleFromQuery('이번 주 회의'), '이번 주 회의');
});

test('긴 질문은 자르고, 빈 질문은 빈 제목', () => {
  assert.ok(titleFromQuery('가'.repeat(80)).length <= 40);
  assert.equal(titleFromQuery(''), '');
});

test('뭉뚱그린 제목만 바꾼다', () => {
  assert.ok(isGenericTitle('표'));
  const d = withQueryTitle({ title: '표', charts: [{ type: 'table', title: '표' }] }, 'React랑 Vue 중 관리자 페이지에 뭐가 나아?');
  assert.equal(d.title, 'React vs Vue 관리자 페이지');
  assert.equal(d.charts[0].title, 'React vs Vue 관리자 페이지');
  const keep = withQueryTitle({ title: '팀 예산 현황' }, '예산 보여줘');
  assert.equal(keep.title, '팀 예산 현황');
});

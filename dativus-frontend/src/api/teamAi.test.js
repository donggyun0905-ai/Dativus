import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wantsAi } from './teamAi.js';

test('AI를 부르거나 묻는 글에는 답한다', () => {
  for (const t of ['@다티 이번 주 회의록 정리해줘', '@AI 3시 회의 안건 뭐였지', '다티야 요약 좀',
                   'React랑 Vue 중 뭐가 나아?', '이번 스프린트 일정 짜줘', '배포 방법 알려주세요'])
    assert.equal(wantsAi(t), true, t);
});

test('팀원끼리 나누는 말에는 답하지 않는다', () => {
  for (const t of ['3시에 회의해요', '넵 알겠습니다', 'ㅋㅋㅋ', '@민수 자료 올렸어요', '@민수 이거 봤어?',
                   '오늘 배포 끝났습니다.', '[테스트] 팀 방 글', ''])
    assert.equal(wantsAi(t), false, t);
});

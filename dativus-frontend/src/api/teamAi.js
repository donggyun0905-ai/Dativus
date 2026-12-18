// 팀 AI 방에서 이 글에 AI가 답할지 정한다 (순수 함수, 테스트: teamAi.test.js).
// 전에는 팀 AI 방의 모든 글에 AI가 답해서, 팀원끼리 나눈 말("3시에 회의해요")에도
// "자료에 없습니다" 같은 답이 붙었다 (12-17 노트북 시험).
//
// AI가 답하는 경우: @AI·@다티·다티야처럼 부르거나, 묻거나 부탁하는 글.
// 답하지 않는 경우: @팀원 으로 시작하는 글, 맞장구·알림 같은 평서문.

const CALL_AI = /(^|\s)@(ai|다티|dati|데이티)(?=[\s,.!?]|$)|^(ai|다티|dati)\s*(야|아)?[,\s]|다티야/i;
const TO_PERSON = /^\s*@\S+/;
const ASK = /\?\s*$|？\s*$|(해\s*줘|해\s*주세요|해\s*줄래|알려\s*줘|알려\s*주세요|짜\s*줘|만들어\s*줘|정리해|요약해|비교해|추천해|찾아\s*줘|설명해|번역해|써\s*줘|고쳐\s*줘|뭐야|뭔가요|뭐예요|무엇|어떻게|왜\s|왜$|어때|할까|될까|인가요|나요|ㄹ까요|을까요|할까요)\s*[.!~]*\s*$/;

export function wantsAi(text) {
  const t = (text || '').trim();
  if (!t) return false;
  if (CALL_AI.test(t)) return true;      // AI를 부르면 늘 답한다
  if (TO_PERSON.test(t)) return false;   // 팀원을 부른 글
  return ASK.test(t);
}

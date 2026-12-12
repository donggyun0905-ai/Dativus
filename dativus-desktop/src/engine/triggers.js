// Dati 반응 목록.
// id      : 엔진이 내보내는 반응 이름
// tone    : default | sad | yandere (캐릭터 표정/이미지 선택에 사용)
// voice   : public/voices/ 아래 파일 이름 (사용자가 받은 음성 파일 이름 그대로)
// text    : 음성이 없을 때 말풍선에 띄울 임시 대사
// phase   : 몇 단계에서 쓰는지. P1 = 지금 구현, 나머지는 자리만 잡아둠
// cooldownSec : 같은 반응이 다시 나오기까지 최소 간격
export const TRIGGERS = {
  // ── P1: 시간 / 부재 ─────────────────────────────────────
  first_greeting: {
    tone: 'default', phase: 1, cooldownSec: 0,
    voice: 'Dativus_Dati_첫인사.mp3',
    text: '안녕! 나는 Dati야.',
  },
  next_day_greeting: {
    tone: 'default', phase: 1, cooldownSec: 3600,
    voice: 'Dativus_Dati_하루 지나고 인사.mp3',
    text: '오늘도 왔구나!',
  },
  back_after_30m: {
    tone: 'default', phase: 1, cooldownSec: 1800,
    voice: 'Dativus_Dati_유저가 30분간 어디 다녀 왔을때.mp3',
    text: '어디 다녀왔어?',
  },
  absent_over_1h: {
    tone: 'yandere', phase: 1, cooldownSec: 3600,
    voice: 'Dativus_Dati(얀데레)_유저가1시간이상 안올때.mp3',
    text: '...한 시간이나 어디 있었어?',
  },
  long_work: {
    tone: 'default', phase: 1, cooldownSec: 2700,
    voice: 'Dativus_Dati_작업 도중 유저가 너무 오래 작업시 랜덤 확률로.mp3',
    text: '좀 쉬었다 하자.',
  },
  day_end: {
    tone: 'default', phase: 1, cooldownSec: 60,
    voice: 'Dativus_Dati_하루가 끝나가거나 ai를 닫으려고 할때.mp3',
    text: '오늘도 수고했어.',
  },
  // ── P1: 캐릭터 조작 ──────────────────────────────────────
  thrown_hard: {
    tone: 'sad', phase: 1, cooldownSec: 5,
    voice: 'Dativus_Dati(슬픈)_사용자가 캐릭터를 너무 쌔게 던질때.mp3',
    text: '아야... 너무 세게 던졌어.',
  },
  pat_100: {
    tone: 'yandere', phase: 1, cooldownSec: 0,
    voice: 'Dativus_Dati(얀데레)_캐릭터 머리를 100번 쓰다듬을 시.mp3',
    text: '계속 쓰다듬어 줘...',
  },
  // ── P1: 시스템 ───────────────────────────────────────────
  internal_error: {
    tone: 'sad', phase: 1, cooldownSec: 600,
    voice: 'Dativus_Dati(슬픈)_내부 소스코드 오류나 에러가 떳을때.mp3',
    text: '앗, 내 안에서 에러가 났어...',
  },

  // ── P2: 답변 결과 (자리만) ───────────────────────────────
  answer_info: { tone: 'default', phase: 2, cooldownSec: 30, voice: 'Dativus_Dati_물어본 정보에 대해 답변할때.mp3', text: '찾아왔어!' },
  answer_positive: { tone: 'default', phase: 2, cooldownSec: 30, voice: 'Dativus_Dati_물어본 질문에 답변이 긍정적일때.mp3', text: '응, 맞아!' },
  user_correct: { tone: 'default', phase: 2, cooldownSec: 30, voice: 'Dativus_Dati_맞췄을때.mp3', text: '정답!' },
  user_wrong: { tone: 'default', phase: 2, cooldownSec: 30, voice: 'Dativus_Dati_틀렸을때.mp3', text: '음, 그건 아닌 것 같아.' },
  idea_ok: { tone: 'default', phase: 2, cooldownSec: 30, voice: 'Dativus_Dati_아이디어가 나쁘지 않을때.mp3', text: '나쁘지 않은데?' },
  suggest_better: { tone: 'default', phase: 2, cooldownSec: 30, voice: 'Dativus_Dati_더 좋은 방안을 추천해줄때.mp3', text: '이렇게 해보면 어때?' },
  task_done: { tone: 'default', phase: 2, cooldownSec: 30, voice: 'Dativus_Dati_작업이 끝났을 때.mp3', text: '다 끝났어!' },
  user_tired: { tone: 'sad', phase: 2, cooldownSec: 600, voice: 'Dativus_Dati(슬픈)_사용자가 오늘 너무 힘들다 했을 때.mp3', text: '오늘 많이 힘들었구나.' },
  // 음성 없음: 다음 말로 보아 직전 답이 빗나갔을 때 (말풍선만)
  answer_missed: { tone: 'sad', phase: 2, cooldownSec: 60, voice: null, text: '앗, 내가 잘못 알아들었나 봐... 다시 해볼게.' },
  insulted: { tone: 'yandere', phase: 2, cooldownSec: 300, voice: 'Dativus_Dati(얀데레)_욕들었을때.mp3', text: '...방금 뭐라고 했어?' },
  // ── P3/P4: 화면 (자리만) ─────────────────────────────────
  slacking_on_screen: { tone: 'yandere', phase: 3, cooldownSec: 1800, voice: 'Dativus_Dati(얀데레)_작업이 아닌 유튜브나 게임을 하고 있는게 보일 때.mp3', text: '지금 일 안 하고 뭐 봐?' },
  toxic_on_screen: { tone: 'sad', phase: 4, cooldownSec: 1800, voice: 'Dativus_Dati(슬픔)_화면에 나쁜 욕이나 혐오라고 판단되는 글이 있을 때 또는 사용자가 슬픈글을 쓸때.mp3', text: '그런 글은 마음이 아파...' },
}

// 다른 반응이 재생 중일 때 끼어들 수 있는 우선순위 (높을수록 먼저)
export const PRIORITY = {
  internal_error: 5,
  thrown_hard: 4,
  pat_100: 4,
  day_end: 3,
  first_greeting: 3,
  next_day_greeting: 2,
  absent_over_1h: 2,
  back_after_30m: 2,
  long_work: 1,
}

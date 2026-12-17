// 고를 수 있는 캐릭터와, Dati 창(260x420) 안에서의 자리. 설정의 "캐릭터"에서 바꾼다. 처음 값은 까마귀.
// box: 그림 자리 (왼쪽 left, 바닥에 붙음), head: 말풍선 꼬리가 닿는 정수리, pen: 깃펜 창 자리, pat: 머리로 칠 위쪽 비율
// moods: 슬픔·얀데레 표정과 대사가 있는지
export const LOOKS = {
  crow: { name: '까마귀', box: { w: 234, h: 270, left: 10 }, head: { x: 136, y: 158 }, pen: { x: 156, y: 166 }, pat: 0.45, moods: false },
  dati: { name: '다티', box: { w: 180, h: 320, left: 14 }, head: { x: 104, y: 100 }, pen: { x: 144, y: 115 }, pat: 0.3, moods: true },
}
export const CROW_PARTS = ['wing', 'body', 'head', 'jaw', 'beak', 'blink', 'happy']
export const crowPath = (part) => `character/crow/${part}.webp`

// ── 까마귀 움직임 (순수 함수). t는 초, 각도는 도, y는 원본 그림 픽셀 ──
const ease = (x) => x * x * (3 - 2 * x)
const WAVE_EVERY = 11, WAVE_SEC = 2.2

/** pose: default | held | petted. kick: 끌 때 흔들림. jaw 1이 원래 그림의 벌린 부리 */
export function crowPose(t, { pose = 'default', talking = false, kick = 0 } = {}) {
  const breath = Math.sin(t * 1.7)
  const m = {
    breath: breath * 0.012, headY: -breath * 2.2, headTurn: Math.sin(t * 0.73) * 1.3 + Math.sin(t * 0.31) * 0.8,
    wing: Math.sin(t * 1.15) * 3, jaw: 1, squash: 1, tilt: kick, eyes: 'open',
  }
  if (talking) {
    m.jaw = 0.35 + 0.65 * Math.abs(Math.sin(t * 8.3) * Math.cos(t * 2.9 + 0.6))
    m.headY += Math.sin(t * 8.3) * 1.2
    m.wing += Math.sin(t * 3.1) * 5
  }
  if (pose === 'petted') return { ...m, eyes: 'happy', squash: 0.965, headY: m.headY + 5, headTurn: Math.sin(t * 7) * 2.6, wing: Math.sin(t * 9) * 8 }
  if (pose === 'held') return { ...m, wing: 10 + Math.sin(t * 26) * 13, headTurn: m.headTurn * 1.6, jaw: 1 }
  // 가끔 손 흔들기
  const w = t % WAVE_EVERY
  if (w < WAVE_SEC) m.wing += Math.sin(w * 8.6) * 15 * ease(Math.min(1, w * 3, (WAVE_SEC - w) * 3))
  return m
}

// 설정 값. Dati 창(App.jsx)이 주인이고, 설정창(Settings.jsx)은 보여 주고 바꿔 달라고 말하기만 한다.
// 값은 이 PC(localStorage)에 하나씩 둔다 (muted, yandere, voice는 예전 버전과 같은 이름).

const pick = (...list) => (v) => list.includes(v)
const bool = (v) => typeof v === 'boolean'
const hour = (v) => Number.isInteger(v) && v >= 0 && v <= 23

/** 이름: [처음 값, 맞는 값인지] */
const SPEC = {
  look: ['dati', pick('dati', 'crow')], onTop: [true, bool], size: [1, pick(0.8, 1, 1.25)],
  muted: [false, bool], volume: [100, (v) => Number.isInteger(v) && v >= 0 && v <= 100], voice: [true, bool], yandere: [true, bool],
  sayBriefing: [true, bool], sayWeekly: [true, bool], sayMemo: [true, bool], sayPc: [true, bool], saySlack: [true, bool], sayRest: [true, bool],
  quiet: [false, bool], quietFrom: [23, hour], quietTo: [8, hour],
  focusMin: [50, pick(25, 50, 90)], breakMin: [10, pick(5, 10, 15)], sites: [4, pick(3, 4, 5)], keepSites: [2, pick(1, 2, 3)],
  record: [true, bool], send: [true, bool], localOnly: [false, bool],
}
export const DEFAULTS = Object.fromEntries(Object.entries(SPEC).map(([k, [d]]) => [k, d]))
export const valid = (k, v) => Object.hasOwn(SPEC, k) && SPEC[k][1](v)

export function loadSettings(store) {
  return Object.fromEntries(Object.keys(SPEC).map((k) => { const v = store.get(k); return [k, valid(k, v) ? v : DEFAULTS[k]] }))
}

/** 조용한 시간인지 (자정을 넘겨도 된다: 23시~8시). 시작과 끝이 같으면 하루 종일 */
export function isQuiet(s, t = Date.now()) {
  if (!s.quiet) return false
  const h = new Date(t).getHours()
  if (s.quietFrom === s.quietTo) return true
  return s.quietFrom < s.quietTo ? h >= s.quietFrom && h < s.quietTo : h >= s.quietFrom || h < s.quietTo
}

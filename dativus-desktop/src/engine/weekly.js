// 주간 회고: 이 PC에 있는 7일 기록만으로 만든다.
import { searchTimeline } from './timeline.js'

const DAY = 86_400_000
const YOIL = '일월화수목금토'
export const fmt = (sec) => {
  const m = Math.round(sec / 60)
  return m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}` : `${m}분`
}
const isWork = (c) => c === 'work' || c === 'ai_chat'

export function weekly(segments, t = Date.now()) {
  const from = t - 7 * DAY
  const cat = {}
  const byTitle = new Map()      // 같은 제목은 탭이 달라도 한 가지 일로 본다
  for (const g of searchTimeline(segments, { from, to: t, longest: true })) {
    const c = g.category || 'other'
    cat[c] = (cat[c] ?? 0) + g.seconds
    if (isWork(c)) byTitle.set(g.title || g.app, (byTitle.get(g.title || g.app) ?? 0) + g.seconds)
  }
  const days = {}
  for (const s of segments) {
    if (s.end < from || !isWork(s.category)) continue
    const d = new Date(s.start)
    const k = `${d.getMonth() + 1}/${d.getDate()}(${YOIL[d.getDay()]})`
    days[k] = (days[k] ?? 0) + (s.end - Math.max(s.start, from)) / 1000
  }
  const top = [...byTitle].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([title, seconds]) => ({ title, seconds }))
  const best = Object.entries(days).sort((a, b) => b[1] - a[1])[0]
  return {
    work: (cat.work ?? 0) + (cat.ai_chat ?? 0), rest: (cat.video ?? 0) + (cat.game ?? 0), other: cat.other ?? 0,
    top, bestDay: best ? { day: best[0], seconds: best[1] } : null,
  }
}

export function weeklyText(segments, t = Date.now()) {
  const w = weekly(segments, t)
  if (w.work + w.rest + w.other < 600) return '지난 7일 기록이 아직 거의 없어.'
  const lines = [`작업 ${fmt(w.work)}, 영상·게임 ${fmt(w.rest)}, 기타 ${fmt(w.other)}`]
  if (w.top[0]) lines.push(`제일 오래 붙잡은 일: ${w.top[0].title.slice(0, 40)} (${fmt(w.top[0].seconds)})`)
  if (w.top[1]) lines.push(`그다음: ${w.top.slice(1).map((x) => `${x.title.slice(0, 24)} (${fmt(x.seconds)})`).join(', ')}`)
  if (w.bestDay) lines.push(`제일 많이 한 날: ${w.bestDay.day} ${fmt(w.bestDay.seconds)}`)
  return lines.join('\n')
}

/** 금요일 저녁 6시 이후 한 번 */
export function weeklyDue(store, t = Date.now()) {
  const d = new Date(t)
  if (d.getDay() !== 5 || d.getHours() < 18) return false
  const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
  if (store.get('weeklySaid') === key) return false
  store.set('weeklySaid', key)
  return true
}

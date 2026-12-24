// 아침 브리핑: 하루에 처음 자리에 앉으면 한 번. 이 PC의 기록과 메모만으로 만든다 (서버 없이 된다).
import { dayStart, resumeItems } from './resume.js'
import { fmt, weekly } from './weekly.js'
import { isOwn } from './timeline.js'
import { memoLabel } from './memo.js'

const DAY = 86_400_000
const YOIL = '일월화수목금토'
/** 오늘 울릴 알림은 날짜를 빼고 시각만 */
export const todoLabel = (m) => (m.at ? memoLabel(m).replace(/^\d+\/\d+ /, '') : memoLabel(m))
const short = (s, n = 36) => (s.length > n ? s.slice(0, n) + '…' : s)

/**
 * @returns {{ title:string, last:string, todos:any[], later:number, next:object|null, suggestion:string } | null}
 *   next: 이어서 열 것 (resumeItems의 한 줄). 보여 줄 것이 하나도 없으면 null
 */
export function briefing(segments, memos, t = Date.now(), researched = []) {
  const today = dayStart(t)
  const past = segments.filter((s) => !isOwn(s) && s.end < today)
  let last = ''
  let dayName = '지난번에'
  if (past.length) {
    const from = dayStart(Math.max(...past.map((s) => s.end)))
    const d = new Date(from)
    dayName = today - from <= DAY * 1.1 ? '어제' : `${d.getMonth() + 1}/${d.getDate()}(${YOIL[d.getDay()]})`
    const w = weekly(past.filter((s) => s.end >= from), from + DAY)
    const parts = [w.work >= 60 && `작업 ${fmt(w.work)}`, w.rest >= 60 && `영상·게임 ${fmt(w.rest)}`].filter(Boolean)
    if (parts.length) last = `${dayName}: ${parts.join(', ')}`
    if (w.top[0]?.seconds >= 60) last += `${last ? '\n' : `${dayName}: `}제일 오래 한 일은 ${short(w.top[0].title)} (${fmt(w.top[0].seconds)})`
    const r = researched.filter((x) => x.at >= from && x.at < today).map((x) => x.topic)
    if (r.length) last += `${last ? '\n' : ''}조사한 것: ${r.slice(0, 3).join(', ')}`
  }

  // 오늘 울릴 알림(이른 것 먼저) 다음에 시각 없는 메모(최근 것 먼저)
  const timed = memos.filter((m) => m.at && m.at < today + DAY).sort((a, b) => a.at - b.at)
  const plain = memos.filter((m) => !m.at && !(m.due >= today + DAY)).reverse()     // 웹에서 날짜만 적은 것은 그날부터
  const todos = [...timed, ...plain].slice(0, 5)
  const later = timed.length + plain.length - todos.length

  const items = resumeItems(segments, t)
  const work = items.filter((i) => i.category === 'work' || i.category === 'ai_chat')
  const next = [...(work.length ? work : items)].sort((a, b) => b.seconds - a.seconds)[0] ?? null
  if (!last && !todos.length && !next) return null

  const soon = timed.find((m) => m.at >= t && m.at - t <= 60 * 60_000)
  const suggestion = soon ? `${todoLabel(soon)} 먼저 챙기자.`
    : next ? `${dayName} 하던 ${short(next.title || next.app, 28)}부터 어때?`
      : plain[0] ? `${short(memoLabel(plain[0]), 28)}부터 어때?` : ''
  const h = new Date(t).getHours()
  return { title: h >= 5 && h < 11 ? '좋은 아침!' : '오늘도 왔네!', last, todos, later, next, suggestion }
}

// 이어하기: 마지막으로 일하던 날의 창·탭을 고른다. 주소와 프로그램 경로는 이 PC 기록에만 있다.
import { BROWSERS, appKey } from './activity.js'
import { isOwn } from './timeline.js'

const HOUR = 3_600_000
const SKIP_APPS = ['explorer', 'searchhost', 'shellexperiencehost', 'startmenuexperiencehost', 'lockapp',
  'applicationframehost', 'systemsettings', 'textinputhost', 'taskmgr']

/** 하루의 경계는 새벽 5시 */
export function dayStart(t) {
  const d = new Date(t - 5 * HOUR)
  d.setHours(5, 0, 0, 0)
  return d.getTime()
}

/** 다시 열 수 있는 것인지: 탭은 주소, 프로그램은 실행 파일 경로 (스토어 앱은 경로로 못 연다) */
export function canReopen(s) {
  if (s.url) return true
  const app = appKey(s.app)
  if (s.tab || BROWSERS.includes(app) || SKIP_APPS.includes(app)) return false
  return /^[a-z]:\\.+\.exe$/i.test(s.path || '') && !/\\windowsapps\\/i.test(s.path)
}

/** 그날 마지막 3시간에 보던 것, 최근 것 먼저. 게임·영상은 뺀다 */
export function resumeItems(segments, t = Date.now(), { max = 5, minSec = 120 } = {}) {
  const today = dayStart(t)
  const past = segments.filter((s) => !isOwn(s) && s.end < today && s.category !== 'game' && s.category !== 'video')
  if (!past.length) return []
  const last = Math.max(...past.map((s) => s.end))
  const from = Math.max(dayStart(last), last - 3 * HOUR)
  const groups = new Map()
  for (const s of past) {
    if (s.end < from || !canReopen(s)) continue
    const key = s.url ? s.url.replace(/#.*$/, '') : s.path.toLowerCase()
    const g = groups.get(key) ?? { key, seconds: 0, end: 0 }
    g.seconds += (s.end - s.start) / 1000
    if (s.end >= g.end) {
      Object.assign(g, { title: s.title, url: s.url || '', path: s.path || '', app: s.app, host: s.host, tab: s.tab, category: s.category, end: s.end })
    }
    groups.set(key, g)
  }
  return [...groups.values()].filter((g) => g.seconds >= minSec).sort((a, b) => b.end - a.end).slice(0, max)
}

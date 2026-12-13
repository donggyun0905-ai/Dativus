// P3: 지금 맨 앞 창의 앱 이름/제목만 보고 무슨 활동인지 분류한다. 스크린샷은 찍지 않는다.
// 여기서 저장하는 것은 "카테고리별 오늘 몇 초" 뿐이다. (창·탭 제목 기록은 timeline.js, PC에 7일)

export const CATEGORIES = ['work', 'ai_chat', 'video', 'game', 'other']
export const LABELS = { work: '작업', ai_chat: 'AI 대화', video: '영상', game: '게임', other: '기타' }

const lower = (s) => (s || '').toLowerCase()
const has = (s, words) => words.some((w) => s.includes(w))

// 브라우저 탭 제목에 들어가는 사이트 이름
const AI_SITES = ['chatgpt', 'gemini', 'claude', 'perplexity', 'copilot', 'wrtn', '뤼튼']
const VIDEO_SITES = ['youtube', '유튜브', 'netflix', '넷플릭스', 'twitch', '치지직', 'chzzk', 'afreecatv', 'soop', 'tving', '티빙', 'wavve', '웨이브', 'disney+', 'laftel', '라프텔']
const GAME_SITES = ['poki', 'roblox', '게임']

// 실행 파일 이름 (소문자, 확장자 없이)
export const BROWSERS = ['chrome', 'msedge', 'firefox', 'whale', 'brave', 'opera', 'arc', 'vivaldi']
const WORK_APPS = ['code', 'cursor', 'idea64', 'idea', 'pycharm64', 'pycharm', 'webstorm64', 'devenv', 'windowsterminal', 'powershell', 'pwsh', 'cmd',
  'datagrip64', 'docker desktop', 'postman', 'notion', 'obsidian', 'excel', 'winword', 'powerpnt', 'hwp', 'figma', 'slack', 'github desktop', 'sublime_text', 'notepad++']
const AI_APPS = ['chatgpt', 'claude', 'gemini']
const VIDEO_APPS = ['vlc', 'potplayermini64', 'potplayer', 'netflix', 'mpc-hc64']
const GAME_APPS = ['leagueclient', 'league of legends', 'valorant', 'valorant-win64-shipping', 'overwatch', 'maplestory', 'lostark', 'fc online', 'minecraft', 'javaw',
  'genshinimpact', 'starrail', 'zenlesszonezero', 'eldenring', 'cs2', 'dota2', 'pubg', 'tslgame', 'battle.net', 'steam', 'epicgameslauncher']

export function appKey(app) {
  return lower(app).replace(/\.exe$/, '').trim()
}

/** @param {{app:string,title:string,path?:string}|null} w */
export function classify(w) {
  if (!w) return 'other'
  const app = appKey(w.app)
  const title = lower(w.title)
  const path = lower(w.path).replace(/\//g, '\\')

  if (BROWSERS.includes(app)) {
    if (has(title, AI_SITES)) return 'ai_chat'
    if (has(title, VIDEO_SITES)) return 'video'
    if (has(title, GAME_SITES)) return 'game'
    if (has(title, ['github', 'stack overflow', 'localhost', 'docs', 'velog', 'tistory', 'notion', 'jira', 'figma'])) return 'work'
    return 'other'
  }
  if (AI_APPS.includes(app)) return 'ai_chat'
  if (VIDEO_APPS.includes(app)) return 'video'
  if (path.includes('\\steamapps\\common\\') || GAME_APPS.includes(app)) return 'game'
  if (WORK_APPS.includes(app)) return 'work'
  return 'other'
}

/**
 * 오늘 카테고리별 누적 시간과, 지금 카테고리가 몇 초째 이어지는지 추적한다.
 * @param {{get(k:string):any,set(k:string,v:any):void}} store
 */
export function createActivityTracker({ store, now = Date.now, dayKey }) {
  let current = null
  let since = 0
  let lastTick = null

  function tick(category, { away = false } = {}) {
    const t = now()
    const day = dayKey(t)
    const key = `activity:${day}`
    const totals = store.get(key) ?? {}
    if (lastTick != null && current && !away) {
      const dt = Math.min((t - lastTick) / 1000, 60)   // 잠자기/중단 후 큰 간격은 버린다
      totals[current] = Math.round((totals[current] ?? 0) + dt)
      store.set(key, totals)
    }
    lastTick = t
    if (away) { current = null; return { category: null, streakSec: 0 } }
    if (category !== current) { current = category; since = t }
    return { category, streakSec: (t - since) / 1000 }
  }

  function today() { return store.get(`activity:${dayKey(now())}`) ?? {} }

  return { tick, today }
}

export function summarize(totals) {
  const parts = CATEGORIES
    .filter((c) => (totals[c] ?? 0) >= 60)
    .sort((a, b) => totals[b] - totals[a])
    .map((c) => {
      const m = Math.round(totals[c] / 60)
      return `${LABELS[c]} ${m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`}`
    })
  return parts.length ? `오늘은 ${parts.join(', ')}` : '오늘은 아직 기록이 없어'
}

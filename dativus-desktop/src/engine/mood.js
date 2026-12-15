// 기분(0~100)과 성장(같이 보낸 시간). 이 PC에만 저장한다.
const HOUR = 3_600_000
const DAILY_MAX = 30      // 하루에 올릴 수 있는 만큼 (계속 쓰다듬어 한 번에 채우지 못하게)
const GAIN = { pat: 1, chat: 2, focus_done: 6, memo_done: 2 }
const LOSS = { thrown: 4, focus_warn: 2 }

export function createMood({ store, now = Date.now }) {
  const read = () => {
    const m = store.get('mood') ?? { score: 50, at: now(), day: '', gained: 0 }
    // 하루 넘게 안 놀아 주면 그다음부터 하루에 10씩 내려간다
    const days = (now() - m.at) / (24 * HOUR)
    return days > 1 ? { ...m, score: Math.max(0, m.score - 10 * (days - 1)) } : { ...m }
  }
  const score = () => Math.round(read().score)
  const level = () => { const s = score(); return s >= 70 ? 'happy' : s <= 25 ? 'sad' : 'normal' }
  function event(type) {
    const m = read()
    const day = new Date(now()).toDateString()
    if (m.day !== day) { m.day = day; m.gained = 0 }
    if (GAIN[type]) {
      const g = Math.min(GAIN[type], DAILY_MAX - m.gained)
      m.score = Math.min(100, m.score + g)
      m.gained += g
    }
    if (LOSS[type]) m.score = Math.max(0, m.score - LOSS[type])
    store.set('mood', { ...m, at: now() })
    return level()
  }
  return { event, score, level }
}

// 같이 보낸 시간에 따라 열리는 대사. 옷은 그림이 생기면 여기에 붙인다
export const LEVELS = [
  { hours: 0, name: '처음 만난 사이', lines: ['응? 왜 불렀어?', '여기 있어.'] },
  { hours: 5, name: '아는 사이', lines: ['이제 네가 일하는 시간이 조금 보여.', '오늘은 뭐부터 할 거야?'] },
  { hours: 20, name: '친한 사이', lines: ['네가 켜면 나도 하루가 시작돼.', '막히면 나한테 말해. 같이 찾아볼게.'] },
  { hours: 60, name: '짝꿍', lines: ['이만큼 같이 했으면 우리 팀이지?', '열심히 하는 거 나는 다 봤어.'] },
  { hours: 150, name: '오래된 짝꿍', lines: ['처음 켰던 날 기억나? 나는 기억해.', '끝까지 같이 가자.'] },
  { hours: 300, name: '없으면 안 되는 사이', lines: ['네가 없는 화면은 조용해서 싫어.', '앞으로도 여기 있을게.'] },
]
const levelOf = (sec) => LEVELS.reduce((a, l, i) => (sec >= l.hours * 3600 ? i : a), 0)

export function createGrowth({ store, now = Date.now }) {
  const get = () => {
    const saved = store.get('growth')
    if (saved) return saved
    // 예전 기록(날짜별 활동 초, activity.js)이 있으면 그만큼 인정한다
    let sec = 0
    for (let i = 0; i < 90; i++) {
      const d = new Date(now() - i * 24 * HOUR)
      const k = `activity:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      sec += Object.values(store.get(k) ?? {}).reduce((a, b) => a + b, 0)
    }
    store.set('growth', { sec })
    return { sec }
  }
  /** 자리에 있을 때만 부른다. 새 단계가 열리면 그 단계, 아니면 null */
  function tick(sec) {
    const before = get().sec
    const after = before + Math.min(60, Math.max(0, sec))
    store.set('growth', { sec: after })
    return levelOf(after) > levelOf(before) ? LEVELS[levelOf(after)] : null
  }
  const info = () => {
    const { sec } = get()
    const i = levelOf(sec)
    return { hours: Math.floor(sec / 3600), name: LEVELS[i].name, next: LEVELS[i + 1] ?? null }
  }
  const lines = () => LEVELS.slice(0, levelOf(get().sec) + 1).flatMap((l) => l.lines)
  return { tick, info, lines }
}

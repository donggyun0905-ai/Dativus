// 할 일 메모(창과 함께 저장) + 시각 알림. 이 PC(localStorage)에 두고, 글과 시각만 웹 할 일과 맞춘다 (todosync.js).
// sid: 서버 번호. due: 시각 없이 날짜만 있는 것(웹에서 적음). repeat: day | weekday | week
const MIN = 60_000
const KEEP = 100

const norm = (s) => (s || '').toLowerCase().replace(/^\(\d+\)\s*/, '').replace(/^[●•*]\s*/, '').replace(/\s+/g, ' ').trim()
const page = (u) => (u || '').replace(/#.*$/, '').replace(/\/$/, '')

/** 메모를 남긴 그 창인지: 탭은 주소, 창은 앱 + 제목 */
export function sameWindow(memo, w) {
  if (!memo?.win || !w) return false
  if (memo.win.url || w.url) return !!memo.win.url && page(memo.win.url) === page(w.url)
  return norm(memo.win.app) === norm(w.app) && !!norm(memo.win.title) && norm(memo.win.title) === norm(w.title)
}

export function createMemos({ store, now = Date.now, againMin = 60 }) {
  const all = () => store.get('memos') ?? []
  const save = (l) => store.set('memos', l.slice(-KEEP * 3))
  let seq = 0
  const newId = () => `${now()}-${++seq}`
  let wasOn = new Set()      // 지금 보고 있는 창의 메모 (떠났다 돌아올 때만 알린다)

  /** win = { app, title, url, path } 또는 null */
  function add(text, win) {
    const m = { id: newId(), text: text || '', win: win || null, created: now(), reminded: 0 }
    save([...all(), m])
    if (win) wasOn.add(m.id)   // 적은 순간은 그 창을 보고 있으니 바로 다시 알리지 않는다
    return m
  }
  /** 회의·마감은 10분 전에도 알린다 */
  const earlyOf = (text, at) => (at && at - now() > 15 * MIN && /회의|미팅|마감|수업|면접|약속/.test(text) ? at - 10 * MIN : null)
  function remind(text, at) {
    const early = earlyOf(text, at)
    const m = { id: newId(), text, win: null, at, created: now(), early }
    save([...all(), m])
    return m
  }
  const remove = (id) => save(all().filter((m) => m.id !== id))

  /** 5초마다 맨 앞 창을 알려 준다. 알릴 메모 또는 null */
  function onWindow(w) {
    const hits = all().filter((m) => sameWindow(m, w))
    const fresh = hits.find((m) => !wasOn.has(m.id) && now() - m.reminded >= againMin * MIN)
    wasOn = new Set(hits.map((m) => m.id))
    if (!fresh) return null
    save(all().map((m) => (m.id === fresh.id ? { ...m, reminded: now() } : m)))
    return fresh
  }

  /** 시각이 된 알림 { memo, early, late } 또는 null. 제시간 알림은 한 번 울리면 지운다. 웹과 맞춘 것은 끝낼 때까지 목록에 남는다 */
  function due() {
    const t = now()
    for (const m of all()) {
      if (!m.at || m.rang === m.at) continue
      if (t >= m.at) {
        if (m.sid) save(all().map((x) => (x.id === m.id ? { ...x, rang: m.at, early: null } : x)))
        else remove(m.id)
        return { memo: m, early: false, late: t - m.at > 5 * MIN }
      }
      if (m.early && t >= m.early) {
        save(all().map((x) => (x.id === m.id ? { ...x, early: null } : x)))
        return { memo: m, early: true, late: false }
      }
    }
    return null
  }
  // ── 웹 할 일과 맞추기 (todosync.js) ──
  /** 서버 번호를 적는다. 그사이 지워졌으면 false */
  function link(id, sid) {
    if (!all().some((m) => m.id === id)) return false
    save(all().map((m) => (m.id === id ? { ...m, sid } : m)))
    return true
  }
  /** 서버 목록대로: 없어진 것은 빼고, 새것은 넣고, 바뀐 시각은 고친다. 창·울림 표시는 이 PC 것을 지킨다 */
  function adopt(items) {
    const mine = new Map(all().filter((m) => m.sid).map((m) => [m.sid, m]))
    const local = all().filter((m) => !m.sid)
    const synced = items.map((i) => {
      const m = mine.get(i.id)
      const at = i.timed ? i.at : null
      const base = { text: i.text, at, due: i.timed ? null : i.at, repeat: i.repeat || '', ...(i.rang && at ? { rang: at } : {}) }   // 웹이 이미 울린 것은 또 울리지 않는다
      if (m) return { ...m, ...base, early: m.at === at ? m.early : earlyOf(i.text, at) }
      return { id: newId(), win: null, created: now(), reminded: 0, sid: i.id, early: earlyOf(i.text, at), ...base }
    })
    const byAge = [...local, ...synced].sort((a, b) => a.created - b.created)
    // 이 PC에만 있는 것은 줄 수를 넘겨도 버리지 않는다
    store.set('memos', byAge.length > KEEP * 3 ? [...local, ...synced.slice(-KEEP * 2)] : byAge)
  }
  const dropSynced = () => save(all().filter((m) => !m.sid))
  return { all, add, remind, remove, onWindow, due, link, adopt, dropSynced }
}

export function timeLabel(at) {
  const d = new Date(at)
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}

const EVERY = { day: '매일', weekday: '평일', week: '매주' }
export function memoLabel(m) {
  if (m.at) return `${EVERY[m.repeat] ? `${EVERY[m.repeat]} ` : ''}${timeLabel(m.at)} ${m.text}`
  if (m.due) return `${timeLabel(m.due).split(' ')[0]}까지 ${m.text}`
  return m.text || m.win?.title || '메모'
}

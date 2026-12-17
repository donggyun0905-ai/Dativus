// 할 일 메모(창과 함께 저장) + 시각 알림. 이 PC(localStorage)에만 있다.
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
  const save = (l) => store.set('memos', l.slice(-KEEP))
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
  function remind(text, at) {
    const early = at - now() > 15 * MIN && /회의|미팅|마감|수업|면접|약속/.test(text) ? at - 10 * MIN : null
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

  /** 시각이 된 알림 { memo, early, late } 또는 null. 제시간 알림은 한 번 울리면 지운다 */
  function due() {
    const t = now()
    for (const m of all()) {
      if (!m.at) continue
      if (t >= m.at) { remove(m.id); return { memo: m, early: false, late: t - m.at > 5 * MIN } }
      if (m.early && t >= m.early) {
        save(all().map((x) => (x.id === m.id ? { ...x, early: null } : x)))
        return { memo: m, early: true, late: false }
      }
    }
    return null
  }
  return { all, add, remind, remove, onWindow, due }
}

export function timeLabel(at) {
  const d = new Date(at)
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function memoLabel(m) {
  if (m.at) return `${timeLabel(m.at)} ${m.text}`
  return m.text || m.win?.title || '메모'
}

// 창 찾기 2: 맨 앞 창·탭을 "어디서 몇 시부터 몇 시까지"로 쌓아 두고, 시간 표현으로 다시 찾는다.
// 기록은 이 PC(localStorage)에 7일만 둔다. 서버로는 끝난 구간만 보내고(제목·사이트 이름까지), 페이지 본문은 보내지 않는다.

export const KEEP_DAYS = 7
export const MIN_SEGMENT_SEC = 15      // 이보다 짧게 스친 창은 기억하지 않는다
export const MAX_SEGMENTS = 5000
const GAP_MS = 90_000                   // 이만큼 샘플이 끊기면(잠자기·자리 비움) 구간을 닫는다

const MIN = 60_000
const HOUR = 60 * MIN

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

// 주소에 이런 말이 있으면 남기지 않는다 (로그인·결제, 주소에 든 열쇠)
const PRIVATE_URL = /(bank|wallet|login|signin|sign-in|password|checkout|oauth|accounts\.google\.com|payment|[?&#](token|access_token|code|key|secret|auth|session|sig|signature)=)/i

/** 다시 열기용 주소. 이 PC에만 두고 서버로는 보내지 않는다. 남기면 안 되는 주소는 '' */
export function keepUrl(url) {
  try {
    const u = new URL(url)
    if (!/^https?:$/.test(u.protocol) || PRIVATE_URL.test(url)) return ''
    u.username = ''
    u.password = ''
    return u.href.length <= 600 ? u.href : ''
  } catch { return '' }
}

/** Dati 자신(본체·깃펜 창)인지 */
export function isOwn(s) {
  if (!s) return false
  if (s.own) return true
  const app = (s.app || '').toLowerCase().replace(/\.exe$/, '')
  return app === 'dati' || app === 'dativus-desktop'
}

/** 같은 창·탭인지 가르는 열쇠. 탭은 브라우저 연결+탭 번호, 창은 앱+제목 */
export function segmentKey(s) {
  if (!s) return ''
  if (s.tab) return `tab:${s.tab.client}:${s.tab.tabId}`
  return `win:${(s.app || '').toLowerCase()}:${s.title || ''}`
}

/**
 * @param {{load():any[], save(list:any[]):void, now?:()=>number, onClose?:(seg:any)=>void}} opts
 */
export function createTimeline({ load, save, now = Date.now, onClose }) {
  let segments = (load() || []).filter((s) => s && s.end >= now() - KEEP_DAYS * 24 * HOUR)
  let current = null

  function persist() {
    const cutoff = now() - KEEP_DAYS * 24 * HOUR
    segments = segments.filter((s) => s.end >= cutoff).slice(-MAX_SEGMENTS)
    save(segments)
  }

  function close() {
    if (!current) return
    const seg = current
    current = null
    if ((seg.end - seg.start) / 1000 >= MIN_SEGMENT_SEC) {
      segments.push(seg)
      persist()
      onClose?.(seg)
    }
  }

  /**
   * 5초마다 부른다. sample = { app, title, category, tab?: {client, tabId, windowId, url, title, profile, browser} } 또는 null(자리 비움)
   */
  function observe(sample) {
    const t = now()
    // Dati 자기 창은 기록하지 않는다 (누를 때마다 맨 앞이 되므로). Dati와 말하는 동안은 하던 창이 이어지는 것으로 본다
    if (sample && isOwn(sample)) { if (current) current.end = t; return }
    if (current && t - current.end > GAP_MS) close()
    if (!sample) { close(); return }
    const key = segmentKey(sample)
    const host = sample.tab ? hostOf(sample.tab.url) : ''
    // 같은 탭이라도 다른 사이트로 옮기면 새 구간 (아니면 앞 사이트 이름에 뒤 시간이 붙는다)
    if (current && current.key === key && current.host === host) {
      current.end = t
      if (sample.tab) current.url = keepUrl(sample.tab.url)
      // 같은 탭에서 제목이 바뀌면(영상 넘김 등) 마지막 제목을 남긴다
      if (sample.tab?.title) current.title = sample.tab.title
      return
    }
    close()
    current = {
      key,
      start: t,
      end: t,
      app: sample.app || '',
      title: sample.tab?.title || sample.title || '',
      host,
      url: sample.tab ? keepUrl(sample.tab.url) : '',      // url·path는 이 PC에만 (이어하기, 메모)
      path: sample.path || '',
      category: sample.category || 'other',
      tab: sample.tab ? {
        client: sample.tab.client, tabId: sample.tab.tabId, windowId: sample.tab.windowId,
        profile: sample.tab.profile || '', browser: sample.tab.browser || '',
      } : null,
    }
  }

  /** 진행 중 구간의 지금까지 모습 (서버에 중간 보고용). 짧으면 null */
  function snapshot() {
    if (!current || (current.end - current.start) / 1000 < MIN_SEGMENT_SEC) return null
    return { ...current }
  }

  /** 지금 이어지는 구간까지 포함한 목록 */
  function all() {
    return current ? [...segments, { ...current }] : [...segments]
  }

  /** Dati를 누르기 직전까지 보던 창 (메모를 붙일 창). 없으면 null */
  const latest = () => (current ? { ...current } : null)

  /** 기록을 모두 지운다 (설정창) */
  function clear() { segments = []; current = null; save(segments) }

  return { observe, close, all, snapshot, latest, clear }
}

// ── 시간 표현 읽기 ───────────────────────────────────────────────
const NUM_KO = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 반: 0.5 }
const num = (s) => (s in NUM_KO ? NUM_KO[s] : Number(s))

function startOfDay(t) {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/**
 * "30분 전에 보던 탭", "아까 보던 유튜브", "오늘 오래 작업하던 클로드", "오후 3시에 보던 거", "어제 본 문서"
 * → { from, to, at?, longest, rest } 또는 시간 표현이 없으면 null
 */
export function parseTimeQuery(q, t = Date.now()) {
  let text = q
  let res = null
  const take = (re) => {
    const m = text.match(re)
    if (m) text = text.replace(m[0], ' ')
    return m
  }

  let m
  if ((m = take(/(\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|반)\s*(시간|분)\s*(?:쯤|정도)?\s*전/))) {
    const n = num(m[1])
    const ms = m[2] === '시간' ? n * HOUR : n * MIN
    const slack = Math.max(5 * MIN, ms * 0.3)
    res = { at: t - ms, from: t - ms - slack, to: t - ms + slack }
  } else if ((m = take(/(오전|오후|아침|저녁|밤)?\s*(\d{1,2})\s*시\s*(?:(\d{1,2})\s*분|반)?\s*(?:쯤|정도|에)?/))) {
    let h = Number(m[2])
    const pm = m[1] === '오후' || m[1] === '저녁' || m[1] === '밤'
    if (pm && h < 12) h += 12
    if (m[1] === '오전' && h === 12) h = 0
    const min = m[3] ? Number(m[3]) : m[0].includes('반') ? 30 : 0
    let at = startOfDay(t) + h * HOUR + min * MIN
    // 앞뒤가 없으면 지나간 가장 가까운 그 시각 (오후일 수도)
    if (!m[1] && h < 12 && at + 12 * HOUR <= t) at += 12 * HOUR
    if (at > t) at -= 24 * HOUR
    res = { at, from: at - 20 * MIN, to: at + 20 * MIN }
  } else if (take(/방금|금방/)) {
    res = { from: t - 10 * MIN, to: t }
  } else if (take(/아까|조금\s*전|좀\s*전/)) {
    res = { from: t - 90 * MIN, to: t - 2 * MIN }
  } else if (take(/그저께|그제|엊그제/)) {
    res = { from: startOfDay(t) - 48 * HOUR, to: startOfDay(t) - 24 * HOUR }
  } else if ((m = take(/([2-7이삼사오육])\s*일\s*전/))) {
    const i = '이삼사오육'.indexOf(m[1])
    const d = i >= 0 ? i + 2 : Number(m[1])
    res = { from: startOfDay(t) - d * 24 * HOUR, to: startOfDay(t) - (d - 1) * 24 * HOUR }
  } else if (take(/지난\s*주|저번\s*주|며칠\s*전|요\s*며칠|이번\s*주|요즘/)) {
    res = { from: t - KEEP_DAYS * 24 * HOUR, to: t }       // 기록이 7일뿐이라 그 안을 모두 본다
  } else if (take(/어제/)) {
    res = { from: startOfDay(t) - 24 * HOUR, to: startOfDay(t) }
  } else if (take(/오늘/)) {
    res = { from: startOfDay(t), to: t }
  }

  const longest = /오래|제일\s*많이|가장\s*많이|한참/.test(text)
  if (!res) {
    if (!longest) return null
    res = { from: startOfDay(t), to: t }
  }
  text = text.replace(/오래|제일\s*많이|가장\s*많이|한참/g, ' ')
  return { ...res, longest, rest: text.replace(/\s+/g, ' ').trim() }
}

/** 시간 창에 걸친 구간들을 창·탭별로 묶고 점수순으로. */
export function searchTimeline(segments, tq) {
  const groups = new Map()
  for (const s of segments) {
    if (isOwn(s)) continue           // 예전 기록에 남은 Dati 자기 창
    const overlap = Math.min(s.end, tq.to) - Math.max(s.start, tq.from)
    if (overlap <= 0 && !(tq.at && s.start <= tq.at && s.end >= tq.at)) continue
    const g = groups.get(s.key) || { ...s, seconds: 0, closest: Infinity }
    g.seconds += Math.max(0, overlap) / 1000
    if (tq.at) {
      const d = s.start <= tq.at && s.end >= tq.at ? 0 : Math.min(Math.abs(s.start - tq.at), Math.abs(s.end - tq.at))
      g.closest = Math.min(g.closest, d)
    }
    if (s.end >= g.end) Object.assign(g, { title: s.title, end: s.end, tab: s.tab, host: s.host, url: s.url, path: s.path })
    groups.set(s.key, g)
  }
  const list = [...groups.values()]
  if (tq.longest || !tq.at) list.sort((a, b) => b.seconds - a.seconds)
  else list.sort((a, b) => a.closest - b.closest || b.seconds - a.seconds)
  return list
}

/** 고르기용 한 줄: 제목 · 앱/사이트 · 언제 몇 분 */
export function segmentLabel(g, t = Date.now()) {
  const mins = Math.max(1, Math.round((g.seconds || (g.end - g.start) / 1000) / 60))
  const ago = Math.round((t - g.end) / MIN)
  const when = ago < 1 ? '지금' : ago < 60 ? `${ago}분 전까지` : `${Math.round(ago / 60)}시간 전까지`
  const where = [g.host, g.tab?.profile && `(${g.tab.profile})`, !g.tab && g.app].filter(Boolean).join(' ')
  return [g.title, where, `${when} ${mins}분`].filter(Boolean).join(' · ').slice(0, 300)
}

/** 시간 표현을 뺀 나머지에서 '무엇'만: "에 보던 클로드 띄워줘" → "클로드" */
export function timelineTarget(rest) {
  return (rest || '')
    .replace(/(?:에|때)?\s*(?:보던|본|하던|한|쓰던|작업하던|틀어\s*놓은|열어\s*둔)(?=\s|$)/g, ' ')
    .replace(/(?:창|탭|웹|거|것)?\s*(?:좀\s*)?(?:다시\s*)?(?:띄워|열어|보여|찾아|켜)\s*(?:줘|줄래|주세요)?/g, ' ')
    .replace(/(?:^|\s)(?:에|때|창|탭|웹|거|것)(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 제목·사이트에 찾는 말이 든 것만, 많이 맞는 순서로. 하나도 없으면 [] (그때는 뜻으로 고른다) */
export function matchWords(groups, what) {
  const words = (what || '').toLowerCase().split(/\s+/)
    .map((w) => w.replace(/(에서|에|을|를|이|가|은|는|의|글|문서|영상|페이지|사이트|기사)$/u, ''))
    .filter((w) => w.length >= 2)
  return groups
    .map((g) => ({ g, n: words.filter((w) => `${g.title} ${g.host} ${g.app}`.toLowerCase().includes(w)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || b.g.seconds - a.g.seconds)
    .map((x) => x.g)
}

/** "오늘 뭐 했어?" 답: 분류별 시간 + 오래 본 것 3개 */
export function daySummaryText(segments, t = Date.now()) {
  const from = new Date(t); from.setHours(0, 0, 0, 0)
  const groups = searchTimeline(segments, { from: from.getTime(), to: t, longest: true })
  const total = groups.reduce((a, g) => a + g.seconds, 0)
  if (total < 60) return '오늘은 아직 기록이 거의 없어.'
  const LABEL = { work: '작업', ai_chat: 'AI 대화', video: '영상', game: '게임', other: '기타' }
  const byCat = {}
  for (const g of groups) byCat[g.category || 'other'] = (byCat[g.category || 'other'] || 0) + g.seconds
  const fmt = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}` : `${m}분` }
  const cats = Object.entries(byCat).filter(([, s]) => s >= 60).sort((a, b) => b[1] - a[1])
    .map(([c, s]) => `${LABEL[c] || c} ${fmt(s)}`).join(', ')
  const top = groups.filter((g) => g.seconds >= 60).slice(0, 3).map((g) => `${g.title.slice(0, 24)}(${fmt(g.seconds)})`).join(', ')
  return `오늘은 ${cats}. 오래 본 건 ${top}.`
}

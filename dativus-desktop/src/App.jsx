import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createEngine, dayKey, DEFAULTS as ENGINE_DEFAULTS } from './engine/engine.js'
import { BROWSERS, appKey, classify, createActivityTracker } from './engine/activity.js'
import { createTimeline, daySummaryText, matchWords, parseTimeQuery, searchTimeline, segmentLabel, timelineTarget } from './engine/timeline.js'
import { FIND_RE, OPEN_RE, PLAYING_RE, extractTarget, extractOpenTarget } from './engine/find.js'
import { localCommand, isPastLookup } from './engine/commands.js'
import { canReopen } from './engine/resume.js'
import { createFeatures } from './features.js'
import { DEFAULTS as SETTING_DEFAULTS, isQuiet, loadSettings, valid } from './engine/settings.js'
import { createFeed, isLong, plainText, runCard, viewCard, whereCard } from './engine/place.js'
import { useBus } from './bus.js'
import { TRIGGERS, PRIORITY } from './engine/triggers.js'
import { createVoicePlayer, speakableText, b64ToBytes } from './engine/voice.js'
import { resolveCharacter, PLACEHOLDER } from './character/sprites.js'
import DatiCanvas from './character/DatiCanvas.jsx'
import CrowCanvas from './character/CrowCanvas.jsx'
import { LOOKS, crowPath } from './character/looks.js'
import { isTauri, getWindowPos, setWindowPos, getBounds, idleSeconds, onCloseRequested, quit, fileExists, activeWindow, call, emitAll, listenAll, physicalToLogical, focusSelf, setPenCovered } from './platform.js'
import './App.css'

const WIN_W = 260
const WIN_H = 420
const SLEEP_AFTER_SEC = 300   // 이만큼 입력이 없으면 애니메이션 정지
const IDLE_POLL_MS = 5_000
const HEALTH_POLL_MS = 60_000

// 설정 '목소리 테스트'용: 이 캐릭터가 실제로 소리 내는 대사만
const voiceTestIds = (look) => Object.keys(TRIGGERS).filter((k) => TRIGGERS[k].voice && (look.moods || TRIGGERS[k].tone === 'default'))
// 확장이 보낸 탭을 뜻으로 고르기 좋게 한 줄로: 제목 · 프로필 · 사이트 · 본문 앞부분
function browserTabLabel(t) {
  let host = ''
  try { host = new URL(t.url).hostname.replace(/^www\./, '') } catch { /* 주소 없음 */ }
  const who = [t.profile, t.browser].filter(Boolean).join(' ')
  return [t.title, who && `(${who})`, host, (t.text || '').slice(0, 160)].filter(Boolean).join(' · ').slice(0, 400)
}

// 보낼 구간을 쌓는다. 같은 구간(앱 + 시작 시각)은 마지막 모습만 (진행 중 구간 중간 보고)
function enqueueSegment(seg) {
  const queue = (store.get('timeline_outbox') ?? []).filter((s) => !(s.app === seg.app && s.start === seg.start))
  store.set('timeline_outbox', [...queue, seg].slice(-200))
}

// 보내지 못한 구간은 다음에 다시 (로그인 전이거나 서버가 꺼져 있을 때)
async function flushTimeline() {
  const queue = store.get('timeline_outbox') ?? []
  if (!queue.length) return
  const body = {
    segments: queue.map((s) => ({
      app: s.app, title: s.title, host: s.host, category: s.category,
      profile: s.tab?.profile || '', browser: s.tab?.browser || '',
      start_ms: s.start, end_ms: s.end,
    })),
  }
  try {
    await call('dativus_screen', { kind: 'activity', body })
    store.set('timeline_outbox', [])
  } catch { /* 다음에 */ }
}

// 맨 앞 브라우저 창 제목과 확장이 알려 준 '각 창의 활성 탭' 제목을 맞춰 본다
function foregroundTab(windowTitle, tabs) {
  const wt = (windowTitle || '').trim()
  return tabs
    .filter((t) => t.active && t.title && wt.startsWith(t.title.trim()))
    .sort((a, b) => b.title.length - a.title.length)[0] || null
}

const TODAY_RE = /오늘\s*(?:하루\s*)?(?:뭐|무엇|뭘|무얼)\s*(?:했|하|봤)|오늘\s*(?:활동|한\s*일|하루)\s*(?:알려|정리|요약|보여)|오늘\s*(?:나|내가)\s*(?:뭐|뭘)/

const AI_URL = import.meta.env.VITE_AI_URL || 'http://localhost:8000'

// localStorage 래퍼 (엔진 영속 상태 + 설정)
const store = {
  get: (k) => { const v = localStorage.getItem('dati:' + k); return v == null ? undefined : JSON.parse(v) },
  set: (k, v) => localStorage.setItem('dati:' + k, JSON.stringify(v)),
}

export default function App() {
  const [settings, setSettings] = useState(() => loadSettings(store))
  const opts = useRef(settings)           // 오래 사는 함수(타이머, 기록)가 지금 설정을 읽는 곳
  opts.current = settings
  const [crowReady, setCrowReady] = useState()   // 까마귀 그림이 들어 있는지 (없으면 다티로, 확인 전에는 undefined)
  useEffect(() => { fileExists(crowPath('body')).then(setCrowReady) }, [])
  const isCrow = settings.look === 'crow' && crowReady !== false
  const look = LOOKS[isCrow ? 'crow' : 'dati']
  const lookNow = useRef(look)
  lookNow.current = look
  const activity = useMemo(() => createActivityTracker({ store, dayKey }), [])
  // 창 찾기 2: 맨 앞 창·탭 기록 (PC에 7일). 끝난 구간은 Dativus → Brain_Data로 (제목·사이트 이름만)
  const timeline = useMemo(() => createTimeline({
    load: () => store.get('timeline') ?? [],
    save: (list) => store.set('timeline', list),
    onClose: (seg) => { if (opts.current.send) { enqueueSegment(seg); flushTimeline() } },
  }), [])
  const lastTabLookup = useRef({ title: null, tab: null })
  const lastSnapshot = useRef(0)
  const engine = useMemo(() => createEngine({ store }), [])
  useEffect(() => {
    engine.settings.yandere = settings.yandere && look.moods
    engine.settings.longWorkChance = settings.sayRest ? ENGINE_DEFAULTS.longWorkChance : 0
  }, [engine, settings.yandere, settings.sayRest, look])
  const [chars, setChars] = useState(undefined)   // undefined: 확인 중, null: 로고 모드
  const [asleep, setAsleep] = useState(false)
  const [switching, setSwitching] = useState(false)
  const canvasRef = useRef(null)
  const [pose, setPose] = useState('default')     // default | held | petted
  const [say, setSay] = useState(null)            // { id, text, tone }
  const [hearts, setHearts] = useState([])
  const [menu, setMenu] = useState(false)
  const [server, setServer] = useState(null)   // { state: online|offline|logged_out, host } — 1분마다
  const [login, setLogin] = useState(null)   // { loggedIn, username } — 메뉴를 열 때 읽는다
  const playing = useRef(null)                    // { id, audio }
  const blockedAudio = useRef(null)               // 자동재생이 막힌 소리 → 다음 클릭 때 재생

  useEffect(() => { resolveCharacter(fileExists).then(setChars) }, [])

  // ── 반응 재생 ────────────────────────────────────────────
  const react = useCallback((id) => {
    if (!id) return Promise.resolve()
    const t = TRIGGERS[id]
    const cur = playing.current
    if (cur && (PRIORITY[id] ?? 0) <= (PRIORITY[cur.id] ?? 0)) return Promise.resolve()
    cur?.audio?.pause()

    return new Promise((resolve) => {
      const done = () => {
        if (playing.current?.id === id) playing.current = null
        setSay((cur) => (cur?.id === id ? null : cur))   // 그 사이 뜬 답변 말풍선은 지우지 않는다
        resolve()
      }
      setSay({ id, text: t.text, tone: t.tone })
      // 감정 표정이 없는 캐릭터는 슬픈 목소리 대신 말풍선만
      if (!t.voice || (t.tone !== 'default' && !lookNow.current.moods)) { playing.current = { id, audio: null }; setTimeout(done, 4_000); return }
      const audio = new Audio('voices/' + encodeURIComponent(t.voice))
      audio.volume = opts.current.volume / 100
      playing.current = { id, audio }
      let fallback = setTimeout(done, 4_000)       // 음성 파일이 없으면 말풍선만 4초
      if (settings.muted) return
      audio.addEventListener('loadedmetadata', () => {
        clearTimeout(fallback)
        fallback = setTimeout(done, audio.duration * 1000 + 1_500)
      })
      audio.addEventListener('ended', () => { clearTimeout(fallback); setTimeout(done, 800) })
      audio.play().catch((err) => {
        // 자동재생 차단이면 다음 클릭 때 재생, 파일이 없으면 말풍선만
        if (err?.name === 'NotAllowedError') blockedAudio.current = audio
      })
    })
  }, [settings.muted])

  // 반응이 아닌 짧은 안내 말풍선 (예: 오늘 활동 요약)
  const infoTimer = useRef(0)
  const lastSaid = useRef('')
  const showText = useCallback((text, ms, tone = 'default') => {
    clearTimeout(infoTimer.current)
    text = plainText(text)
    lastSaid.current = text
    setSay(text ? { id: 'info', text, tone } : null)
    const dur = ms ?? Math.min(30_000, Math.max(5_000, text.length * 120))
    if (dur > 0) infoTimer.current = setTimeout(() => setSay((cur) => (cur?.id === 'info' ? null : cur)), dur)
  }, [])

  // ── 자동 업데이트: 켤 때와 6시간마다 서버의 새 버전 확인 (src-tauri/src/updater.rs) ──
  const [update, setUpdate] = useState(null)   // { version, current, notes }
  const [updating, setUpdating] = useState(false)
  const [updateError, setUpdateError] = useState(null)
  const checkUpdateRef = useRef(null)   // 메뉴를 열 때도 확인 (1분에 한 번까지)
  useEffect(() => {
    if (!isTauri) return
    let told = ''
    let last = 0
    const check = () => { last = Date.now(); return call('check_update').then((u) => {
      setUpdateError(null)
      setUpdate(u)
      if (u && told !== u.version) {
        told = u.version
        showText(`새 버전 ${u.version}이 나왔어. 오른쪽 클릭 → "설정"에서 업데이트해 줘.`, 12_000)
      }
      return u
    }).catch((e) => setUpdateError(String(e).slice(0, 80))) }   // 메뉴에 보이고 dati.log에도 남는다. 다음에 다시 본다
    checkUpdateRef.current = (force) => (force || Date.now() - last > 60_000 ? check() : Promise.resolve())
    const first = setTimeout(check, 20_000)
    const every = setInterval(check, 6 * 60 * 60 * 1000)
    return () => { clearTimeout(first); clearInterval(every) }
  }, [showText])
  const installUpdate = useCallback(async () => {
    setMenu(false)
    setUpdating(true)
    showText(`${update?.version ?? '새 버전'} 받는 중… 설치 창이 뜨고 끝나면 다시 켜질 거야.`, 0)
    try {
      await call('install_update')
    } catch (e) {
      setUpdating(false)
      showText(`업데이트 실패: ${e}`)
    }
  }, [update, showText])

  // ── 깃펜 창에 위치/인격 알리기 ──────────────────────────
  const moveDati = useCallback((x, y) => {
    setWindowPos(x, y)
    const k = opts.current.size
    emitAll('dati-home', { x: x + lookNow.current.pen.x * k, y: y + lookNow.current.pen.y * k })
  }, [])
  // 크기와 '항상 위'. 크기를 바꾸면 발끝(아래 가운데)을 제자리에 두고 화면 밖으로 안 나가게 한다
  const shownSize = useRef(null)
  useEffect(() => {
    let off = false
    const k = settings.size
    const run = async () => {
      if (isTauri) await call('set_look', { scale: k, onTop: settings.onTop, headX: look.head.x, headY: look.head.y })
      const [p, b] = await Promise.all([getWindowPos(), getBounds()])
      if (off) return
      const d = (shownSize.current ?? 1) - k
      shownSize.current = k
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
      if (d) moveDati(clamp(p.x + WIN_W * d / 2, b.x, b.x + b.w - WIN_W * k), clamp(p.y + WIN_H * d, b.y, b.y + b.h - WIN_H * k))
      else emitAll('dati-home', { x: p.x + look.pen.x * k, y: p.y + look.pen.y * k })
    }
    run().catch(() => {})
    return () => { off = true }
  }, [settings.size, settings.onTop, look, moveDati])

  // ── 채팅 칸: 깃펜을 클릭하면 열림 (Pen.jsx → 'pen-click') ─────
  const [chatOpen, setChatOpen] = useState(false)
  const [chatText, setChatText] = useState('')
  const [thinking, setThinking] = useState(false)
  const lastTurn = useRef(null)    // P2: { query, agent, at, rewarded } — 다음 말·행동으로 만족도를 매김
  useBus({ 'pen-click': () => { setChatOpen((o) => !o); focusSelf() } })
  // ── Dati 목소리 (개인용): 서버가 허락한 계정만. 말풍선이 먼저 뜨고 목소리가 따라온다 ──
  const [voiceAvail, setVoiceAvail] = useState(false)
  const [voiceWaiting, setVoiceWaiting] = useState(false)   // 첫 소리가 나기 전까지 깃펜이 계속 쓴다
  const [speaking, setSpeaking] = useState(false)           // 목소리가 나오는 중 (부리 움직임)
  const voiceTimer = useRef(0)
  const player = useMemo(() => createVoicePlayer({
    onFirstSound: () => { clearTimeout(voiceTimer.current); setVoiceWaiting(false); setSpeaking(true) },
    onDone: () => { clearTimeout(voiceTimer.current); setVoiceWaiting(false); setSpeaking(false) },
  }), [])
  const checkVoice = useCallback(() => {
    if (!isTauri) return
    call('voice_status').then((s) => setVoiceAvail(!!s?.enabled)).catch(() => setVoiceAvail(false))
  }, [])
  useEffect(() => { checkVoice() }, [checkVoice])
  useEffect(() => {
    const offs = []
    listenAll('voice-chunk', (p) => player.chunk(p.id, b64ToBytes(p.data))).then((u) => offs.push(u))
    listenAll('voice-end', (p) => player.end(p.id)).then((u) => offs.push(u))
    return () => offs.forEach((u) => u())
  }, [player])
  useEffect(() => { if (settings.muted || !settings.voice) player.stop() }, [settings.muted, settings.voice, player])
  useEffect(() => { player.setVolume(settings.volume / 100) }, [settings.volume, player])
  const voiceReady = isTauri && voiceAvail && settings.voice && !settings.muted
  const speak = useCallback((text, tone) => {
    const t = speakableText(text)
    if (!voiceReady || !t) return false
    const id = String(Date.now())
    player.start(id)
    setVoiceWaiting(true)
    clearTimeout(voiceTimer.current)
    voiceTimer.current = setTimeout(() => setVoiceWaiting(false), 15_000)   // 너무 늦으면 깃펜만 멈춘다
    call('voice_speak', { id, text: t, tone: tone ?? null }).catch(() => { if (player.playingId === id) player.stop() })
    return true
  }, [voiceReady, player])

  // ── 부가 기능 (이어하기, 집중, 할 일, 글 정리, PC 관리, 기분·성장: features.js) ──
  const [card, setCard] = useState(null)         // 말풍선에 뜬 카드
  // 큰 답변 창 (Panel.jsx): 대화는 여기서 갖고 있고 그 창에는 모습만 보낸다
  const [panelView, setPanelView] = useState('feed')
  const [feedAt, setFeedAt] = useState(0)        // 대화가 바뀔 때마다 1씩
  const feed = useMemo(() => createFeed({ onChange: () => setFeedAt((n) => n + 1) }), [])
  const openPanel = useCallback((view = 'feed') => { setPanelView(view); return call('panel_show', { on: true }).catch(() => {}) }, [])
  const fromPanel = useRef(false)                // 답변 창에서 물어본 말을 처리하는 중 → 작은 카드도 그 창에
  const showCard = useCallback((c) => {
    if (!c || (whereCard(c) === 'bubble' && !(fromPanel.current && !c.where))) { setCard(c); return 'bubble' }
    setCard(null)
    feed.card(c)
    openPanel()
    return 'panel'
  }, [feed, openPanel])
  /** 화면을 읽는 동안 답변 창을 치웠다가 되돌린다 */
  const aside = useCallback(async (fn) => {
    const was = await call('panel_show', { on: false }).catch(() => false)
    try {
      await new Promise((r) => setTimeout(r, 400))
      return await fn()
    } finally { if (was) call('panel_show', { on: true }).catch(() => {}) }
  }, [])
  const [autostart, setAutostart] = useState(null)   // 컴퓨터 켤 때 같이 켜기. null: 아직 모름
  const [moodLevel, setMoodLevel] = useState('normal')
  const pointAt = useCallback(async (rect, label) => {
    if (!rect) return
    const [l, t, r, b] = rect
    const p = await physicalToLogical((l + r) / 2, t + Math.min(60, (b - t) / 2))
    emitAll('pen-goto', { x: p.x, y: p.y, label: (label || '').slice(0, 30) })
  }, [])
  const features = useMemo(() => createFeatures({
    store, timeline, call, showText, setCard: showCard, dayKey, panel: { open: openPanel, drop: feed.drop, aside }, opts: () => opts.current,
    point: pointAt,
    busy: async (fn) => { setThinking(true); try { return await fn() } finally { setThinking(false) } },
    onMood: setMoodLevel,
  }), [timeline, showText, pointAt, showCard, openPanel, feed, aside])
  useEffect(() => { setMoodLevel(features.moodLevel()) }, [features])

  // 메뉴가 깃펜 자리를 덮으면 깃펜 대신 그쪽이 눌리게
  const covered = menu
  useEffect(() => { setPenCovered(covered).catch(() => {}) }, [covered])
  // 답이 끝나면 입력 칸에 바로 이어서 쓸 수 있게 (기다리는 동안 잠겨서 초점이 풀린다)
  const chatInput = useRef(null)
  useEffect(() => { if (!thinking && chatOpen) chatInput.current?.focus() }, [thinking, chatOpen])

  // 기다리는 동안 깃펜이 글씨 쓰는 동작으로 로딩을 가린다 (목소리 첫 소리가 날 때까지 포함)
  useEffect(() => { emitAll('pen-busy', thinking || voiceWaiting) }, [thinking, voiceWaiting])

  // "유튜브 틀어져 있는 웹 띄워줘": 창·탭 이름 목록에서 뜻으로 골라 앞으로 가져온다 (화면 캡처 없음)
  // 창 찾기 2: "30분 전에 보던 탭", "오늘 오래 작업하던 클로드" → PC에 쌓인 기록에서 고른다
  const openFromTimeline = async (q, tq) => {
    const all = searchTimeline(timeline.all(), tq)
    const what = timelineTarget(tq.rest)
    // 제목에 그 말이 있으면 그것부터 (서버가 꺼져 있어도 된다), 없으면 뜻으로 고른다
    const named = matchWords(all, what)
    const groups = (named.length ? named : all).slice(0, 20)
    if (!groups.length) { showText('그때 기록이 없어... 내가 켜져 있던 시간만 기억해.'); return }
    let g = groups[0]
    if (what && groups.length > 1) {
      // 뭘 봤는지 말했으면(클로드, 유튜브…) 그 시간대 후보 중에서 뜻으로 고른다
      try {
        const pk = await call('dativus_screen', { kind: 'pick', body: { query: q, target: what, candidates: groups.map((x) => segmentLabel(x)) } })
        if (pk.index >= 0 && groups[pk.index]) g = groups[pk.index]
      } catch { /* 서버가 꺼져 있으면 시간으로 가장 맞는 것 */ }
    }
    // 아직 열려 있으면 그 탭/창을 앞으로
    let rect = null
    if (g.tab) {
      rect = await call('browser_activate', { client: g.tab.client, tabId: g.tab.tabId, windowId: g.tab.windowId }).catch(() => null)
      if (!rect) {
        const tabs = await call('browser_tabs').catch(() => [])
        const same = tabs.find((t) => t.title === g.title)
        if (same) rect = await call('browser_activate', { client: same.client, tabId: same.tabId, windowId: same.windowId }).catch(() => null)
      }
    } else {
      const wins = await call('list_windows').catch(() => [])
      const it = wins.find((x) => x.raw === g.title || x.window === g.title || x.name === g.title)
      if (it) rect = await call('activate_window', { item: it }).catch(() => null)
    }
    if (!rect) {
      if (!canReopen(g)) { showText(`그때 본 건 '${g.title.slice(0, 40)}'인데 지금은 닫혀 있어...`); return }
      showText('', 1)
      features.open({
        title: '이거였지? 지금은 닫혀 있어', note: g.title,
        actions: [{ label: '다시 열기', main: true, run: features.act(async () => { features.close(); await features.reopen(g) }) }, { label: '아니야', run: features.close }],
      })
      return
    }
    pointAt(rect, g.title)
    showText(`이거지? ${g.title.slice(0, 40)}`)
  }

  const openWindow = async (q) => {
    showText('창을 찾아볼게...', 0)
    setChatOpen(false)
    const tq = parseTimeQuery(q)
    if (tq) { await openFromTimeline(q, tq); return }
    // 브라우저 확장이 붙어 있으면 숨은 탭까지 제목·주소·본문 앞부분으로, 아니면 창·탭 이름만
    const [btabs, wins] = await Promise.all([call('browser_tabs').catch(() => []), call('list_windows').catch(() => [])])
    const BROWSER_TITLE = /(Google Chrome|Microsoft.{0,3}Edge|Mozilla Firefox)\s*$/
    let items = [
      ...btabs.map((t) => ({ ...t, kind: 'btab', playing: t.audible, name: browserTabLabel(t) })),
      // 확장이 있으면 브라우저 창은 확장 쪽 탭으로 충분하니 다른 앱 창만 더한다
      ...wins.filter((w) => !btabs.length || (w.kind === 'window' && !BROWSER_TITLE.test(w.window))),
    ]
    if (PLAYING_RE.test(q) && items.some((it) => it.playing)) items = items.filter((it) => it.playing)
    items.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'window' ? 1 : -1))
    const target = extractOpenTarget(q)
    const pk = await call('dativus_screen', { kind: 'pick', body: { query: q, target, candidates: items.map((it) => it.name) } })
    const it = items[pk.index]
    if (pk.index < 0 || !it) { showText(`'${target || q}' 창은 못 찾았어...`); return }
    const rect = it.kind === 'btab'
      ? await call('browser_activate', { client: it.client, tabId: it.tabId, windowId: it.windowId })
      : await call('activate_window', { item: it })
    const title = it.kind === 'btab' ? it.title : it.name
    if (rect) {
      const [l, t, r, b] = rect
      const p = await physicalToLogical((l + r) / 2, t + Math.min(60, (b - t) / 2))
      emitAll('pen-goto', { x: p.x, y: p.y, label: title.slice(0, 30) })
    }
    showText(`띄웠어! ${title.slice(0, 40)}`)
  }

  const ask = async (q, inPanel = false) => {
    q = q.trim()
    if (!q || thinking) return
    setChatText(''); setThinking(true)
    // 답변 창에서 물었으면 물어본 말부터 거기에 적는다
    let turn = inPanel ? feed.ask(q) : null
    fromPanel.current = inPanel
    lastSaid.current = ''
    try {
      // 찾기/띄우기/대화: Dativus의 시맨틱 판단(bge-m3) 먼저, 서버가 꺼져 있으면 단어 규칙
      // "오늘 뭐 했어?" → PC에 쌓인 오늘 기록으로 바로 답한다 (서버로 보내지 않음)
      const local = localCommand(q)
      if (local) { setChatOpen(false); await features.run(local); return }
      if (isPastLookup(q) && parseTimeQuery(q)) { await openWindow(q); return }   // "지난주에 본 도커 글"
      if (TODAY_RE.test(q)) { setChatOpen(false); showText(daySummaryText(timeline.all())); return }
      let kind = OPEN_RE.test(q) ? 'open' : FIND_RE.test(q) ? 'find' : 'chat'
      try { kind = (await call('dativus_screen', { kind: 'intent', body: { query: q } })).kind || kind } catch { /* 규칙 사용 */ }
      if (kind === 'open') {
        await openWindow(q)
      } else if (kind === 'find') {
        showText('화면에서 찾아볼게...', 0)
        setChatOpen(false)
        const target = extractTarget(q)
        const r = await aside(() => call('locate_on_screen', { target }))   // 입력 칸과 답변 창이 사라진 뒤 찍히도록
        // 글자로 못 찾으면 화면 요소 이름 목록에서 뜻으로 고르기 (bge-m3 → 애매하면 로컬 qwen)
        if (!r.found && r.candidates?.length) {
          showText('뜻으로 다시 찾는 중...', 0)
          try {
            const pk = await call('dativus_screen', {
              kind: 'pick', body: { query: q, target, candidates: r.candidates.map((c) => c.name) },
            })
            const c = r.candidates[pk.index]
            if (pk.index >= 0 && c) {
              // 넓은 메뉴 줄은 가운데가 글자에서 벗어나므로 그 상자 안 글자 위치로 보정
              const [x, y] = c.rect ? await call('refine_point', { rect: c.rect, name: c.name }).catch(() => [c.x, c.y]) : [c.x, c.y]
              Object.assign(r, { found: true, x, y, label: c.name, via: `meaning:${pk.via}` })
            }
          } catch { /* 서버가 꺼져 있으면 못 찾음으로 */ }
        }
        if (r.found) {
          const p = await physicalToLogical(r.x, r.y)
          emitAll('pen-goto', { x: p.x, y: p.y, label: r.label })
          showText(`여기! ${r.label}`)
        } else {
          showText(`화면에서 '${target}'은 못 찾았어...`)
        }
        // 기억으로 보내기: 글자만 (이미지는 PC에 7일만 남고 보내지 않음). 실패해도 무시.
        if (opts.current.send) call('dativus_observe', {
          kind: 'screen_find', query: q,
          result: r.found ? `화면에서 '${r.label}'을(를) 찾음 (${r.via === 'uia' ? '앱 정보' : r.via === 'ocr' ? '화면 글자' : '뜻으로 고름'})` : `화면에서 '${target}'을(를) 못 찾음`,
          screenText: (r.screen_text || '').slice(0, 1500),
        }).catch(() => {})
      } else {
        showText('생각 중...', 0)
        turn ??= feed.ask(q)
        const prev = lastTurn.current
        const r = await call('dativus_chat', { query: q, prevQuery: prev?.query ?? null, prevAgent: prev?.agent ?? null })
        lastTurn.current = { query: q, agent: r.agent, at: Date.now(), rewarded: false }
        const rid = engine.handle({ type: 'answer', reaction: r.reaction })   // P2: 답 결과에 따른 반응
        // 목소리로 읽을 때는 반응 음성(mp3)을 겹쳐 틀지 않는다
        if (!voiceReady) react(rid)
        const answer = r.answer || '음... 대답이 비어 있어.'
        feed.answer(turn, answer)
        if (isLong(answer)) {
          if (!inPanel) openPanel()
          showText('길어서 옆에 적어 뒀어!', 5_000)
        } else showText(answer)
        features.feel('chat')
        features.afterChat(r.agent)
        if (r.answer) speak(r.answer, look.moods ? TRIGGERS[rid]?.tone ?? 'default' : 'default')
      }
    } catch (e) {
      showText(String(e?.message ?? e))
    } finally {
      if (turn != null) feed.settle(turn, lastSaid.current)
      fromPanel.current = false
      setThinking(false)
    }
  }

  // ── 말풍선 창과 답변 창에 보여 줄 것을 보내고, 거기서 누른 것을 받는다 ──
  const sendBubble = () => emitAll('bubble-state', { say: say && { text: say.text, tone: look.moods ? say.tone : 'default' }, card: card && viewCard(card) })
  const sendPanel = () => emitAll('panel-state', { view: panelView, entries: feed.view(), busy: thinking, hint: thinking ? say?.text ?? '' : '' })
  const PANEL_DO = {
    act: ({ id, ...what }) => feed.run(id, what),
    ask: ({ q }) => ask(q, true),
    cmd: ({ cmd }) => { setPanelView('feed'); features.start(cmd) },
    view: ({ view }) => setPanelView(view === 'guide' ? 'guide' : 'feed'),
    clear: () => feed.clear(),
    close: () => call('panel_show', { on: false }).catch(() => {}),
  }
  useBus({
    'bubble-hello': sendBubble,
    'bubble-do': ({ type, ...what }) => (type === 'close' ? features.close() : runCard(card, what)),
    'panel-hello': sendPanel,
    'panel-do': ({ type, ...what }) => { if (Object.hasOwn(PANEL_DO, type)) PANEL_DO[type](what) },
  }, sendBubble)
  useEffect(() => { sendBubble() }, [say, card])
  useEffect(() => { sendPanel() }, [say, feedAt, panelView, thinking])

  // 컴퓨터 켤 때 같이 켜기: 처음 한 번만 켜고 알려 준다. 그다음은 메뉴에서 바꾼 대로 둔다
  useEffect(() => {
    if (!isTauri || store.get('autostartAsked')) return
    const timer = setTimeout(() => {
      call('autostart_set', { on: true }).then((on) => {
        store.set('autostartAsked', true)
        if (on) showText('이제 컴퓨터를 켜면 나도 같이 켜질게. 싫으면 오른쪽 클릭 → 설정에서 꺼 줘.', 12_000)
      }).catch(() => {})
    }, 12_000)
    return () => clearTimeout(timer)
  }, [showText])

  // 먼저 거는 말(인사, 잔소리)은 조용한 시간이면 하지 않는다. 엔진에는 알려서 나중에 몰아서 말하지 않게 한다
  const emit = useCallback((ev) => {
    if (ev.type === 'activity' && !opts.current.saySlack) return Promise.resolve()
    const id = engine.handle(ev)
    const self = ev.type === 'activity' || ev.type === 'idle_tick'
    return self && isQuiet(opts.current) ? Promise.resolve() : react(id)
  }, [engine, react])
  const emitRef = useRef(emit)
  useEffect(() => { emitRef.current = emit }, [emit])

  // ── 시작, 유휴 감시, 닫기, 에러 ──────────────────────────
  useEffect(() => {
    const emit = (ev) => emitRef.current(ev)
    emit({ type: 'app_start' })
    // 웹의 'Dati 켜기'로 로그인되면 알려 준다
    let offLogin = null
    listenAll('dati-login', (r) => {
      showText(r.ok ? `${r.username || ''} 로그인됐어! 이제 같이 하자.` : `로그인 실패... ${r.error}`)
    }).then((u) => { offLogin = u })
    const idleTimer = setInterval(async () => {
      try {
        const idleSec = await idleSeconds()
        setAsleep(idleSec >= SLEEP_AFTER_SEC)
        emit({ type: 'idle_tick', idleSec })
        // P3: 창 제목으로 활동 분류 (제목은 저장하지 않음)
        const away = idleSec >= SLEEP_AFTER_SEC
        const w = away ? null : await activeWindow()
        const { category, streakSec } = activity.tick(away ? null : classify(w), { away })
        // 창 찾기 2: 브라우저면 확장에게 어떤 탭인지 묻는다 (창 제목이 바뀔 때만)
        if (w && BROWSERS.includes(appKey(w.app))) {
          const lt = lastTabLookup.current
          if (lt.title !== w.title) {
            const tabs = await call('browser_tabs').catch(() => [])
            lastTabLookup.current = { title: w.title, tab: foregroundTab(w.title, tabs) }
          }
        }
        const tab = w && BROWSERS.includes(appKey(w.app)) ? lastTabLookup.current.tab : null
        timeline.observe(w && opts.current.record ? { app: w.app, title: w.title, path: w.path, own: w.own, category: category || 'other', tab } : null)
        features.tick({ w, tab, category, streakSec, away })
        // 한 창에 오래 있으면 하루 정리가 늦지 않게 5분마다 진행 중 구간도 보낸다 (같은 구간은 서버에서 마지막 것만 남음)
        if (opts.current.send && Date.now() - lastSnapshot.current > 5 * 60_000) {
          lastSnapshot.current = Date.now()
          const snap = timeline.snapshot()
          if (snap) { enqueueSegment(snap); flushTimeline() }
        }
        if (category) emit({ type: 'activity', category, streakSec })
        // P2: 답을 받은 뒤 더 묻지 않고 작업 창에서 10분 넘게 일하면 '아마 만족'
        const lt = lastTurn.current
        if (lt && !lt.rewarded && lt.agent && category === 'work' && streakSec >= 600 && Date.now() - lt.at < 30 * 60_000) {
          lt.rewarded = true
          call('dativus_screen', { kind: 'feedback', body: { agent: lt.agent, signal: 'positive', source: 'returned_to_work' } }).catch(() => {})
        }
      } catch { emit({ type: 'error' }) }
    }, IDLE_POLL_MS)

    const onErr = () => emit({ type: 'error' })
    window.addEventListener('error', onErr)
    window.addEventListener('unhandledrejection', onErr)

    // 서버 연결 상태: 로그인한 서버(배포판) 또는 개발용 주소. 살아 있다가 끊기면 에러 반응 + 말풍선,
    // 다시 붙으면 알려 준다 (처음부터 꺼져 있으면 조용히)
    let wasUp = false
    const ping = async () => {
      let st
      if (isTauri) {
        st = await call('server_status').catch(() => ({ state: 'offline' }))
      } else {
        const ok = await fetch(AI_URL + '/', { signal: AbortSignal.timeout(5_000) }).then((r) => r.ok).catch(() => false)
        st = { state: ok ? 'online' : 'offline', host: AI_URL.replace(/^https?:\/\//, '') }
      }
      setServer(st)
      if (st.state === 'online') {
        if (wasUp === 'lost') showText('서버랑 다시 연결됐어.')
        wasUp = true
      } else if (st.state === 'offline' && wasUp === true) {
        wasUp = 'lost'
        emit({ type: 'error' })
        showText('서버랑 연결이 끊겼어. 다시 붙으면 알려 줄게.')
      }
    }
    ping()
    const healthTimer = setInterval(ping, HEALTH_POLL_MS)

    onCloseRequested(() => Promise.race([
      emit({ type: 'close_request' }),
      new Promise((r) => setTimeout(r, 8_000)),
    ]))

    return () => {
      clearInterval(idleTimer); clearInterval(healthTimer)
      offLogin?.()
      window.removeEventListener('error', onErr)
      window.removeEventListener('unhandledrejection', onErr)
    }
  }, [])

  // ── 잡기 / 던지기 ────────────────────────────────────────
  const drag = useRef(null)
  const flight = useRef(null)

  const onPointerDown = async (e) => {
    if (e.button !== 0) return
    setMenu(false)
    if (blockedAudio.current) { blockedAudio.current.play().catch(() => {}); blockedAudio.current = null }
    cancelAnimationFrame(flight.current)
    e.currentTarget.setPointerCapture(e.pointerId)
    // 아주 빠른 클릭도 놓치지 않게 먼저 만들고, 창 위치(드래그 기준점)는 받아 오는 대로 채운다
    const d = {
      offX: null, offY: null,
      startX: e.screenX, startY: e.screenY, moved: false,
      samples: [{ x: e.screenX, y: e.screenY, t: performance.now() }],
    }
    drag.current = d
    const pos = await getWindowPos()
    d.offX = e.screenX - pos.x; d.offY = e.screenY - pos.y
  }

  const onPointerMove = (e) => {
    const d = drag.current
    if (d) {
      if (Math.hypot(e.screenX - d.startX, e.screenY - d.startY) > 4) { d.moved = true; setPose('held') }
      if (!d.moved) return
      d.samples.push({ x: e.screenX, y: e.screenY, t: performance.now() })
      if (d.samples.length > 8) d.samples.shift()
      if (d.offX != null) moveDati(e.screenX - d.offX, e.screenY - d.offY)
      const n = d.samples.length
      if (n > 1) canvasRef.current?.nudge((d.samples[n - 1].x - d.samples[n - 2].x) * 60)
      return
    }
    trackPat(e)
  }

  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    setPose('default')
    if (d && !d.moved) { emit({ type: 'pat' }); patted(); setPose('petted'); setTimeout(() => setPose('default'), 350); return }   // 캐릭터 클릭 = 반응만 (입력은 깃펜)
    if (!d?.moved) return
    const now = performance.now()
    const recent = d.samples.filter((s) => now - s.t < 120)
    if (recent.length < 2) return
    const a = recent[0], b = recent[recent.length - 1]
    const dt = Math.max((b.t - a.t) / 1000, 0.008)
    const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt
    const speed = Math.hypot(vx, vy)
    emit({ type: 'thrown', speed })
    if (speed >= engine.settings.throwSpeed) features.feel('thrown')
    if (speed > 600) fling(vx, vy)
  }

  // 던진 뒤 화면 가장자리에 튕기며 멈춤
  const fling = async (vx, vy) => {
    const bounds = await getBounds()
    let { x, y } = await getWindowPos()
    let last = performance.now()
    const step = (t) => {
      const dt = Math.min((t - last) / 1000, 0.05); last = t
      vy += 2200 * dt                       // 중력
      vx *= 0.985; vy *= 0.985              // 공기 저항
      x += vx * dt; y += vy * dt
      const minX = bounds.x, maxX = bounds.x + bounds.w - WIN_W * opts.current.size
      const minY = bounds.y, maxY = bounds.y + bounds.h - WIN_H * opts.current.size
      if (x < minX) { x = minX; vx = -vx * 0.5 }
      if (x > maxX) { x = maxX; vx = -vx * 0.5 }
      if (y < minY) { y = minY; vy = -vy * 0.5 }
      if (y > maxY) { y = maxY; vy = -vy * 0.45; vx *= 0.8 }
      moveDati(x, y)
      if (Math.abs(vx) + Math.abs(vy) > 40 || y < maxY - 1) flight.current = requestAnimationFrame(step)
    }
    flight.current = requestAnimationFrame(step)
  }

  // ── 쓰다듬기: 머리 위에서 좌우로 문지르면 한 번 ──────────
  const patted = () => {
    features.feel('pat')
    if (!say && engine.pats % 8 === 4) showText(features.chatter(), 4_000)
  }
  const pat = useRef({ dir: 0, lastX: null, travel: 0, timer: null })
  const trackPat = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const onHead = e.clientY - rect.top < rect.height * look.pat
    const p = pat.current
    if (!onHead) { p.lastX = null; return }
    if (p.lastX == null) { p.lastX = e.clientX; return }
    const dx = e.clientX - p.lastX
    p.lastX = e.clientX
    if (dx === 0) return
    const dir = Math.sign(dx)
    if (dir !== p.dir) {
      if (p.travel >= 12) {
        emit({ type: 'pat' })
        patted()
        setPose('petted')
        clearTimeout(p.timer)
        p.timer = setTimeout(() => setPose('default'), 600)
        if (engine.pats % 10 === 0) {
          const id = Math.random()
          setHearts((h) => [...h, id])
          setTimeout(() => setHearts((h) => h.filter((x) => x !== id)), 1_200)
        }
      }
      p.dir = dir; p.travel = 0
    }
    p.travel += Math.abs(dx)
  }

  // ── 설정창 (Settings.jsx): 값은 여기서만 바꾸고 저장한다 ──────
  const logout = async () => {
    await call('logout').catch(() => {})
    setLogin({ loggedIn: false })
    showText('로그아웃했어. 다시 쓰려면 웹에서 "Dati 켜기"를 눌러 줘.')
  }
  const refreshStatus = () => {
    if (!isTauri) return
    call('session_info').then(setLogin).catch(() => setLogin(null))
    call('autostart_get').then(setAutostart).catch(() => {})   // 작업 관리자에서 바꿨을 수도 있다
    checkVoice()
  }
  const note = (text) => emitAll('settings-note', text)
  const change = (k, v) => {
    if (k === 'autostart') {
      store.set('autostartAsked', true)
      call('autostart_set', { on: !!v }).then(setAutostart).catch((e) => note(String(e?.message ?? e)))
      return
    }
    if (!valid(k, v)) return
    store.set(k, v)
    // 기록이나 보내기를 끄면 아직 안 보낸 것도 보내지 않는다
    if (k === 'record' && !v) timeline.observe(null)
    if ((k === 'send' || k === 'record') && !v) store.set('timeline_outbox', [])
    setSettings((s) => ({ ...s, [k]: v }))
  }
  const DO = {
    reset: () => { for (const [k, v] of Object.entries(SETTING_DEFAULTS)) change(k, v); note('처음 값으로 되돌렸어요.') },
    voice_test: () => { const ids = voiceTestIds(lookNow.current); react(ids[Math.floor(Math.random() * ids.length)]) },
    clear_timeline: () => { timeline.clear(); store.set('timeline_outbox', []); note('본 창과 탭 기록을 지웠어요.') },
    clear_memos: () => { features.clear('memos'); note('할 일과 알림을 지웠어요.') },
    clear_research: () => { features.clear('research'); note('조사한 것을 지웠어요.') },
    logout,
    check_update: () => checkUpdateRef.current?.(true).then((u) => u !== undefined && note(u ? `새 버전 ${u.version}이 있어요.` : '최신 버전이에요.')),
    install_update: installUpdate,
  }
  const sendState = () => emitAll('settings-state', {
    settings, autostart, login, server, voiceAvail, update, updating, updateError,
    counts: { timeline: timeline.all().length, ...features.counts() },
  })
  const desk = useRef({})
  desk.current = {
    hello: () => { refreshStatus(); sendState() },
    set: ({ k, v }) => change(k, v),
    do: (name) => { if (Object.hasOwn(DO, name)) Promise.resolve(DO[name]()).then(() => desk.current.send()) },
    send: sendState,
  }
  useEffect(() => {
    const offs = []
    let alive = true
    for (const k of ['hello', 'set', 'do']) listenAll(`settings-${k}`, (p) => desk.current[k](p)).then((u) => (alive ? offs.push(u) : u()))
    return () => { alive = false; offs.forEach((u) => u()) }
  }, [])
  useEffect(() => { desk.current.send() }, [settings, autostart, login, server, voiceAvail, update, updating, updateError])

  // 특별한 말투가 아닐 때는 기분을 따른다 (오래 안 놀아 주면 슬픈 표정)
  const tone = !look.moods ? 'default' : say && say.tone !== 'default' ? say.tone : moodLevel === 'sad' ? 'sad' : 'default'
  // 말풍선이 뜨면 글 길이만큼 (길어도 4초) 말하는 몸짓
  const [chatting, setChatting] = useState(false)
  useEffect(() => {
    if (!say) { setChatting(false); return }
    setChatting(true)
    const t = setTimeout(() => setChatting(false), Math.min(4_000, 500 + say.text.length * 80))
    return () => clearTimeout(t)
  }, [say])

  // 인격이 바뀌는 순간 짧게 번쩍
  const prevTone = useRef(tone)
  useEffect(() => {
    if (prevTone.current === tone) return
    prevTone.current = tone
    emitAll('pen-tone', tone)
    setSwitching(true)
    const t = setTimeout(() => setSwitching(false), 450)
    return () => clearTimeout(t)
  }, [tone])

  const c = chars?.[tone]
  let body
  if (isCrow && !crowReady) body = null   // 확인하는 동안 다티가 잠깐 보이지 않게
  else if (isCrow) body = <CrowCanvas ref={canvasRef} pose={pose} talking={speaking || chatting} paused={asleep} width={look.box.w} height={look.box.h} />
  else if (chars === undefined) body = null
  else if (!c) body = <img src={PLACEHOLDER} alt="Dati" draggable={false} className="logo" />
  else if (pose === 'held') body = <img src={c.held} alt="Dati" draggable={false} />
  else if (pose === 'petted') body = <img src={c.petted} alt="Dati" draggable={false} />
  else body = <DatiCanvas ref={canvasRef} key={tone} idle={c.idle} blink={c.blink} hair={c.hair}
    paused={asleep} width={look.box.w} height={look.box.h} />

  return (
    <div style={settings.size === 1 ? undefined : { zoom: settings.size }} className={`stage ${asleep ? 'asleep' : ''} ${chatOpen ? 'chatting' : ''}`} onContextMenu={(e) => {
      e.preventDefault()
      setMenu((m) => !m)
      refreshStatus()
      checkUpdateRef.current?.()
    }}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' }}
      onDrop={(e) => { e.preventDefault(); features.textCard(e.dataTransfer.getData('text/plain')) }}>
      {server && (
        <span className={`status-dot ${server.state}`}
          title={server.state === 'online' ? `${server.host} 연결됨` : server.state === 'offline' ? `${server.host ?? '서버'} 연결 끊김` : '로그인 안 됨 (웹에서 Dati 켜기)'} />
      )}
      {update && !updating && (
        <button className="update-badge" title={`새 버전 ${update.version} 설치`} onClick={installUpdate}>↑</button>
      )}
      {chatOpen && (
        <form className="chat" onSubmit={(e) => { e.preventDefault(); ask(chatText) }}>
          <input ref={chatInput} autoFocus value={chatText} disabled={thinking} placeholder="물어보기 / '...찾아줘'"
            onChange={(e) => setChatText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setChatOpen(false) }} />
        </form>
      )}
      <div
        style={{ left: look.box.left, width: look.box.w, height: look.box.h }}
        className={`dati tone-${tone} pose-${pose} ${c || isCrow ? 'has-art' : ''} ${isCrow ? 'crow' : ''} ${switching ? 'switching' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => { pat.current.lastX = null }}
      >
        {body}
        {hearts.map((h) => <span key={h} className="heart">♥</span>)}
      </div>
      {menu && (
        <div className="menu">
          {server && (
            <div className="menu-status">
              {server.state === 'online' ? `● ${server.host} 연결됨` : server.state === 'offline' ? `○ ${server.host ?? '서버'} 끊김` : '○ 로그인 안 됨'}
            </div>
          )}
          <button onClick={() => { setMenu(false); features.toolsCard() }}>도와줘</button>
          <button onClick={() => { setMenu(false); openPanel('guide') }}>설명서</button>
          <button onClick={() => { setMenu(false); showText(daySummaryText(timeline.all())) }}>오늘 활동</button>
          {isTauri && <button onClick={() => { setMenu(false); PANEL_DO.close(); call('open_settings').catch((e) => showText(String(e?.message ?? e))) }}>설정{update ? ' (새 버전 있음)' : ''}</button>}
          {isTauri && login?.loggedIn && (
            <button onClick={() => { setMenu(false); logout() }}>로그아웃{login.username ? ` (${login.username})` : ''}</button>
          )}
          {isTauri && <button onClick={() => quit()}>종료</button>}
        </div>
      )}
    </div>
  )
}

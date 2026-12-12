import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createEngine } from './engine/engine.js'
import { TRIGGERS, PRIORITY } from './engine/triggers.js'
import { resolveSprites, PLACEHOLDER } from './character/sprites.js'
import {
  isTauri, getWindowPos, setWindowPos, getBounds, idleSeconds,
  onCloseRequested, quit, fileExists,
} from './platform.js'
import './App.css'

const WIN_W = 220
const WIN_H = 260
const IDLE_POLL_MS = 5_000
const HEALTH_POLL_MS = 60_000
const AI_URL = import.meta.env.VITE_AI_URL || 'http://localhost:8000'

// localStorage 래퍼 (엔진 영속 상태 + 설정)
const store = {
  get: (k) => { const v = localStorage.getItem('dati:' + k); return v == null ? undefined : JSON.parse(v) },
  set: (k, v) => localStorage.setItem('dati:' + k, JSON.stringify(v)),
}

export default function App() {
  const [settings, setSettings] = useState(() => ({
    muted: store.get('muted') ?? false,
    yandere: store.get('yandere') ?? true,
  }))
  const engine = useMemo(() => createEngine({ store, settings: { yandere: store.get('yandere') ?? true } }), [])
  useEffect(() => { engine.settings.yandere = settings.yandere }, [engine, settings.yandere])
  const [sprites, setSprites] = useState(null)
  const [pose, setPose] = useState('default')     // default | held | petted
  const [say, setSay] = useState(null)            // { id, text, tone }
  const [hearts, setHearts] = useState([])
  const [menu, setMenu] = useState(false)
  const playing = useRef(null)                    // { id, audio }

  useEffect(() => { resolveSprites(fileExists).then(setSprites) }, [])

  // ── 반응 재생 ────────────────────────────────────────────
  const react = useCallback((id) => {
    if (!id) return Promise.resolve()
    const t = TRIGGERS[id]
    const cur = playing.current
    if (cur && (PRIORITY[id] ?? 0) <= (PRIORITY[cur.id] ?? 0)) return Promise.resolve()
    cur?.audio?.pause()

    return new Promise((resolve) => {
      const done = () => {
        if (playing.current?.id === id) { playing.current = null; setSay(null) }
        resolve()
      }
      setSay({ id, text: t.text, tone: t.tone })
      const audio = new Audio('voices/' + encodeURIComponent(t.voice))
      playing.current = { id, audio }
      let fallback = setTimeout(done, 4_000)       // 음성 파일이 없으면 말풍선만 4초
      if (settings.muted) return
      audio.addEventListener('loadedmetadata', () => {
        clearTimeout(fallback)
        fallback = setTimeout(done, audio.duration * 1000 + 1_500)
      })
      audio.addEventListener('ended', () => { clearTimeout(fallback); setTimeout(done, 800) })
      audio.play().catch(() => {})                 // 파일 없음 / 자동재생 차단 → 말풍선만
    })
  }, [settings.muted])

  const emit = useCallback((ev) => react(engine.handle(ev)), [engine, react])
  const emitRef = useRef(emit)
  useEffect(() => { emitRef.current = emit }, [emit])

  // ── 시작, 유휴 감시, 닫기, 에러 ──────────────────────────
  useEffect(() => {
    const emit = (ev) => emitRef.current(ev)
    emit({ type: 'app_start' })
    const idleTimer = setInterval(async () => {
      try { emit({ type: 'idle_tick', idleSec: await idleSeconds() }) } catch { emit({ type: 'error' }) }
    }, IDLE_POLL_MS)

    const onErr = () => emit({ type: 'error' })
    window.addEventListener('error', onErr)
    window.addEventListener('unhandledrejection', onErr)

    // AI 서버가 살아 있다가 죽으면 에러 반응 (처음부터 꺼져 있으면 조용히)
    let wasUp = false
    const ping = async () => {
      try {
        const r = await fetch(AI_URL + '/', { signal: AbortSignal.timeout(5_000) })
        if (r.ok) { wasUp = true; return }
        throw new Error(String(r.status))
      } catch {
        if (wasUp) { wasUp = false; emit({ type: 'error' }) }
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
    cancelAnimationFrame(flight.current)
    e.currentTarget.setPointerCapture(e.pointerId)
    const pos = await getWindowPos()
    drag.current = {
      offX: e.screenX - pos.x, offY: e.screenY - pos.y,
      startX: e.screenX, startY: e.screenY, moved: false,
      samples: [{ x: e.screenX, y: e.screenY, t: performance.now() }],
    }
  }

  const onPointerMove = (e) => {
    const d = drag.current
    if (d) {
      if (Math.hypot(e.screenX - d.startX, e.screenY - d.startY) > 4) { d.moved = true; setPose('held') }
      if (!d.moved) return
      d.samples.push({ x: e.screenX, y: e.screenY, t: performance.now() })
      if (d.samples.length > 8) d.samples.shift()
      setWindowPos(e.screenX - d.offX, e.screenY - d.offY)
      return
    }
    trackPat(e)
  }

  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    setPose('default')
    if (!d?.moved) return
    const now = performance.now()
    const recent = d.samples.filter((s) => now - s.t < 120)
    if (recent.length < 2) return
    const a = recent[0], b = recent[recent.length - 1]
    const dt = Math.max((b.t - a.t) / 1000, 0.008)
    const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt
    const speed = Math.hypot(vx, vy)
    emit({ type: 'thrown', speed })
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
      const minX = bounds.x, maxX = bounds.x + bounds.w - WIN_W
      const minY = bounds.y, maxY = bounds.y + bounds.h - WIN_H
      if (x < minX) { x = minX; vx = -vx * 0.5 }
      if (x > maxX) { x = maxX; vx = -vx * 0.5 }
      if (y < minY) { y = minY; vy = -vy * 0.5 }
      if (y > maxY) { y = maxY; vy = -vy * 0.45; vx *= 0.8 }
      setWindowPos(x, y)
      if (Math.abs(vx) + Math.abs(vy) > 40 || y < maxY - 1) flight.current = requestAnimationFrame(step)
    }
    flight.current = requestAnimationFrame(step)
  }

  // ── 쓰다듬기: 머리 위에서 좌우로 문지르면 한 번 ──────────
  const pat = useRef({ dir: 0, lastX: null, travel: 0, timer: null })
  const trackPat = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const onHead = e.clientY - rect.top < rect.height * 0.45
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

  // ── 설정 메뉴 (우클릭) ───────────────────────────────────
  const toggle = (k) => setSettings((s) => { const n = { ...s, [k]: !s[k] }; store.set(k, n[k]); return n })

  const tone = say?.tone ?? 'default'
  const src = sprites
    ? (pose !== 'default' ? sprites[pose] : sprites[tone] ?? sprites.default)
    : PLACEHOLDER

  return (
    <div className="stage" onContextMenu={(e) => { e.preventDefault(); setMenu((m) => !m) }}>
      <div className={`bubble ${say ? 'show' : ''} tone-${tone}`}>{say?.text}</div>
      <div
        className={`dati tone-${tone} pose-${pose}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => { pat.current.lastX = null }}
      >
        <img src={src} alt="Dati" draggable={false} />
        {hearts.map((h) => <span key={h} className="heart">♥</span>)}
      </div>
      {menu && (
        <div className="menu">
          <button onClick={() => toggle('muted')}>{settings.muted ? '소리 켜기' : '음소거'}</button>
          <button onClick={() => toggle('yandere')}>얀데레 대사 {settings.yandere ? '끄기' : '켜기'}</button>
          {isTauri && <button onClick={() => quit()}>종료</button>}
        </div>
      )}
    </div>
  )
}

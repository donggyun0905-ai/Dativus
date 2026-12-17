// 깃펜 창: Dati 옆을 따라다니다가, "찾아줘" 요청이 오면 화면의 그 위치로 날아가 동그라미를 그린다.
// 따라다닐 때는 깃펜 그림만 누를 수 있다(누르면 Dati 입력 칸이 열림. 빈 곳은 클릭 통과). 날아가거나 표시하는 동안은 마우스 통과(click-through).
// Dati가 답을 기다리는 동안('pen-busy')은 글씨 쓰는 동작으로 로딩을 가린다.
// 움직이는 동안에만 requestAnimationFrame을 돌리고, 도착하면 멈춘다.

import { useEffect, useRef, useState } from 'react'
import { getWindowPos, setWindowPos, listenAll, emitAll, setPenClickable } from './platform.js'
import { spritePath } from './character/sprites.js'
import './Pen.css'

const SIZE = 120            // 창 크기 (tauri.conf.json과 같게)
const MARK_MS = 2600        // 표시하고 머무는 시간

export default function Pen() {
  const [tone, setTone] = useState('default')
  const [mode, setMode] = useState('follow')   // follow | fly | mark
  const [label, setLabel] = useState('')
  const [writing, setWriting] = useState(false)
  const pos = useRef({ x: 0, y: 0 })
  const home = useRef(null)
  const raf = useRef(0)
  const busy = useRef(false)
  const trip = useRef(0)                       // 날아가기 번호 (새로 시작하면 앞의 것은 그만둔다)
  const settle = useRef(null)                  // 지금 움직임을 끝났다고 알리는 함수
  const [hover, setHover] = useState(false)    // 마우스가 깃펜 위인지 (penhit.rs가 알려 준다)

  // 목표 지점까지 부드럽게 이동. arc>0이면 위로 포물선을 그리며 난다.
  const moveTo = (tx, ty, { ms = 450, arc = 0 } = {}) => new Promise((resolve) => {
    cancelAnimationFrame(raf.current)
    settle.current?.()                         // 끊긴 움직임도 끝내 준다 (안 그러면 기다리던 쪽이 영영 멈춘다)
    settle.current = resolve
    const from = { ...pos.current }
    const t0 = performance.now()
    const step = (now) => {
      const k = Math.min((now - t0) / ms, 1)
      const e = 1 - Math.pow(1 - k, 3)                       // easeOutCubic
      const x = from.x + (tx - from.x) * e
      const y = from.y + (ty - from.y) * e - Math.sin(Math.PI * k) * arc
      pos.current = { x, y }
      setWindowPos(x, y)
      if (k < 1) raf.current = requestAnimationFrame(step)
      else resolve()
    }
    raf.current = requestAnimationFrame(step)
  })

  useEffect(() => {
    document.documentElement.classList.add('pen-window')
    setPenClickable(true)
    getWindowPos().then((p) => { pos.current = p })
    const offs = []
    listenAll('pen-tone', setTone).then((u) => offs.push(u))
    listenAll('pen-hover', setHover).then((u) => offs.push(u))
    listenAll('pen-busy', (on) => setWriting(!!on)).then((u) => offs.push(u))
    listenAll('dati-home', (p) => {
      home.current = p
      if (!busy.current) moveTo(p.x, p.y, { ms: 260 })
    }).then((u) => offs.push(u))
    listenAll('pen-goto', async ({ x, y, label: text }) => {
      const my = ++trip.current
      busy.current = true
      setPenClickable(false)
      setLabel(text || '')
      setMode('fly')
      const dist = Math.hypot(x - SIZE / 2 - pos.current.x, y - SIZE / 2 - pos.current.y)
      await moveTo(x - SIZE / 2, y - SIZE / 2, { ms: Math.min(1200, 400 + dist * 0.5), arc: Math.min(160, dist * 0.25) })
      if (trip.current !== my) return
      setMode('mark')
      await new Promise((r) => setTimeout(r, MARK_MS))
      if (trip.current !== my) return
      setMode('follow')
      busy.current = false
      if (home.current) await moveTo(home.current.x, home.current.y, { ms: 700, arc: 60 })
      if (!busy.current) setPenClickable(true)
    }).then((u) => offs.push(u))
    return () => { offs.forEach((u) => u()); cancelAnimationFrame(raf.current) }
  }, [])

  return (
    <div className={`pen-stage mode-${mode} tone-${tone} ${writing && mode === 'follow' ? 'writing' : ''} ${hover ? 'hover' : ''}`}>
      {mode === 'mark' && (
        <svg className="mark" viewBox="0 0 120 120">
          <circle cx="60" cy="60" r="44" />
          <path d="M42 61 L55 74 L80 46" />
        </svg>
      )}
      <img className="quill" src={spritePath(tone, 'pet')} alt="" draggable={false}
        title="눌러서 Dati에게 말 걸기" onClick={() => emitAll('pen-click')} />
      {mode === 'mark' && label && <div className="pen-label">{label}</div>}
    </div>
  )
}

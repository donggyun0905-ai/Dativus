// 까마귀: 조각 그림(tools/make_crow.py가 만든다)을 겹쳐 그리며 조금씩 돌리고 늘린다.
// 날개 → 몸 → 머리 → 아래 부리 → 위 부리 → 감은 눈 순서. 30fps, paused면 멈춘다.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { CROW_PARTS, crowPath, crowPose } from './looks.js'

const FPS = 30
const BOX = [205, 290, 585, 675]   // 원본 그림에서 왼쪽, 위, 너비, 높이 (make_crow.py와 같게)
const FEET = [500, 935], SHOULDER = [375, 665], NECK = [500, 640], JAW_TOP = 561

const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src })

const CrowCanvas = forwardRef(function CrowCanvas({ pose, talking, paused, width, height }, ref) {
  const canvas = useRef(null)
  const now = useRef({})
  now.current = { pose, talking }
  const swing = useRef({ kick: 0, v: 0 })
  const [failed, setFailed] = useState(false)
  useImperativeHandle(ref, () => ({
    nudge(vx) { swing.current.v += Math.max(-2.2, Math.min(2.2, -vx * 0.0012)) },
  }), [])

  useEffect(() => {
    const g = canvas.current.getContext('2d')
    let alive = true, raf = 0, last = 0, shut = 0, nextBlink = performance.now() / 1000 + 2.5
    const turn = ([x, y], deg, sx = 1, sy = sx) => { g.translate(x, y); g.rotate(deg * Math.PI / 180); g.scale(sx, sy); g.translate(-x, -y) }
    const draw = (img, ms) => {
      const t = ms / 1000
      const s = swing.current
      s.v += -s.kick * 0.12; s.v *= 0.86; s.kick = Math.max(-2, Math.min(3.5, s.kick + s.v))   // 더 기울면 날개 끝이 그림 자리를 벗어난다
      const m = crowPose(t, { ...now.current, kick: s.kick })
      if (paused) m.jaw = 0.35   // 자는 동안: 눈 감고 부리를 다문 채 멈춘다
      else if (t > nextBlink) { shut = t + 0.13; nextBlink = t + 2.5 + Math.random() * 3.5 }
      const put = (name) => g.drawImage(img[name], BOX[0], BOX[1], BOX[2], BOX[3])
      const k = canvas.current.width / BOX[2]
      g.setTransform(k, 0, 0, k, -BOX[0] * k, -BOX[1] * k)
      g.clearRect(...BOX)
      turn(FEET, m.tilt, 1 - m.breath * 0.4 + (1 - m.squash) * 0.4, m.squash + m.breath)
      g.save(); turn(SHOULDER, m.wing); put('wing'); g.restore()
      put('body')
      g.translate(0, m.headY); turn(NECK, m.headTurn)
      put('head')
      g.save(); turn([0, JAW_TOP], 0, 1, m.jaw); put('jaw'); g.restore()
      const eyes = m.eyes === 'happy' ? 'happy' : paused || t < shut ? 'blink' : null
      if (eyes) put(eyes)
      put('beak')
    }
    Promise.all(CROW_PARTS.map((p) => load(crowPath(p)))).then((list) => {
      if (!alive) return
      const img = Object.fromEntries(CROW_PARTS.map((p, i) => [p, list[i]]))
      draw(img, performance.now())
      if (paused) return
      const loop = (ms) => {
        if (!alive) return
        if (ms - last >= 1000 / FPS - 1) { last = ms; draw(img, ms) }
        raf = requestAnimationFrame(loop)
      }
      raf = requestAnimationFrame(loop)
    }).catch(() => alive && setFailed(true))
    return () => { alive = false; cancelAnimationFrame(raf) }
  }, [paused])

  if (failed) return null
  return <canvas ref={canvas} width={width * 2} height={height * 2} style={{ width, height }} />
})
export default CrowCanvas

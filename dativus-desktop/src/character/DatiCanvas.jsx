// Dati 기본 자세를 WebGL 한 장(사각형 하나, 셰이더 하나)으로 그린다.
// - 머리카락: hair.png 가중치만큼 옆으로 출렁임 (끝으로 갈수록 크게)
// - 숨쉬기: 가슴~허리 띠를 아주 조금 위아래로
// - 깜빡임: idle/blink 두 텍스처를 번갈아
// - 끌고 다니면 머리카락이 반대 방향으로 늦게 따라옴 (nudge)
// 30fps로 제한하고, paused면 루프를 멈춘다. WebGL이 없으면 정지 이미지로 대체.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'

const FPS = 30
const VERT = `
attribute vec2 p;
varying vec2 v;
void main() { v = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`
const FRAG = `
precision mediump float;
varying vec2 v;
uniform sampler2D uIdle, uBlink, uHair;
uniform float uT, uBlinkOn, uKick, uHasHair;
void main() {
  vec2 uv = v;
  float w = texture2D(uHair, uv).r * uHasHair;
  float sway = sin(uT * 1.7 + uv.y * 7.0) * 0.006 + sin(uT * 0.9 + 1.3) * 0.004;
  uv.x -= w * (sway + uKick);
  float band = smoothstep(0.22, 0.32, uv.y) * (1.0 - smoothstep(0.50, 0.62, uv.y));
  uv.y += sin(uT * 1.3) * 0.0035 * band;
  gl_FragColor = mix(texture2D(uIdle, uv), texture2D(uBlink, uv), uBlinkOn);
}`

function loadImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src })
}

function setup(gl) {
  const sh = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
    return s
  }
  const prog = gl.createProgram()
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT))
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG))
  gl.linkProgram(prog)
  gl.useProgram(prog)
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'p')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.clearColor(0, 0, 0, 0)
  const u = (n) => gl.getUniformLocation(prog, n)
  return { prog, buf, textures: [], u: { idle: u('uIdle'), blink: u('uBlink'), hair: u('uHair'), t: u('uT'), blinkOn: u('uBlinkOn'), kick: u('uKick'), hasHair: u('uHasHair') } }
}

function texture(gl, unit, img) {
  const t = gl.createTexture()
  gl.activeTexture(gl.TEXTURE0 + unit)
  gl.bindTexture(gl.TEXTURE_2D, t)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  if (img) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]))
  return t
}

const DatiCanvas = forwardRef(function DatiCanvas({ idle, blink, hair, paused, width, height }, ref) {
  const canvas = useRef(null)
  const state = useRef({ kick: 0, kickV: 0, blinkOn: 0 })
  const [failed, setFailed] = useState(false)

  // 끌 때 머리카락이 뒤로 끌리는 느낌 (스프링)
  useImperativeHandle(ref, () => ({
    nudge(vx) { state.current.kickV += Math.max(-0.02, Math.min(0.02, vx * 0.00001)) },
  }), [])

  useEffect(() => {
    const gl = canvas.current?.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false })
    if (!gl) { setFailed(true); return }
    let raf = 0, alive = true, blinkTimer = 0, last = 0
    let ctx
    const t0 = performance.now()

    const draw = (now) => {
      const s = state.current
      // 스프링: kick → 0
      s.kickV += -s.kick * 0.15; s.kickV *= 0.82; s.kick += s.kickV
      gl.uniform1f(ctx.u.t, (now - t0) / 1000)
      gl.uniform1f(ctx.u.kick, s.kick)
      gl.uniform1f(ctx.u.blinkOn, s.blinkOn)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    const loop = (now) => {
      if (!alive) return
      if (now - last >= 1000 / FPS) { last = now; draw(now) }
      raf = requestAnimationFrame(loop)
    }
    const scheduleBlink = () => {
      blinkTimer = setTimeout(() => {
        state.current.blinkOn = 1
        if (paused) draw(performance.now())
        setTimeout(() => { state.current.blinkOn = 0; if (paused) draw(performance.now()) }, 120)
        scheduleBlink()
      }, 2500 + Math.random() * 3500)
    }

    Promise.all([loadImage(idle), loadImage(blink), hair ? loadImage(hair).catch(() => null) : null])
      .then(([iIdle, iBlink, iHair]) => {
        if (!alive) return
        ctx = setup(gl)
        ctx.textures = [texture(gl, 0, iIdle), texture(gl, 1, iBlink), texture(gl, 2, iHair)]
        gl.uniform1i(ctx.u.idle, 0); gl.uniform1i(ctx.u.blink, 1); gl.uniform1i(ctx.u.hair, 2)
        gl.uniform1f(ctx.u.hasHair, iHair ? 1 : 0)
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
        draw(performance.now())
        if (!paused) { raf = requestAnimationFrame(loop); scheduleBlink() }
      })
      .catch((e) => { console.error('DatiCanvas', e); setFailed(true) })

    return () => {
      alive = false
      cancelAnimationFrame(raf); clearTimeout(blinkTimer)
      // 같은 캔버스를 다시 쓸 수 있도록 컨텍스트는 살려두고 자원만 지운다
      if (ctx) { ctx.textures.forEach((t) => gl.deleteTexture(t)); gl.deleteBuffer(ctx.buf); gl.deleteProgram(ctx.prog) }
    }
  }, [idle, blink, hair, paused])

  if (failed) return <img src={idle} alt="Dati" draggable={false} style={{ width, height }} />
  return <canvas ref={canvas} width={width * 2} height={height * 2} style={{ width, height }} />
})

export default DatiCanvas

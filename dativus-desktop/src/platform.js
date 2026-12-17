// Tauri 위에서 돌 때와 브라우저(npm run dev)에서 돌 때를 같은 인터페이스로 감싼다.
// 브라우저에서는 창 이동 / OS 유휴 시간이 없으므로 흉내만 낸다.

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

let tauri = null
async function api() {
  if (!isTauri) return null
  if (!tauri) {
    const [win, dpi, core, event] = await Promise.all([
      import('@tauri-apps/api/window'),
      import('@tauri-apps/api/dpi'),
      import('@tauri-apps/api/core'),
      import('@tauri-apps/api/event'),
    ])
    tauri = { win, dpi, core, event, current: win.getCurrentWindow() }
  }
  return tauri
}

// 창의 화면상 위치 (논리 픽셀)
export async function getWindowPos() {
  const t = await api()
  if (!t) return { x: 0, y: 0 }
  const p = await t.current.outerPosition()
  const sf = await t.current.scaleFactor()
  return { x: p.x / sf, y: p.y / sf }
}

export async function setWindowPos(x, y) {
  const t = await api()
  if (!t) return
  await t.current.setPosition(new t.dpi.LogicalPosition(Math.round(x), Math.round(y)))
}

// 캐릭터가 날아다닐 수 있는 영역 (현재 모니터, 논리 픽셀)
export async function getBounds() {
  const t = await api()
  if (!t) return { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight }
  const m = await t.win.currentMonitor()
  if (!m) return { x: 0, y: 0, w: screen.width, h: screen.height }
  const sf = m.scaleFactor
  return { x: m.position.x / sf, y: m.position.y / sf, w: m.size.width / sf, h: m.size.height / sf }
}

// OS 전체의 키보드/마우스 유휴 시간(초). 브라우저에서는 이 페이지 안의 입력만 본다.
let lastInput = Date.now()
if (!isTauri && typeof window !== 'undefined') {
  for (const ev of ['mousemove', 'keydown', 'pointerdown']) window.addEventListener(ev, () => { lastInput = Date.now() })
}
export async function idleSeconds() {
  const t = await api()
  if (!t) return (Date.now() - lastInput) / 1000
  return await t.core.invoke('idle_seconds')
}

// 맨 앞 창의 앱 이름/제목 (P3). 브라우저 모드에서는 null.
export async function activeWindow() {
  const t = await api()
  if (!t) return null
  return await t.core.invoke('active_window')
}

// 닫기 요청을 가로채서 인사할 시간을 번다. handler가 끝나면 창을 닫는다.
export async function onCloseRequested(handler) {
  const t = await api()
  if (!t) return
  await t.current.onCloseRequested(async (event) => {
    event.preventDefault()
    await handler()
    await t.current.destroy()
  })
}

export async function quit() {
  const t = await api()
  if (t) await t.current.close()
}

export async function fileExists(path) {
  try {
    const r = await fetch(path, { method: 'HEAD' })
    return r.ok && !(r.headers.get('content-type') || '').includes('text/html')
  } catch { return false }
}

// Rust 명령 호출 (dativus_chat, locate_on_screen 등). 브라우저 모드에서는 안내 오류.
export async function call(cmd, args) {
  const t = await api()
  if (!t) throw new Error('데스크톱 앱에서만 돼요')
  return await t.core.invoke(cmd, args)
}

// 창 사이 이벤트 (Dati 창 ↔ 깃펜 창)
export async function emitAll(name, payload) {
  const t = await api()
  if (t) await t.event.emit(name, payload)
}
export async function listenAll(name, handler) {
  const t = await api()
  if (!t) return () => {}
  return await t.event.listen(name, (e) => handler(e.payload))
}

// 이 창을 앞으로 가져와 키보드 입력을 받게 한다 (깃펜을 눌러 입력 칸을 열 때)
export async function focusSelf() {
  const t = await api()
  if (t) await t.current.setFocus().catch(() => {})
}

// 메뉴·카드가 깃펜 자리를 덮는 중인지. 덮는 동안은 Dati 창이 위로 온다
export async function setPenCovered(on) {
  const t = await api()
  if (t) await t.core.invoke('pen_covered', { on })
}

// 깃펜을 누를 수 있는지. 켜도 깃펜 그림 위에서만 클릭을 받고 빈 곳은 통과한다 (src-tauri/src/penhit.rs)
export async function setPenClickable(on) {
  const t = await api()
  if (t) await t.core.invoke('pen_clickable', { on })
}

// 물리 픽셀 좌표 → 논리 픽셀 (창 위치에 쓰는 단위). 주 모니터 배율 기준.
export async function physicalToLogical(x, y) {
  const t = await api()
  if (!t) return { x, y }
  const sf = (await t.win.primaryMonitor())?.scaleFactor ?? (await t.current.scaleFactor())
  return { x: x / sf, y: y / sf }
}

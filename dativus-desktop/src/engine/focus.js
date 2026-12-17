// 집중 타이머. 화면에 의존하지 않는 순수 로직. 끝나는 시각을 저장해서 Dati를 껐다 켜도 이어진다.
const MIN = 60_000

/** breakMin: 분 또는 분을 돌려주는 함수 (설정에서 바뀔 수 있다) */
export function createFocus({ store, now = Date.now, graceSec = 20, warnEveryMin = 3, breakMin = 10 }) {
  let lastWarn = -Infinity
  const rest = () => (typeof breakMin === 'function' ? breakMin() : breakMin)
  const get = () => store.get('focus') ?? null

  function start(min = 50) {
    const m = Math.min(240, Math.max(1, Math.round(min)))
    const f = { phase: 'focus', min: m, start: now(), end: now() + m * MIN, warned: 0 }
    lastWarn = -Infinity
    store.set('focus', f)
    return f
  }
  function stop() { const f = get(); store.set('focus', null); return f }

  /** 5초마다. null | {type:'warn'} | {type:'done', min, warned, late} | {type:'break_over'} */
  function tick(category, streakSec = 0) {
    const f = get()
    if (!f) return null
    const t = now()
    if (t >= f.end) {
      const late = t - f.end > 5 * MIN        // 꺼져 있다가 늦게 안 것: 쉬는 시간은 이미 지났다
      if (f.phase === 'break') { store.set('focus', null); return late ? null : { type: 'break_over' } }
      store.set('focus', late ? null : { phase: 'break', end: t + rest() * MIN })
      return { type: 'done', min: f.min, warned: f.warned, late }
    }
    if (f.phase === 'focus' && (category === 'video' || category === 'game') && streakSec >= graceSec
      && t - lastWarn >= warnEveryMin * MIN) {
      lastWarn = t
      store.set('focus', { ...f, warned: f.warned + 1 })
      return { type: 'warn', category }
    }
    return null
  }

  function leftMin() { const f = get(); return f ? Math.max(0, Math.ceil((f.end - now()) / MIN)) : 0 }
  return { start, stop, tick, get, leftMin }
}

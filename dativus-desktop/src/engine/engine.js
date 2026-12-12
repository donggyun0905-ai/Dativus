// Dati 반응 엔진 (P1). 화면이나 OS에 의존하지 않는 순수 로직이라 node --test로 검사한다.
//
// 입력 이벤트:
//   { type: 'app_start' }
//   { type: 'idle_tick', idleSec }   // OS 전체 키보드/마우스 유휴 시간 (몇 초마다)
//   { type: 'thrown', speed }        // 놓는 순간 속도 (px/s)
//   { type: 'pat' }                  // 머리 쓰다듬기 한 번
//   { type: 'close_request' }
//   { type: 'error' }
//   { type: 'answer', reaction }               // P2: 서버가 고른 답변 반응 (트리거 id)
//   { type: 'activity', category, streakSec }  // P3: 창 제목으로 분류한 활동이 몇 초째인지
// 출력: 반응 id (TRIGGERS의 키) 또는 null

import { TRIGGERS } from './triggers.js'

export const DEFAULTS = {
  awayMin: 30,            // 이만큼 자리를 비우면 '다녀옴'
  longAwayMin: 60,        // 이 이상이면 얀데레 반응
  breakMin: 5,            // 이 이상 쉬면 연속 작업 시간을 0으로
  longWorkMin: 90,        // 연속 작업이 이보다 길면 '쉬자' 후보
  longWorkChance: 0.3,    // 후보가 될 때마다 말할 확률
  longWorkCheckMin: 15,   // 확률 굴리는 간격
  throwSpeed: 2500,       // 이보다 빠르게 던지면 '너무 세게'
  patGoal: 100,
  dayEndHour: 23,         // 이 시각 이후 한 번 '하루 끝' 인사
  dayStartHour: 5,        // 하루의 경계 (새벽 5시 전은 전날로 친다)
  yandere: true,          // 얀데레 대사 끄기 스위치
  yandereAbsentPerDay: 1, // 부재 얀데레 대사는 하루 몇 번까지
  slackMin: 10,           // 영상/게임을 이만큼 연속으로 보면 한마디
}

const MIN = 60_000

export function dayKey(ms, dayStartHour = DEFAULTS.dayStartHour) {
  const d = new Date(ms - dayStartHour * 3_600_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * @param {object} opts
 * @param {() => number} [opts.now]
 * @param {() => number} [opts.rng]
 * @param {{get(k:string):any, set(k:string,v:any):void}} opts.store  영속 저장소 (localStorage 래퍼)
 * @param {object} [opts.settings]
 */
export function createEngine({ now = Date.now, rng = Math.random, store, settings = {} }) {
  const s = { ...DEFAULTS, ...settings }
  const lastFired = {}           // 반응별 마지막 시각 (세션 안)
  let awaySince = null           // 자리 비움 시작 시각
  let activeSince = null         // 연속 작업 시작 시각
  let lastLongWorkRoll = 0
  let pats = 0

  const today = () => dayKey(now(), s.dayStartHour)

  function fire(id) {
    const t = now()
    const cd = (TRIGGERS[id]?.cooldownSec ?? 0) * 1000
    if (lastFired[id] != null && t - lastFired[id] < cd) return null
    if (TRIGGERS[id]?.tone === 'yandere' && !s.yandere) return null
    lastFired[id] = t
    return id
  }

  function markActiveDay() {
    store.set('lastActiveDay', today())
  }

  function onAppStart() {
    activeSince = now()
    const firstSeen = store.get('firstSeen')
    const lastDay = store.get('lastActiveDay')
    if (!firstSeen) {
      store.set('firstSeen', now())
      markActiveDay()
      return fire('first_greeting')
    }
    markActiveDay()
    if (lastDay !== today()) return fire('next_day_greeting')
    return null
  }

  function onReturn(awayMs) {
    activeSince = now()
    const lastDay = store.get('lastActiveDay')
    markActiveDay()
    if (lastDay && lastDay !== today()) return fire('next_day_greeting')
    if (awayMs >= s.longAwayMin * MIN) {
      const key = `yandereAbsent:${today()}`
      const used = store.get(key) ?? 0
      if (s.yandere && used < s.yandereAbsentPerDay) {
        const r = fire('absent_over_1h')
        if (r) { store.set(key, used + 1); return r }
      }
      return fire('back_after_30m')
    }
    if (awayMs >= s.awayMin * MIN) return fire('back_after_30m')
    return null
  }

  function onIdleTick(idleSec) {
    const t = now()
    const idleMs = idleSec * 1000

    // 자리 비움 → 복귀
    if (idleMs >= s.awayMin * MIN) {
      if (awaySince == null) awaySince = t - idleMs
      return null
    }
    if (awaySince != null && idleSec < 5) {
      const away = t - awaySince
      awaySince = null
      return onReturn(away)
    }

    // 쉬는 시간이면 연속 작업 초기화
    if (idleMs >= s.breakMin * MIN) { activeSince = null; return null }
    if (activeSince == null) activeSince = t

    // 하루 끝 (한 번만)
    const hour = new Date(t).getHours()
    if (hour >= s.dayEndHour && store.get('dayEndSaid') !== today()) {
      store.set('dayEndSaid', today())
      return fire('day_end')
    }

    // 너무 오래 작업
    if (t - activeSince >= s.longWorkMin * MIN && t - lastLongWorkRoll >= s.longWorkCheckMin * MIN) {
      lastLongWorkRoll = t
      if (rng() < s.longWorkChance) return fire('long_work')
    }
    return null
  }

  function handle(ev) {
    switch (ev.type) {
      case 'app_start': return onAppStart()
      case 'idle_tick': return onIdleTick(ev.idleSec)
      case 'thrown': return ev.speed >= s.throwSpeed ? fire('thrown_hard') : null
      case 'pat':
        pats += 1
        if (pats >= s.patGoal) { pats = 0; return fire('pat_100') }
        return null
      case 'close_request': return fire('day_end')
      case 'error': return fire('internal_error')
      case 'answer': return ev.reaction && TRIGGERS[ev.reaction] ? fire(ev.reaction) : null
      case 'activity':
        if ((ev.category === 'video' || ev.category === 'game') && ev.streakSec >= s.slackMin * 60) return fire('slacking_on_screen')
        return null
      default: return null
    }
  }

  return { handle, settings: s, get pats() { return pats } }
}

export function memoryStore(init = {}) {
  const m = { ...init }
  return { get: (k) => m[k], set: (k, v) => { m[k] = v }, dump: () => m }
}

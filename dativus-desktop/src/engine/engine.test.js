import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEngine, memoryStore, dayKey } from './engine.js'
import { TRIGGERS } from './triggers.js'

const MIN = 60_000

function setup({ start = new Date(2026, 11, 12, 14, 0).getTime(), store = memoryStore(), rng = () => 0, settings } = {}) {
  let t = start
  const clock = { now: () => t, advance: (ms) => { t += ms } }
  const eng = createEngine({ now: clock.now, rng, store, settings })
  return { eng, clock, store }
}

test('첫 실행이면 첫인사, 같은 날 다시 켜면 조용히', () => {
  const store = memoryStore()
  assert.equal(setup({ store }).eng.handle({ type: 'app_start' }), 'first_greeting')
  assert.equal(setup({ store }).eng.handle({ type: 'app_start' }), null)
})

test('다음 날 켜면 하루 지나고 인사', () => {
  const store = memoryStore()
  setup({ store }).eng.handle({ type: 'app_start' })
  const next = new Date(2026, 11, 13, 9, 0).getTime()
  assert.equal(setup({ store, start: next }).eng.handle({ type: 'app_start' }), 'next_day_greeting')
})

test('새벽 5시 전은 전날로 친다', () => {
  assert.equal(dayKey(new Date(2026, 11, 13, 3, 0).getTime()), '2026-12-12')
  assert.equal(dayKey(new Date(2026, 11, 13, 6, 0).getTime()), '2026-12-13')
})

test('30분 비우고 돌아오면 다녀옴 인사', () => {
  const { eng, clock } = setup()
  eng.handle({ type: 'app_start' })
  clock.advance(35 * MIN)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 35 * 60 }), null)
  clock.advance(5_000)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 1 }), 'back_after_30m')
})

test('1시간 넘게 비우면 얀데레, 같은 날 두 번째는 일반 인사', () => {
  const { eng, clock } = setup()
  eng.handle({ type: 'app_start' })
  for (const expected of ['absent_over_1h', 'back_after_30m']) {
    clock.advance(70 * MIN)
    eng.handle({ type: 'idle_tick', idleSec: 70 * 60 })
    clock.advance(1000)
    assert.equal(eng.handle({ type: 'idle_tick', idleSec: 0 }), expected)
  }
})

test('얀데레 끄면 부재 얀데레 대신 일반 인사', () => {
  const { eng, clock } = setup({ settings: { yandere: false } })
  eng.handle({ type: 'app_start' })
  clock.advance(70 * MIN)
  eng.handle({ type: 'idle_tick', idleSec: 70 * 60 })
  clock.advance(1000)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 0 }), 'back_after_30m')
})

test('짧게 자리 비우면 아무 말 없음', () => {
  const { eng, clock } = setup()
  eng.handle({ type: 'app_start' })
  clock.advance(10 * MIN)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 10 * 60 }), null)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 0 }), null)
})

test('90분 넘게 연속 작업하면 확률로 쉬자고 함, 쉬면 초기화', () => {
  const { eng, clock } = setup({ rng: () => 0.1 })
  eng.handle({ type: 'app_start' })
  clock.advance(60 * MIN)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 2 }), null)
  clock.advance(31 * MIN)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 2 }), 'long_work')
  // 쉬고 오면 다시 0부터
  clock.advance(6 * MIN)
  eng.handle({ type: 'idle_tick', idleSec: 6 * 60 })
  clock.advance(60 * MIN)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 1 }), null)
})

test('확률이 안 맞으면 말하지 않음', () => {
  const { eng, clock } = setup({ rng: () => 0.9 })
  eng.handle({ type: 'app_start' })
  clock.advance(100 * MIN)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 1 }), null)
})

test('밤 11시 이후 하루 끝 인사는 하루 한 번', () => {
  const { eng, clock } = setup({ start: new Date(2026, 11, 12, 22, 59).getTime() })
  eng.handle({ type: 'app_start' })
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 1 }), null)
  clock.advance(2 * MIN)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 1 }), 'day_end')
  clock.advance(2 * MIN)
  assert.equal(eng.handle({ type: 'idle_tick', idleSec: 1 }), null)
})

test('세게 던지면 슬픔, 살살 던지면 무반응', () => {
  const { eng } = setup()
  assert.equal(eng.handle({ type: 'thrown', speed: 800 }), null)
  assert.equal(eng.handle({ type: 'thrown', speed: 4000 }), 'thrown_hard')
})

test('100번 쓰다듬으면 얀데레', () => {
  const { eng } = setup()
  for (let i = 0; i < 99; i++) assert.equal(eng.handle({ type: 'pat' }), null)
  assert.equal(eng.handle({ type: 'pat' }), 'pat_100')
  assert.equal(eng.pats, 0)
})

test('에러 반응은 쿨다운 동안 반복하지 않음', () => {
  const { eng, clock } = setup()
  assert.equal(eng.handle({ type: 'error' }), 'internal_error')
  clock.advance(60_000)
  assert.equal(eng.handle({ type: 'error' }), null)
  clock.advance(10 * MIN)
  assert.equal(eng.handle({ type: 'error' }), 'internal_error')
})

test('모든 반응에 대사가 있고, 받은 음성 20개가 모두 쓰인다', () => {
  for (const [id, t] of Object.entries(TRIGGERS)) {
    assert.ok(t.voice === null || t.voice.endsWith('.mp3'), id)
    assert.ok(t.text, id)
    assert.ok(['default', 'sad', 'yandere'].includes(t.tone), id)
  }
  assert.equal(Object.values(TRIGGERS).filter((t) => t.voice).length, 20)
})

test('P2: 답변 반응은 서버가 고른 트리거를 쿨다운 안에서 한 번', () => {
  const { eng } = setup()
  assert.equal(eng.handle({ type: 'answer', reaction: 'task_done' }), 'task_done')
  assert.equal(eng.handle({ type: 'answer', reaction: 'task_done' }), null)
  assert.equal(eng.handle({ type: 'answer', reaction: 'nope' }), null)
  assert.equal(eng.handle({ type: 'answer', reaction: null }), null)
})
